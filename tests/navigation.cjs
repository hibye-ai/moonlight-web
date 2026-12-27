const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const ids = await page.evaluate(async () => {
        const {parseStreamId, isAppState, isAdminState, restoreNavigation} = await import('/navigation.js')
        sessionStorage.setItem('mlState', '{')
        const damaged = restoreNavigation('mlState', isAppState)
        sessionStorage.setItem('mlState', JSON.stringify({display:'games', hostId:'1'}))
        return {
            parsed: [null,'','0','12','-1','12x','1.5','2e3','4294967295','4294967296'].map(parseStreamId),
            screens: [{display:'settings', appId:3}, {display:'games'}, {display:'games', hostId:2},
                {display:'settings', hostId:3, appId:4, appTitle:'Test'}].map(isAppState),
            admin: [{tab:'backup'}, {tab:'sessions'}, {tab:'users', user_id:null}, {tab:'roles', role_id:'2'}, {tab:'invalid'}].map(isAdminState),
            damaged, invalid: restoreNavigation('mlState', isAppState)
        }
    })
    assert.deepEqual(ids, {parsed:[null,null,0,12,null,null,null,null,4294967295,null],
        screens:[false,false,true,true], admin:[true,true,true,false,false], damaged:null, invalid:null})
    const endpoints = {
        authenticate: {}, user: {id:1, name:'Example', role:'User', is_default_user:false},
        role: {role:{id:1,permissions:{allow_codec_h264:true}, default_settings:{}}}, hosts: {hosts:[]}
    }
    const unknown = []
    await page.route('**/api/**', route => {
        const key = new URL(route.request().url()).pathname.split('/').pop()
        if (!Object.hasOwn(endpoints, key)) { unknown.push(key); return route.abort() }
        return route.fulfill({contentType:'application/json', body:JSON.stringify(endpoints[key])+'\n'})
    })
    const start = () => page.evaluate(async () => { await import('/index.js') })
    const view = name => page.locator('[data-view="'+name+'"]').waitFor()
    await start()
    await view('hosts')
    const initial = await page.evaluate(() => history.length)
    await page.locator('[data-nav="settings"]').click()
    await view('settings')
    assert.equal(await page.evaluate(() => history.length), initial+1)
    await page.reload()
    await start()
    await view('settings')
    assert.equal(await page.evaluate(() => history.length), initial+1)
    await page.goBack()
    await view('hosts')
    await page.goForward()
    await view('settings')
    await page.evaluate(() => dispatchEvent(new PopStateEvent('popstate', {state: {display:'games', hostId:-1}})))
    await view('settings')
    await page.reload()
    await page.evaluate(() => {
        history.replaceState(null, '')
        for (const key of ['localStorage','sessionStorage']) {
            Object.defineProperty(window,key,{get() {throw new DOMException('blocked','SecurityError')}})
        }
    })
    await start()
    await view('hosts')
    await page.locator('[data-nav="settings"]').click()
    await view('settings')
    await page.goBack()
    await view('hosts')
    assert.deepEqual(unknown, [])
    console.log('Stream IDs, invalid navigation, reload, Back/Forward and blocked storage passed')
}).catch(error => { console.error(error); process.exitCode = 1 })
