const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    await page.evaluate(async () => {
        const { GameList } = await import('/component/game/list.js')
        const api = {host_url: '/api', bearer: null}
        const apps = Array.from({length: 120}, (_, i) => ({app_id: i+1, title: 'Game ' + String(i+1).padStart(3, '0')}))
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = 'red'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        const art = await new Promise(resolve => canvas.toBlob(resolve))
        const requests = window.requests = {apps: 0, user: 0, images: [], urls: 0, opens: 0}
        const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
        URL.createObjectURL = blob => { requests.urls++; return create(blob) }
        URL.revokeObjectURL = url => { requests.urls--; revoke(url) }
        window.open = () => { requests.opens++ }
        window.fetch = async url => {
            const {pathname, searchParams} = new URL(url, location.href)
            switch (pathname) {
                case '/api/user': requests.user++; return Response.json({id: 1})
                case '/api/apps': requests.apps++; return Response.json({apps})
                case '/api/app/image': {
                    const id = Number(searchParams.get('app_id'))
                    requests.images.push(id)
                    if (id === 119) return new Response(null, {status: 404})
                    return new Response(art)
                }
                default: throw new Error(pathname)
            }
        }
        const games = window.games = new GameList(api, 42, null)
        games.mount(document.querySelector('main'))
        games.setActiveGame(1)
        games.setActiveGame(1)
    })
    await page.waitForSelector('.game-tile')
    await page.waitForSelector('.hero.has-art')
    await page.waitForSelector('.game-art:not([hidden])')
    const first = await page.evaluate(() => requests)
    console.log('Initial library', {apps: first.apps, user: first.user, covers: first.images.length, active: first.images.filter(i => i === 1).length})
    assert.equal(first.apps, 1)
    assert.ok(first.user <= 1)
    assert.ok(first.images.length > 0 && first.images.length < 60)
    assert.equal(first.images.filter(i => i === 1).length, 1)
    await page.locator('input[type=search]').fill('Game 120')
    await page.waitForSelector('.game-art:not([hidden])')
    assert.equal(await page.locator('.game-tile').count(), 1)
    assert.equal(await page.locator('.hero-title').textContent(), 'Game 001')
    await page.evaluate(() => games.setActiveGame(120))
    await page.waitForSelector('.hero.has-art')
    assert.equal(await page.evaluate(() => requests.images.filter(i => i === 120).length), 1)
    await page.locator('input[type=search]').fill('Game 119')
    await page.waitForFunction(() => requests.images.includes(119))
    await page.evaluate(() => games.setActiveGame(null))
    assert.equal(await page.locator('.hero.has-art').count(), 0)
    await page.locator('input[type=search]').fill('Game 120')
    await page.waitForSelector('.game-art:not([hidden])')
    await page.evaluate(() => games.unmount(document.querySelector('main')))
    assert.equal(await page.evaluate(() => requests.urls), 0)
    await page.evaluate(() => games.mount(document.querySelector('main')))
    await page.waitForSelector('.game-art:not([hidden])')
    assert.equal(await page.evaluate(() => requests.images.filter(i => i === 120).length), 1)
    const latest = await page.evaluate(async () => {
        const fetch = window.fetch
        const responses = []
        window.fetch = url => url.startsWith('/api/apps') ? new Promise(resolve => responses.push(resolve)) : fetch(url)
        const old = games.forceFetch()
        const current = games.forceFetch()
        responses[1](Response.json({apps:[{app_id:120, title:'Game 120 new'}]}))
        await current
        responses[0](Response.json({apps:[{app_id:120, title:'Game 120 obsolete'}]}))
        await old
        return document.querySelector('.game-title').textContent
    })
    assert.equal(latest, 'Game 120 new')
}).catch(error => { console.error(error); process.exitCode = 1 })
