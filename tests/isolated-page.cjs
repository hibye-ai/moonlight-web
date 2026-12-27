// Exercise compiled modules on a synthetic origin. Never contact a live server or PC.
const {chromium} = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const dist = path.resolve(process.argv[2] || 'dist')

module.exports = async function isolatedPage(run) {
    const browser = await chromium.launch({executablePath: process.env.CHROMIUM})
    try {
        const page = await browser.newPage({locale: 'ko-KR', viewport: {width: 960, height: 720}})
        const errors = []
        page.on('pageerror', e => errors.push(e.message))
        page.setDefaultTimeout(4000)
        await page.route('**/*', route => {
            const url = new URL(route.request().url())
            if (url.origin !== 'https://test.invalid') return route.abort()
            if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body:
                '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/styles/app.css">' +
                '<div id="notification-list"></div><div id="context-menu" class="context-menu-background context-menu-disabled"></div><main id="root"></main>'})
            if (url.pathname === '/config.js') return route.fulfill({contentType: 'text/javascript', body: 'export default {}'})
            const file = path.join(dist, url.pathname)
            if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) return route.abort()
            return route.fulfill({path: file})
        })
        await page.goto('https://test.invalid/')
        await run(page)
        assert.deepEqual(errors, [])
    } finally {
        await browser.close()
    }
}
