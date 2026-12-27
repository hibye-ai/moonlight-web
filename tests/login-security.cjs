// Only synthetic accounts on the isolated origin. Never contact a server or a host PC.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const policy = fs.readFileSync('src/api/auth/security_headers.rs', 'utf8').match(/const POLICY: &str =\s*"([^"]+)"/)[1]
    const credentials = {name: 'demo-user', password: 'local-test-only'}
    const code = '827435'
    const errors = []
    const posts = []
    let mode = 'plain'
    let signedIn = false
    await page.route('https://test.invalid/', route => route.fulfill({
        contentType: 'text/html', headers: {'content-security-policy': policy},
        body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/styles/app.css">' +
            '<div id="modal-overlay" class="modal-background modal-disabled"><div class="modal-content" id="modal-parent"></div></div>' +
            '<div id="notification-list"></div>'
    }))
    await page.route('**/api/**', route => {
        const req = route.request()
        const url = new URL(req.url())
        if (url.origin !== 'https://test.invalid' || url.search || url.hash) {
            errors.push('unsafe request URL')
            return route.abort()
        }
        const endpoint = req.method() + ' ' + url.pathname
        if (endpoint === 'GET /api/roles') return route.fulfill({json: {roles: []}})
        if (endpoint === 'GET /api/authenticate') return route.fulfill({status: signedIn ? 200 : 401, json: {}})
        if (endpoint === 'POST /api/logout') {
            signedIn = false
            return route.fulfill({status: 204})
        }
        if (endpoint === 'POST /api/login') {
            const form = req.postDataJSON()
            posts.push(form)
            if (mode === 'throttle') return route.fulfill({status: 429, json: {}})
            if (mode === 'challenge' && !form.second_factor) {
                return route.fulfill({status: 401, json: {second_factor_required: true}})
            }
            signedIn = mode !== 'no-cookie' && form.name === credentials.name && form.password === credentials.password &&
                (mode !== 'challenge' || form.second_factor === code)
            return route.fulfill({status: 200, json: {}})
        }
        errors.push('unexpected ' + endpoint)
        return route.abort()
    })
    await page.reload()
    await page.evaluate(async () => {
        window.violations = []
        document.addEventListener('securitypolicyviolation', e => violations.push(e.violatedDirective))
        window.auth = await import('/api.js')
        window.modals = await import('/component/modal/index.js')
        window.Factor = (await import('/component/modal/second_factor.js')).SecondFactorPrompt
        window.AddUser = (await import('/component/user/add_modal.js')).AddUserModal
        await WebAssembly.compile(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0))
    })
    const password = page.locator('input[autocomplete=current-password]')
    const otp = page.locator('input[autocomplete=one-time-code]')
    const start = async () => {
        await page.evaluate(() => { window.login = auth.tryLogin() })
        await page.locator('[autocomplete=username]').fill(credentials.name)
        assert.equal(await password.getAttribute('type'), 'password')
        await password.fill(credentials.password)
    }
    const accepted = () => page.evaluate(async () => !!await login)
    const clean = async () => {
        const remaining = await page.evaluate(() => [...document.querySelectorAll('#modal-parent input')]
            .filter(input => input.type !== 'checkbox' && !!input.value).map(input => input.type))
        assert.deepEqual(remaining, [])
    }
    const signOut = async () => page.evaluate(async () => { await auth.apiLogout(await login) })
    await start()
    await password.press('Enter')
    assert.equal(await accepted(), true)
    assert.deepEqual(posts.shift(), credentials)
    await clean()
    await signOut()
    for (mode of ['no-cookie', 'throttle']) {
        await start()
        await password.press('Enter')
        assert.equal(await accepted(), false)
        assert.deepEqual(posts.shift(), credentials)
        await clean()
    }
    mode = 'challenge'
    await start()
    await password.press('Enter')
    await otp.waitFor()
    assert.equal(await otp.getAttribute('type'), 'password')
    await clean()
    await otp.fill(code)
    await otp.press('Enter')
    assert.equal(await accepted(), true)
    assert.deepEqual(posts.splice(0), [credentials, {...credentials, second_factor: code}])
    await clean()
    await signOut()
    await start()
    await password.press('Enter')
    await otp.fill(code)
    await otp.press('Escape')
    assert.equal(await accepted(), false)
    assert.deepEqual(posts.splice(0), [credentials])
    await clean()

    // A cached tab can regain the same DOM after navigation.
    await start()
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true})))
    await clean()
    await password.press('Escape')
    assert.equal(await accepted(), false)
    if (await page.evaluate(() => typeof auth.apiAuthenticateState === 'function')) {
        await page.evaluate(() => { window.login = auth.tryLogin({firstAdminSetup: true}) })
        const fields = page.locator('input[autocomplete=new-password]')
        assert.equal(await fields.count(), 2)
        await fields.first().fill(credentials.password)
        await fields.last().fill(credentials.password)
        await fields.last().press('Escape')
        assert.equal(await accepted(), false)
        await clean()
    }

    // An old form must clear its own fields without hiding its successor.
    await start()
    const previous = await password.elementHandle()
    const file = page.locator('input[type=file]')
    const hasFile = !!await file.count()
    if (hasFile) {
        await page.evaluate(() => { File.prototype.text = () => new Promise(resolve => { window.completeRead = resolve }) })
        await file.setInputFiles({name: 'example.txt', mimeType: 'text/plain', buffer: Buffer.from('demo')})
    }
    await page.evaluate(() => { window.next = modals.showModal(new Factor({action: 'begin'})) })
    assert.equal(await accepted(), false)
    if (hasFile) await page.evaluate(() => { completeRead('late input') })
    assert.equal(await previous.evaluate(input => input.value), '')
    await page.locator('#ml-factor-password').fill(credentials.password)
    await page.evaluate(() => modals.showModal(null))
    assert.equal(await page.evaluate(() => next), null)
    await clean()
    await page.evaluate(() => { window.add = modals.showModal(new AddUser({host_url: '/api', bearer: null})) })
    const newPassword = page.locator('input[autocomplete=new-password]')
    assert.equal(await newPassword.getAttribute('type'), 'password')
    await newPassword.fill(credentials.password)
    await newPassword.press('Escape')
    assert.equal(await page.evaluate(() => add), null)
    assert.equal(await newPassword.inputValue(), '')

    for (const action of ['expire', 'pagehide']) {
        const closed = await page.evaluate(async action => {
            const setup = {setup_id: 'fixture', secret: 'example-setup-key', qr: 'AA==', recovery_codes: ['example-recovery-code']}
            const prompt = new Factor({action: 'confirm', setup}, Date.now() + (action === 'expire' ? 25 : 30000))
            const done = modals.showModal(prompt)
            const qr = document.querySelector('.factor-setup img')
            const text = [...document.querySelectorAll('.factor-setup code')]
            const rendered = !!qr?.src && text.length === 2 && text.every(node => node.textContent)
            if (action === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'))
            const result = await done
            return [rendered, result, prompt.expired, qr.hasAttribute('src'), text.some(node => !!node.textContent),
                !!(setup.secret || setup.qr || setup.recovery_codes[0])]
        }, action)
        assert.deepEqual(closed, [true, null, action === 'expire', false, false, false])
    }
    const residue = await page.evaluate(values => {
        const sources = [JSON.stringify(localStorage), JSON.stringify(sessionStorage), JSON.stringify(history.state),
            location.href, document.cookie, document.body.textContent]
        return values.some(value => sources.some(text => text.includes(value)))
    }, [credentials.password, code, 'example-setup-key', 'example-recovery-code'])
    assert.equal(residue, false)
    assert.deepEqual(await page.evaluate(() => violations), [])
    assert.deepEqual(posts, [])
    assert.deepEqual(errors, [])
    console.log('Login, session confirmation, MFA, form cleanup and CSP checks passed')
}).catch(error => { console.error(error); process.exitCode = 1 })
