// Run after build-light with playwright-core and Chromium available.
const {chromium} = require('playwright-core')
const path = require('node:path')
;(async () => {
 const browser = await chromium.launch({executablePath:process.env.CHROMIUM})
 try {
  const page = await browser.newPage()
  await page.route('**/*', route => {
   const url = new URL(route.request().url())
   if(url.origin !== 'https://test.invalid') return route.abort()
   if(url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<body></body>'})
   if(url.pathname === '/config.js') return route.fulfill({contentType:'application/javascript',body:'export default {}'})
   return route.fulfill({path:path.join(process.argv[2] || 'dist',url.pathname)})
  })
  await page.goto('https://test.invalid/')
  await page.evaluate(async()=>{
   const check=(ok,msg)=>{if(!ok) throw Error(msg)}
   let accesses=0
   Object.defineProperty(navigator,'clipboard',{get(){ accesses++; throw Error('denied') }})
   const {ViewerApp}=await import('/viewer.js')
   const {StreamClipboard}=await import('/component/clipboard.js')
   const {StreamInput}=await import('/stream/input.js')
   const c=new StreamClipboard({},1), input=new StreamInput(), packets=[]
   document.body.append(c.element)
   input.keyboard={send:b=>packets.push(new Uint8Array(b))}
   const app={desktop:{handleKeyDown:()=> 'remote'},sidebar:{getClipboard:()=>c,getScreenKeyboard:()=>({getHiddenElement:()=>null})},stream:{getInput:()=>input},isFullscreen:()=>false,onUserInteraction(){}}
   const key=repeat=>ViewerApp.prototype.onKeyDown.call(app,new KeyboardEvent('keydown',{code:'KeyV',ctrlKey:true,repeat}))
   const paste=text=>{
    const data=new DataTransfer()
    data.setData('text/plain',text)
    ViewerApp.prototype.onPaste.call(app,new ClipboardEvent('paste',{clipboardData:data,cancelable:true}))
   }
   c.setSessionActive(true)
   check(!c.directPasteEnabled(),'default')
   document.querySelector('#stream-direct-paste').click()
   check(c.directPasteEnabled(),'consent')
   key(false);key(true)
   check(!packets.length,'duplicate key')
   const sample='가'.repeat(254)+'😀\r\n나'
   paste(sample)
   check(packets.length===2 && packets[0][1]===255 && packets[1][1]===2,'packet lengths')
   check(packets.map(p=>new TextDecoder().decode(p.slice(2))).join('')===sample.replace('\r',''),'unicode')
   paste('a'.repeat(4097));paste('');paste('a\0b')
   document.hasFocus=()=>false
   paste('x')
   key(false)
   document.hasFocus=()=>true
   c.setSessionActive(false);paste('x');c.dispose();paste('x')
   check(packets.length===2 && accesses===0,'lifecycle or clipboard access')
  })
  console.log('Direct paste passed')
 } finally {await browser.close()}
})()
