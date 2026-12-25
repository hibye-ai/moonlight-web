// Exercise the built shell and stylesheet without a server or user account.
const {chromium}=require("playwright-core")
const assert=require("node:assert/strict")
const fs=require("node:fs")
const path=require("node:path")
const dist=process.argv[2] || "dist"
const {version}=JSON.parse(fs.readFileSync(path.join(dist,"ui-version.json")))
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
 try {
  const page=await browser.newPage()
  const errors=[]
  page.on("pageerror",e=>errors.push(e.message))
  await page.route("**/*",route=>{
   const url=new URL(route.request().url())
   if(url.origin!=="https://test.invalid")return route.abort()
   if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:`
    <html lang="ko-KR" data-theme="dark"><head><meta charset="utf-8">
    <link rel="stylesheet" href="styles/app.css"><script type="module" src="ui-notice-${version}.js"></script></head>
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
  const button=page.locator(".ui-theme-row button")
  const badge=page.locator("[data-ui-version]")
  const name=await button.getAttribute("aria-label")
  assert.ok(name && !name.includes(version))
  for(const width of [1440,1081,1080,768,641,640,360,320]){
   await page.setViewportSize({width,height:720})
   for(const theme of ["dark","light"]){
    assert.equal(await page.locator("html").getAttribute("data-theme"),theme)
    assert.equal(await badge.count(),1)
    assert.equal(await page.locator(".page-header [data-ui-version]").count(),0)
    assert.equal(await badge.textContent(),"UI v"+version)
    assert.equal(await button.getAttribute("aria-label"),name)
    const layout=await page.evaluate(()=>{
     const box=el=>el.getBoundingClientRect()
     const label=box(document.querySelector("[data-ui-version]"))
     const toggle=box(document.querySelector(".ui-theme-row button"))
     const buttons=[...document.querySelectorAll(".rail button")].map(box)
     return {inside:label.left>=0 && label.right<=innerWidth && label.bottom<=innerHeight && label.width>0,
      clear:buttons.every(b=>label.left>=b.right || label.right<=b.left || label.top>=b.bottom || label.bottom<=b.top),
      side:label.left>=toggle.right,below:label.top>=toggle.bottom,
      button:toggle.width>=40 && toggle.height>=36,overflow:document.documentElement.scrollWidth-innerWidth}
    })
    assert.ok(layout.inside && layout.clear && layout.button && layout.overflow<=0 &&
      (width>1080?layout.side:layout.below),JSON.stringify({width,theme,layout}))
    if(theme==="dark")await button.click()
    else {await button.focus();await page.keyboard.press("Enter")}
   }
  }
  assert.deepEqual(errors,[])
  console.log("Theme and version layout passed at 8 widths in both themes")
 }finally{await browser.close()}
})()
