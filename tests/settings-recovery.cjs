const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const settings = await page.evaluate(async () => {
        const {getScopedStreamSettings} = await import('/settings_profiles.js')
        const {StreamSettingsComponent} = await import('/component/settings_menu.js')
        const {normalizeLanguage} = await import('/i18n.js')
        const {toggleStoredTheme} = await import('/theme.js')
        const role = {videoSizeCustom: {width: 1280, height: 720}, fps: 90, videoCodec: 'av1'}
        localStorage.setItem('mlSettings', JSON.stringify({
            fps: 0, language: 'fr-CA', videoCodec: 'bogus', pageStyle: 'old', audioJitterTargetMs: 0,
            videoSizeCustom: {width: 1600, height: -1}, controllerConfig: {invertAB: true, sendIntervalOverride: 120},
            ['__proto__']: {unexpected: true}, constructor: {prototype: {unexpected: true}}
        }))
        localStorage.setItem('mlSettingsProfiles', JSON.stringify({
            hosts: {1: {videoSizeCustom: null, bitrate: 15000, adaptiveBitrate: false, dataTransport: 'webrtc'}},
            apps: {'1:2': {videoSizeCustom: {height: 900}, controllerConfig: {sendIntervalOverride: null},
                dataTransport: 'invalid', bitrate: -4, fps: '60', adaptiveBitrate: 'true', audioSampleQueueSize: [], videoFrameQueueSize: 0}}
        }))
        const value = getScopedStreamSettings(role, {hostId: 1, appId: 2})
        const plain = getScopedStreamSettings(role)
        const component = new StreamSettingsComponent({allow_codec_av1: true, allow_transport_webrtc: true}, value)
        component.mount(document.querySelector('#root'))
        document.querySelector('#fps').stepUp()
        const next = component.getStreamSettings()
        toggleStoredTheme()
        return {value, plain, fps: next.fps, roleHeight: role.videoSizeCustom.height,
            language: JSON.parse(localStorage.getItem('mlSettings')).language,
            safe: !({}).unexpected && !value.unexpected && !Object.hasOwn(value, 'constructor'),
            invalidLanguages: ['constructor', '__proto__', 'toString'].map(normalizeLanguage)}
    })
    const {value, plain} = settings
    assert.equal(settings.safe, true)
    assert.equal(settings.roleHeight, 720)
    assert.equal(settings.language, 'fr-CA')
    assert.equal(settings.fps, 91)
    assert.deepEqual(settings.invalidLanguages, ['ko-KR','ko-KR','ko-KR'])
    assert.equal(plain.language, 'fr-FR')
    assert.equal(plain.pageStyle, 'moonlight')
    assert.deepEqual(plain.videoSizeCustom, {width: 1600, height: 720})
    assert.deepEqual(value.videoSizeCustom, {width: 1600, height: 900})
    assert.deepEqual(value.controllerConfig, {invertAB: true, invertXY: false, sendIntervalOverride: null})
    assert.equal(plain.controllerConfig.sendIntervalOverride, 120)
    assert.equal(value.videoCodec, 'av1')
    assert.equal(value.audioJitterTargetMs, 0)
    assert.equal(value.videoFrameQueueSize, 3)
    assert.equal(value.audioSampleQueueSize, 20)
    assert.equal(value.fps, 90)
    assert.equal(value.bitrate, 15000)
    assert.equal(value.dataTransport, 'webrtc')
    assert.equal(value.adaptiveBitrate, false)

    const failure = await page.evaluate(async () => {
        const {getScopedStreamSettings, trySaveScopedStreamSettings, applyAdaptiveBitrateRecommendation} = await import('/settings_profiles.js')
        const {toggleStoredTheme} = await import('/theme.js')
        const {loadDesktopInputPrefs, saveDesktopInputPrefs} = await import('/desktop/input_modes.js')
        const {getCurrentLanguage, adoptRoleDefaultLanguage} = await import('/i18n.js')
        const {rememberNavigation, restoreNavigation, isAppState} = await import('/navigation.js')
        localStorage.setItem('mlSettings', '{broken')
        const broken = [adoptRoleDefaultLanguage(), toggleStoredTheme(), toggleStoredTheme(), localStorage.getItem('mlSettings')]
        localStorage.setItem('mlSettingsProfiles', '{broken')
        applyAdaptiveBitrateRecommendation(getScopedStreamSettings({}), 1, 'lan')
        broken.push(localStorage.getItem('mlSettingsProfiles'))
        for (const key of ['localStorage', 'sessionStorage']) {
            Object.defineProperty(window, key, {get() {throw new DOMException('denied', 'SecurityError')}})
        }
        const settings = getScopedStreamSettings({fps: 120, bitrate: 10000}, {hostId: 1})
        const prefs = loadDesktopInputPrefs()
        rememberNavigation('mlState', {display: 'hosts'}, false)
        return {broken, fps: settings.fps, recommended: applyAdaptiveBitrateRecommendation(settings, 1, 'lan').bitrate,
            saved: trySaveScopedStreamSettings(settings), profileSaved: trySaveScopedStreamSettings(settings, {hostId: 1}),
            mode: prefs.inputMode, inputSaved: saveDesktopInputPrefs(prefs), language: getCurrentLanguage(),
            languageSaved: adoptRoleDefaultLanguage(), themes: [toggleStoredTheme(), toggleStoredTheme()],
            last: restoreNavigation('mlState', isAppState), history: history.state}
    })
    assert.deepEqual(failure, {broken: [false, 'light', 'dark', '{broken', '{broken'], fps: 120, recommended: 10000,
        saved: false, profileSaved: false, mode: 'game', inputSaved: false, language: 'ko-KR',
        languageSaved: false, themes: ['light', 'dark'], last: null, history: {display:'hosts'}})
    console.log('Settings inheritance, invalid values, blocked storage and temporary preferences passed')
}).catch(error => {console.error(error); process.exitCode = 1})
