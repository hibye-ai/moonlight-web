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
   const check=(ok,msg)=>{if(!ok)throw Error(msg)}
   const {StreamInput}=await import('/stream/input.js')
   const {ByteBuffer}=await import('/stream/buffer.js')
   const input=new StreamInput()
   input.streamerSize=[1920,1080]
   // Verify every signed value on both axes against DataView, including
   // byte boundaries. A transport may keep an earlier packet queued.
   const ref=new DataView(new ArrayBuffer(5))
   let first
   input.mouseRelative={send:packet=>{
    first ??= packet
    const actual=new DataView(packet)
    check(actual.byteLength===5 && actual.getUint8(0)===0 &&
     actual.getUint32(1)===ref.getUint32(1),'relative movement encoding')
   }}
   for(let n=-32768;n<=32767;n++){
    ref.setInt16(1,n);ref.setInt16(3,~n)
    input.sendMouseMove(n,~n)
   }
   check(new DataView(first).getUint32(1)===0x80007fff,'retained packet changed')
   const {WebRTCDataTransportChannel}=await import('/stream/transport/webrtc.js')
   const trace=[]
   const sink=Object.assign(new EventTarget(),{readyState:'connecting',bufferedAmount:0,
    send:b=>trace.push(new DataView(b).getInt16(1))})
   const channel=new WebRTCDataTransportChannel('mouse_relative',sink)
   input.mouseRelative=channel
   input.sendMouseMove(11,0);input.sendMouseMove(-22,0)
   sink.readyState='open';sink.dispatchEvent(new Event('open'))
   input.sendMouseMove(33,0)
   sink.bufferedAmount=1024*1024
   input.sendMouseMove(44,0);input.sendMouseMove(-55,0)
   sink.bufferedAmount=0;sink.dispatchEvent(new Event('bufferedamountlow'))
   check(trace.join()==='11,-22,33,44,-55' && channel.queuedMessages===0,'queued packets changed')
   channel.dispose()
   const moves=[],order=[]
   input.mouseRelative={send:b=>{
    const v=new DataView(b)
    check(b.byteLength===5 && v.getUint8(0)===0,'wire shape')
    moves.push([v.getInt16(1),v.getInt16(3)])
    order.push('move')
   }}
   input.mouseReliable={send:b=>order.push(new DataView(b).getUint8(1)?'down':'up')}
   const move=(x,y=0,w=2560)=>input.sendMouseMoveClientCoordinates(x,y,new DOMRect(0,0,w,1440))
   for(let i=0;i<1000;i++)move(1,-1)
   const sum=i=>moves.reduce((n,m)=>n+m[i],0)
   check(sum(0)===750 && sum(1)===-750,'scaled totals')
   for(let i=0;i<1000;i++)move(-1,1)
   check(sum(0)===0 && sum(1)===0,'reversal')
   for(const reset of [()=>input.releaseAll(),()=>input.setConfig({mouseMode:'relative'}),()=>move(0,0,0),()=>move(0,0,1920),()=>input.onStreamStart({},[1920,1080])]){
    input.releaseAll();moves.length=0
    move(-1);reset();move(-1)
    check(sum(0)===-2,'stale remainder')
   }
   order.length=0
   move(4);input.sendMouseButton(true,1);move(-4);input.sendMouseButton(false,1)
   check(order.join()==='move,down,move,up','ordering')
   const storage=new Uint8Array(14)
   const buf=new ByteBuffer(storage.subarray(1,13))
   buf.putI16(-2);buf.putU64(4294967297);buf.putU16(255)
   check(buf.getPosition()===12 && storage.join()==='0,255,254,0,0,0,1,0,0,0,1,0,255,0','buffer offset')
   const pads=[0,1,2].map(index=>({index,mapping:'standard',axes:[0,0,0,0],buttons:Array(17).fill({pressed:false,value:0})}))
   let polls=0
   Object.defineProperty(navigator,'getGamepads',{value:()=>{polls++;return pads}})
   const slots=[],updates=[]
   input.controllers={send:b=>slots.push(new Uint8Array(b)[1])}
   input.sendController=id=>updates.push(id)
   input.onGamepadConnect(pads[2]);input.onGamepadConnect(pads[1])
   input.onGamepadDisconnect({gamepad:pads[2]})
   input.onGamepadUpdate()
   input.onGamepadConnect(pads[0]);input.onGamepadUpdate()
   check(slots.join()==='0,1,0,0' && updates.join()==='1,0,1' && polls===2,'sparse gamepads')
   input.onGamepadDisconnect({gamepad:pads[0]});input.onGamepadDisconnect({gamepad:pads[1]})
   check(!input.hasGamepads(),'idle gamepad loop')
  })
  console.log('Game input passed')
 } finally {await browser.close()}
})()
