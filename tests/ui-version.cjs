// Run after build-light with playwright-core and Chromium available.
const {chromium} = require("playwright-core")
const fs = require("node:fs")
const assert = require("node:assert/strict")
const path = require("node:path")
const dist = process.argv[2] || "dist"
const read = file => fs.readFileSync(path.join(dist, file), "utf8")
const {version:current,channel,build}=JSON.parse(read("ui-version.json"))
assert.match(build,/^[a-f0-9]{16}$/)
const [major, minor, patch] = current.split(".").map(Number)
const next = [major, minor, patch+1].join(".")
const later = [major, minor, patch+2].join(".")
const summary = "변경 사항 <img src=x>"
;(async()=>{
 const browser = await chromium.launch({executablePath:process.env.CHROMIUM})
 try {
  const page = await browser.newPage({viewport:{width:360,height:720}})
  const errors = []
  page.on("pageerror",e=>errors.push(e.message))
  let published=current, loaded=current, checks=0, visits=0
  await page.route("**/*", async route=>{
   const url=new URL(route.request().url())
   if(url.origin!=="https://test.invalid")return route.abort()
   const file=url.pathname.split("/").pop()
   if(file==="theme.js" || file==="icons.js")return route.fulfill({path:path.join(dist,file==="theme.js"?file:"component/icons.js")})
   if(file==="ui-version.json"){
    assert.ok(url.searchParams.has("t"))
    checks++
    if(published==="failure")return route.fulfill({status:503,body:"unavailable"})
    if(published==="legacy")return route.fulfill({json:{version:"1.1.1",summary}})
    return route.fulfill({json:{version:published,summary,channel,build:checks===1?build:"0123456789abcdef"}})
   }
   if(file==="ui-notice-"+build+".js")return route.fulfill({contentType:"application/javascript",
    body:read(file).replace(JSON.stringify(current),JSON.stringify(loaded))})
   if(!["stream.html","index.html"].includes(file))return route.abort()
   visits++
   const html=read(file)
   const tags=html.match(/<script[^>]+src="[^"]*ui-notice-[^"]+\.js"[^>]*><\/script>/g)
   assert.equal(tags?.length,1)
   const stream=file==="stream.html"
   return route.fulfill({contentType:"text/html",body:'<head>'+tags[0]+'</head><body class="'+(stream?'stream':'')+'"></body>'})
  })
  async function visit(file){
   await page.goto("https://test.invalid/app/"+file+".html")
   await page.evaluate(cls=>{
    const el=document.createElement("div")
    el.className=cls
    if(cls==="rail-footer")el.innerHTML='<button class="rail-item">Theme</button>'
    document.body.append(el)
   },file==="stream"?"sidebar-stream-header-copy":"rail-footer")
   await page.waitForSelector("[data-ui-version]",{timeout:3000})
   assert.equal(await page.locator("[data-ui-version]").textContent(),"버전")
   await page.waitForTimeout(60)
  }
  const notice=page.locator("#ui-update")
  async function poll(){
   const before=checks
   await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")))
   await page.waitForTimeout(100)
   assert.equal(checks,before+1)
  }
  await page.addInitScript(()=>{
   const key="ml-ui:/app/ui-version.json:"
   for(const [field,value] of Object.entries({loaded:"1.1.0",highest:"1.1.1",later:"1.1.1",until:Date.now()+86400000}))
    localStorage.setItem(key+field,String(value))
  })
  await visit("index")
  assert.equal(await notice.count(),0)
  await poll()
  assert.equal(await notice.count(),0,"a new build alone must stay silent")
  for (published of ["failure","invalid","0.0.0","legacy"]){await poll();assert.equal(await notice.count(),0)}
  published=next
  await poll();await poll()
  assert.equal(await notice.count(),1)
  assert.ok((await notice.innerText()).includes(summary))
  assert.equal(await notice.locator("img").count(),0)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const badge=page.locator("[data-ui-version]")
  assert.equal(await badge.getAttribute("aria-label"),"버전")
  assert.ok((await notice.innerText()).includes("버전 "+next))
  await notice.getByText("나중에").click();await poll()
  const releases="https://github.com/hibye-ai/moonlight-web/releases"
  await page.context().route("https://github.com/**",route=>route.fulfill({contentType:"text/html",body:"ok"}))
  async function openLink(){
   const link=page.getByRole("link",{name:"버전",exact:true})
   for(const keyboard of [false,true]){
    const popup=page.waitForEvent("popup",{timeout:3000})
    if(keyboard)await link.press("Enter")
    else await link.click()
    const tab=await popup
    await tab.waitForLoadState()
    assert.equal(tab.url(),releases)
    assert.ok(await tab.evaluate(()=>!window.opener && !document.referrer))
    await tab.close()
    assert.equal(await notice.count(),0)
   }
  }
  await openLink()
  assert.equal(await notice.count(),0)
  await visit("stream")
  await openLink()
  assert.equal(await notice.count(),0)
  await page.evaluate(()=>{document.querySelector(".sidebar-stream-header-copy").style.display="none"})
  published=later
  await poll()
  assert.equal(await notice.count(),0)
  await page.evaluate(()=>{document.querySelector(".sidebar-stream-header-copy").style.display=""})
  await notice.waitFor({state:"visible",timeout:2000})
  page.once("dialog",d=>d.dismiss())
  await notice.getByText("새로고침").click()
  assert.equal(visits,2)
  published=current
  await poll();assert.equal(await notice.count(),0)
  loaded=published=later
  await visit("index")
  assert.match(await notice.innerText(),/적용/)
  await page.keyboard.press("Escape")
  assert.equal(await notice.count(),0)
  await visit("index");assert.equal(await notice.count(),0)
  published=[major,minor,patch+3].join(".")
  await poll()
  loaded=published
  await Promise.all([page.waitForEvent("load"),notice.getByText("새로고침").click()])
  assert.equal(visits,5)
  assert.equal(await notice.count(),0)
  assert.deepEqual(errors,[])
  console.log("UI version checks passed")
 } finally {await browser.close()}
})()
