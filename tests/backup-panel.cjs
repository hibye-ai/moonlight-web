// Use only generated fixtures on the isolated test origin. No account or real backup is read.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const js = fs.readFileSync(path.join(process.argv[2] || 'dist', 'admin.js'), 'utf8')
    const body = js.replace(/^startApp\(\);?$/m, '') + '\nexport { BackupPanel }'
    await page.route('https://test.invalid/admin.js', r => r.fulfill({body, contentType:'text/javascript'}))
    const calls = []
    let status = 500
    await page.route('https://test.invalid/api/backup', r => {
        calls.push(r.request().method())
        return r.fulfill({status, json:{}})
    })
    const checks = await page.evaluate(async () => {
        document.body.insertAdjacentHTML('beforeend', '<div id="modal-overlay" class="modal-background modal-disabled"><div id="modal-parent" class="modal-content"></div></div>')
        const {BackupPanel} = await import('/admin.js')
        const {restoreBrowserProfileBackup: restore} = await import('/settings_profiles.js')
        const panel = new BackupPanel({host_url:'/api', bearer:null})
        panel.mount(document.querySelector('#root'))
        const {admin} = (await import('/i18n.js')).getTranslations('ko-KR')
        const original = JSON.stringify({fps:90})
        restore({globalSettings:original, profiles:'{}'})
        let invalid = false
        try { restore({globalSettings:'{}',profiles:'{'}) } catch { invalid = true }
        const kept = localStorage.getItem('mlSettings') === original
        const write = Storage.prototype.setItem
        Storage.prototype.setItem = function(key, value) {
            if (key === 'mlSettingsProfiles') throw new DOMException('quota','QuotaExceededError')
            return write.call(this, key, value)
        }
        window.confirm = () => true
        return {invalid, kept, admin}
    })
    assert.ok(checks.invalid && checks.kept)
    const buttons = page.locator('.backup-panel button')
    const message = page.locator("#modal-overlay:not(.modal-disabled) .modal-message-text")
    const file = page.locator('.backup-panel input[type=file]')
    const bundle = {format:'moonlight-web-backup',version:1,server:{fixture:true},browser:{globalSettings:'{"fps":60}',profiles:'{}'}}
    const choose = () => file.setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bundle))})
    const dismiss = async () => {
        await page.locator('.modal-message button').click()
        await page.locator('.backup-panel button:enabled').first().waitFor()
    }
    await buttons.first().click()
    assert.equal(await message.textContent(), checks.admin.backupExportFailed)
    assert.equal(await page.locator('.backup-panel button:disabled').count(), 2)
    await dismiss()
    await choose()
    assert.equal(await message.textContent(), checks.admin.backupRestoreFailed)
    await dismiss()
    status = 200
    await choose()
    assert.equal(await message.textContent(), checks.admin.backupBrowserRestoreFailed)
    assert.equal(await page.evaluate(() => localStorage.getItem('mlSettings')), '{"fps":90}')
    assert.equal(await page.evaluate(() => localStorage.getItem('mlSettingsProfiles')), '{}')
    assert.deepEqual(calls, ['GET','POST','POST'])
    console.log('Simulated backup failures, busy controls, malformed data and local rollback passed')
}).catch(error => {console.error(error); process.exitCode = 1})
