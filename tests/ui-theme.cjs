// Exercise the built shell and stylesheet without a server or user account.
const {chromium}=require("playwright-core")
const assert=require("node:assert/strict")
const fs=require("node:fs")
const path=require("node:path")
const dist=process.argv[2] || "dist"
const {version,build}=JSON.parse(fs.readFileSync(path.join(dist,"ui-version.json")))
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
 try {
  const context=await browser.newContext()
  const page=await context.newPage()
  const errors=[]
  page.on("pageerror",e=>errors.push(e.message))
  let patch=0
  const update=route=>route.fulfill({json:{...JSON.parse(fs.readFileSync(path.join(dist,"ui-version.json"))),
   version:"2.0."+patch,summary:"스트림 연결 상태 표시를 개선하고 키보드 입력 오류를 수정했습니다."}})
  await page.route("**/*",route=>{
   const url=new URL(route.request().url())
   if(url.origin!=="https://test.invalid")return route.abort()
   if(url.pathname==="/ui-version.json" && patch)return update(route)
   if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:`
    <html lang="ko-KR" data-theme="dark"><head><meta charset="utf-8">
    <link rel="stylesheet" href="styles/app.css"><script type="module" src="ui-notice-${build}.js"></script></head>
    <body><div id="root" class="root"></div></body></html>`})
   return route.fulfill({path:path.join(dist,url.pathname)})
  })
  await page.goto("https://test.invalid/")
  await page.evaluate(async()=>{
   localStorage.setItem("mlSettings",JSON.stringify({language:"ko-KR",theme:"dark"}))
   const {AppShell}=await import("/component/shell.js")
   const shell=new AppShell("Console")
   for(const [id,icon,label] of [["library","library","내 PC"],["settings","settings","설정"],["admin","shield","관리"]])
    shell.addNavItem(id,icon,label,()=>{})
   shell.addFooterItem("logout","로그아웃",()=>{})
   shell.setHeader({title:"내 PC"})
   shell.mount(document.querySelector("#root"))
   await document.fonts.ready
  })
  await page.keyboard.press("Escape")
  const button=page.locator(".ui-theme-row .rail-item:not([data-ui-version])")
  const badge=page.locator("[data-ui-version]")
  const name=await button.getAttribute("aria-label")
  assert.ok(name && !name.includes(version))
  for(const width of [1440,1081,1080,768,641,640,360,320]){
   await page.setViewportSize({width,height:720})
   for(const theme of ["dark","light"]){
    assert.equal(await page.locator("html").getAttribute("data-theme"),theme)
    assert.equal(await badge.count(),1)
    assert.equal(await page.locator(".page-header [data-ui-version]").count(),0)
    assert.equal(await badge.textContent(),"버전")
    assert.equal(await button.getAttribute("aria-label"),name)
    const layout=await page.evaluate(()=>{
     const box=el=>el.getBoundingClientRect()
     const label=box(document.querySelector("[data-ui-version]"))
     const toggle=box(document.querySelector(".ui-theme-row .rail-item:not([data-ui-version])"))
     const a=getComputedStyle(document.querySelector("[data-ui-version]"))
     const b=getComputedStyle(document.querySelector(".ui-theme-row .rail-item:not([data-ui-version])"))
     const metrics=el=>{
      const i=box(el.querySelector(".icon")),l=box(el.querySelector(".btn-label"))
      const column=getComputedStyle(el).flexDirection==="column"
      return [i.width,i.height,...(!l.width?[]:column?[l.top-i.bottom]:[l.left-i.right,i.y+i.height/2-l.y-l.height/2])]
     }
     const icon=metrics(document.querySelector("[data-ui-version]"))
     const peer=metrics(document.querySelector(".ui-theme-row button"))
     const same=icon.every((v,i)=>Math.abs(v-peer[i])<1) && Math.abs(label.height-toggle.height)<1 && ["display","alignItems","fontWeight","letterSpacing","fontFamily","fontSize","padding","borderRadius","justifyContent","gap","minHeight"].every(k=>a[k]===b[k])
     const buttons=[...document.querySelectorAll(".rail button:not([data-ui-version])")].map(box)
     return {same,inside:label.left>=0 && label.right<=innerWidth && label.bottom<=innerHeight && label.width>0,
      clear:buttons.every(b=>label.left>=b.right || label.right<=b.left || label.top>=b.bottom || label.bottom<=b.top),
      above:label.bottom<=toggle.top && Math.abs(label.left-toggle.left)<2 && Math.abs(label.width-toggle.width)<2,
      button:toggle.width>=40 && toggle.height>=36,overflow:document.documentElement.scrollWidth-innerWidth}
    })
    assert.ok(layout.same && layout.inside && layout.clear && layout.button && layout.overflow<=0 &&
      layout.above,JSON.stringify({width,theme,layout}))
    assert.equal(await page.getByRole("link",{name:"버전",exact:true}).count(),1)
    patch++
    await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")))
    await page.waitForSelector("#ui-update",{timeout:2000})
    await page.waitForTimeout(200)
    const anchored=await page.evaluate(()=>{
     const b=document.querySelector("[data-ui-version]").getBoundingClientRect()
     const n=document.querySelector("#ui-update")
     const r=n.getBoundingClientRect()
     const tip=parseFloat(n.style.getPropertyValue("--tip"))+r.left+1
     return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight &&
      Math.abs(r.bottom+12-b.top)<2 && Math.abs(tip-(b.left+b.width/2))<2
    })
    assert.ok(anchored,"anchor at "+width)
    if(process.env.SHOTS && [1440,768,320].includes(width))
     await page.screenshot({path:path.join(process.env.SHOTS,width+"-"+theme+".png")})
    if(theme==="light")await page.mouse.click(width-2,2)
    else await page.keyboard.press("Escape")
    assert.equal(await page.locator("#ui-update").count(),0)
    if(theme==="dark")await button.click()
    else {await button.focus();await page.keyboard.press("Enter")}
   }
  }
  // Mount the actual viewer controls without opening a session. Only expose
  // the private sidebar class in this intercepted, isolated browser response.
  const stream=await page.context().newPage()
  stream.on("pageerror",e=>errors.push(e.message))
  await stream.route("**/*",route=>{
   const url=new URL(route.request().url())
   if(url.origin!=="https://test.invalid")return route.abort()
   if(url.pathname==="/ui-version.json")return update(route)
   if(url.pathname==="/config.js")return route.fulfill({contentType:"text/javascript",body:"export default {}"})
   if(url.pathname==="/viewer.js")return route.fulfill({contentType:"text/javascript",
    body:fs.readFileSync(path.join(dist,"viewer.js"),"utf8")+"\nexport {ViewerSidebar}"})
   if(url.pathname==="/stream.html")return route.fulfill({contentType:"text/html",body:`
    <html class="stream" lang="ko-KR" data-theme-mode="dark" data-theme="dark"><head><meta charset="utf-8">
    <link rel="stylesheet" href="styles/app.css"><script type="module" src="ui-notice-${build}.js"></script></head>
    <body class="stream"><div id="root"></div><div class="sidebar-overlay sidebar-edge-left" id="sidebar-root">
    <div class="sidebar-background"><button id="sidebar-button" class="sidebar-button"></button>
    <div id="sidebar-parent" class="sidebar-content"></div></div></div></body></html>`})
   return route.fulfill({path:path.join(dist,url.pathname)})
  })
  patch++
  await stream.goto("https://test.invalid/stream.html")
  await stream.evaluate(async()=>{
   const {ViewerSidebar}=await import("/viewer.js")
   const sidebar=new ViewerSidebar({isMuted:()=>false,onScreenKeyboardModeWillChange(){},
    getInputConfig:()=>({mouseMode:"relative",touchMode:"mouseRelative"})},{},1)
   const {setSidebar}=await import("/component/sidebar/index.js")
   setSidebar(sidebar)
   await document.fonts.ready
  })
  await stream.locator("#sidebar-button").click({timeout:3000})
  await stream.getByRole("link",{name:"버전",exact:true}).waitFor({timeout:3000})
  for(const width of [1024,320]){
   await stream.setViewportSize({width,height:720})
   for(const theme of ["dark","light"]){
    await stream.waitForFunction(t=>document.documentElement.dataset.theme===t,theme,{timeout:3000})
    await stream.waitForTimeout(350)
    await stream.locator("[data-ui-version]").hover()
    await stream.waitForTimeout(200)
    const ok=await stream.evaluate(()=>{
     const n=document.querySelector("#ui-update")
     if(!n)return false
     const r=n.getBoundingClientRect()
     const badge=document.querySelector("[data-ui-version]")
     const b=badge.getBoundingClientRect()
     const label=badge.querySelector(".btn-label")
     const style=getComputedStyle(badge)
     return getComputedStyle(label).color===style.color && getComputedStyle(label).fontFamily===style.fontFamily &&
      badge.classList.contains("desktop-button") && r.left>=0 && r.right<=innerWidth &&
      r.top>=0 && r.bottom<=innerHeight && (r.bottom<=b.top || r.top>=b.bottom)
    })
    assert.ok(ok,"stream bubble "+width+" "+theme)
    if(process.env.SHOTS)await stream.screenshot({path:path.join(process.env.SHOTS,"stream-"+width+"-"+theme+".png")})
    await button.click()
   }
  }
  assert.deepEqual(errors,[])
  console.log("Theme and version layout passed at 8 widths in both themes")
 }finally{await browser.close()}
})()
