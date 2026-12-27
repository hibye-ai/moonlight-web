// Exercise the actual stream shell without connecting to a remote PC.
const {chromium} = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const dist = process.argv[2] || 'dist'
;(async () => {
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM})
    try {
        for (const touch of [false, true]) {
            const page = await browser.newPage({hasTouch: touch, viewport: {width: touch ? 360 : 1280, height: 800}})
            page.setDefaultTimeout(2500)
            await page.route('**/*', route => {
                const {pathname} = new URL(route.request().url())
                const file = path.join(dist, pathname)
                if (pathname === '/stream.html') return route.fulfill({contentType: 'text/html',
                    body: fs.readFileSync(file,'utf8').replace(/<script type="module"[^>]*><[/]script>/g,'')})
                return route.fulfill({path: file})
            })
            await page.goto('https://test.invalid/stream.html')
            await page.evaluate(async () => {
                window.menu = await import('/component/sidebar/index.js')
                window.restored = 0
                menu.setSidebar({restoreInputFocus(){ restored++ }, mount(el) { el.innerHTML = '<button id="inside">Settings</button>' }})
                window.inputs = []
                for (const type of ['mousedown','mouseup','touchstart','touchend']) {
                    document.addEventListener(type, () => inputs.push(type))
                }
            })
            const activate = selector => touch ? page.tap(selector) : page.click(selector)
            const outside = () => touch ? page.touchscreen.tap(12,12) : page.mouse.click(12,12)
            const open = () => page.evaluate(() => menu.isSidebarExtended())
            const verify = async expanded => {
                assert.equal(await open(), expanded)
                assert.equal(await page.getAttribute('#sidebar-button','aria-expanded'),String(expanded))
                assert.equal(await page.getAttribute('#sidebar-button','aria-controls'),'sidebar-parent')
                assert.ok(await page.getAttribute('#sidebar-button','aria-label'))
                assert.equal(await page.locator('#sidebar-parent').evaluate(el=>el.inert),!expanded)
            }
            await verify(false)
            await page.evaluate(()=>document.getElementById('inside').focus())
            assert.notEqual(await page.evaluate(()=>document.activeElement.id),'inside')
            await page.focus('#sidebar-button')
            await page.keyboard.press('Enter')
            await verify(true)
            await page.keyboard.press('Tab')
            assert.equal(await page.evaluate(()=>document.activeElement.id),'inside')
            await page.keyboard.press('Shift+Tab')
            await page.keyboard.press('Space')
            await verify(false)
            assert.equal(await page.evaluate(()=>restored),0)
            for (const edge of ['left','right','up','down']) {
                await page.evaluate(edge => { menu.setSidebarStyle({edge}); inputs.length = 0 }, edge)
                await activate('#sidebar-button')
                await verify(true)
                await activate('#inside')
                await verify(true)
                await outside()
                await verify(false)
                await activate('#sidebar-button')
                await activate('#sidebar-button')
                await verify(false)
                assert.deepEqual(await page.evaluate(() => inputs), [])
                await outside()
                await verify(false)
                assert.ok(await page.evaluate(() => inputs.length >= 2))
            }
            assert.equal(await page.evaluate(()=>restored),8)
            await page.close()
        }
        console.log('Sidebar dismissal passed for mouse and touch on all four edges')
    } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
