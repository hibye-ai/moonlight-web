const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const initial = await page.evaluate(async () => {
        const { HostList } = await import('/component/host/list.js')
        const { GameList } = await import('/component/game/list.js')
        const { apiGetUser } = await import('/api.js')
        const api = {host_url:'/api', bearer:null}
        const actions = window.actions = {open:0, game:0, settings:0, users:0, hosts:0}
        window.open = () => { actions.game++ }
        window.fetch = async url => {
            const {pathname} = new URL(url, location.href)
            switch (pathname) {
                case '/api/user': actions.users++; return Response.json({id:1, role:'User'})
                case '/api/hosts': {
                    actions.hosts++
                    const hosts = [1, 2, 3].map(id => ({host_id:id, name:'PC '+id, paired:'Paired', server_state:'Free', owner:'ThisUser'}))
                    return new Response(JSON.stringify({hosts})+'\n')
                }
                case '/api/app/image': return new Response(null, {status:404})
                default: throw new Error(pathname)
            }
        }
        const hosts = window.hosts = new HostList(api)
        hosts.addHostOpenListener(() => actions.open++)
        const root = document.querySelector('main')
        hosts.mount(root)
        await Promise.all([hosts.forceFetch(), hosts.forceFetch(), apiGetUser(api)])
        const games = new GameList(api, 1, [{app_id: 2, title:'Game'}])
        games.addSettingsListener(() => actions.settings++)
        games.mount(root)
        return actions
    })
    assert.deepEqual(initial, {open:0, game:0, settings:0, users:1, hosts:1})
    const menu = page.locator('#context-menu')
    for (const selector of ['.host-tile','.game-tile']) {
        const more = page.locator(selector + ' .tile-more').first()
        for (const key of ['Enter','Space']) {
            await more.focus()
            await page.keyboard.press(key)
            await menu.waitFor({state:'visible'})
            assert.ok(await menu.locator('button').first().evaluate(b => document.activeElement === b))
            await page.keyboard.press('ArrowUp')
            assert.ok(await menu.locator('button').last().evaluate(b => document.activeElement === b))
            await page.keyboard.press('ArrowDown')
            await page.keyboard.press('Escape')
            assert.equal(await menu.isVisible(), false)
            assert.ok(await more.evaluate(b => document.activeElement === b))
        }
    }
    await page.locator('.game-tile .tile-more').press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.deepEqual(await page.evaluate(() => [actions.open, actions.game, actions.settings]), [0,0,1])
    await page.locator('.host-tile .tile-more').first().click()
    await menu.waitFor({state:'visible'})
    await page.mouse.click(958, 718)
    assert.equal(await menu.isVisible(), false)
    await page.locator('.host-tile').first().press('Enter')
    await page.locator('.game-tile').press('Space')
    const outcome = await page.evaluate(() => {
        const detached = hosts.getHosts()[0]
        hosts.removeList(0)
        detached.divElement.dispatchEvent(new Event('ml-hostopen'))
        return [actions.open, actions.game, hosts.getHosts().length]
    })
    assert.deepEqual(outcome, [1,1,2])
    console.log('Library menus, focus, single activation and listener cleanup passed')
}).catch(error => { console.error(error); process.exitCode = 1 })
