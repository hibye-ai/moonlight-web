// Exercise the compiled UI and outgoing requests without connecting to a real host.
const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const modes = await page.evaluate(async () => {
        const {automaticVideoSize, resolveDisplaySettings} = await import('/client_display.js')
        const {getStreamerSize} = await import('/stream/index.js')
        const prop = (obj, name, value) => Object.defineProperty(obj, name, {configurable: true, value})
        function sample(width, height, ratio, ua = 'Desktop', mobile = false, platform = 'Win32', touch = 0) {
            prop(window, 'screen', {width, height})
            prop(window, 'devicePixelRatio', ratio)
            prop(navigator, 'userAgent', ua)
            prop(navigator, 'userAgentData', {mobile})
            prop(navigator, 'platform', platform)
            prop(navigator, 'maxTouchPoints', touch)
            return automaticVideoSize()
        }
        const desktops = [sample(1920, 1080, 1), sample(1536, 864, 1.25), sample(3440, 1080, 1),
            sample(2560, 1440, 1), sample(3840, 2160, 1), sample(2048, 1152, 1.25),
            sample(1706, 960, 1.5), sample(1440, 2560, 1), sample(1920, 1080, 2)]
        const handhelds = [sample(1440, 3120, 1, 'Android'), sample(1366, 1024, 2, 'Tablet'),
            sample(1366, 1024, 2, 'Macintosh', false, 'MacIntel', 5), sample(1280, 720, 3, 'Phone', true)]
        const missing = [sample(0, 1440, 1), sample(3840, 2160, NaN)]
        Object.defineProperty(window, 'screen', {configurable: true, get() { throw new Error('denied') }})
        missing.push(automaticVideoSize())
        const settings = Object.freeze({videoSize: 'auto', bitrate: 8000})
        const capped = resolveDisplaySettings(settings)
        const manual = ['720p', '1080p', '1440p', '4k', 'custom', 'native'].map(videoSize =>
            getStreamerSize({videoSize, videoSizeCustom: {width: 1600, height: 900}}, [932, 556]))
        return {desktops, handhelds, missing, capped, manual}
    })
    assert.deepEqual(modes.desktops, [...Array(3).fill('1080p'), ...Array(6).fill('1440p')])
    assert.deepEqual(modes.handhelds, Array(4).fill('1080p'))
    assert.deepEqual(modes.missing, Array(3).fill('1080p'))
    assert.deepEqual(modes.capped, {videoSize: '1080p', bitrate: 8000})
    assert.deepEqual(modes.manual, [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160], [1600, 900], [932, 556]])

    await page.reload()
    const menu = await page.evaluate(async () => {
        Object.defineProperty(window, 'screen', {value: {width: 2560, height: 1440}})
        const {StreamSettingsComponent} = await import('/component/settings_menu.js')
        const {getScopedStreamSettings, setScopedStreamSettings} = await import('/settings_profiles.js')
        const settings = new StreamSettingsComponent({allow_codec_h264: true, allow_transport_webrtc: true}, {})
        settings.mount(document.getElementById('root'))
        const size = document.getElementById('videoSize')
        const width = document.getElementById('videoSizeWidth')
        const height = document.getElementById('videoSizeHeight')
        const change = (field, value) => { field.value = value; field.dispatchEvent(new Event('change')) }
        const preview = () => [width.value, height.value, width.disabled, height.disabled]
        const initial = [size.value, size.selectedOptions[0].textContent, ...preview(), settings.getStreamSettings().bitrate]
        change(size, 'custom')
        change(width, '1600')
        change(height, '900')
        change(size, 'auto')
        const scope = {hostId: 1, appId: 42}
        setScopedStreamSettings(settings.getStreamSettings(), scope)
        const saved = getScopedStreamSettings({videoSize: '720p'}, scope)
        const auto = preview()
        change(size, 'custom')
        return {initial, auto, restored: preview(), mode: saved.videoSize, dimensions: saved.videoSizeCustom}
    })
    assert.deepEqual(menu.initial, ['auto', '자동 (FHD / QHD)', '2560', '1440', true, true, 20000])
    assert.deepEqual(menu.auto, ['2560', '1440', true, true])
    assert.deepEqual(menu.restored, ['1600', '900', false, false])
    assert.equal(menu.mode, 'auto')
    assert.deepEqual(menu.dimensions, {width: 1600, height: 900})

    async function start(options) {
        await page.reload()
        return page.evaluate(async ({width, height, ratio = 1, role, browser, host, app, limit, scale, direct}) => {
            localStorage.clear()
            if (browser) localStorage.setItem('mlSettings', JSON.stringify(browser))
            localStorage.setItem('mlSettingsProfiles', JSON.stringify({
                hosts: {'1': host}, apps: {'1:42': app}, networkProfiles: {'1': 'lan'},
                adaptiveHosts: scale ? {'1@lan': {scale, updatedAt: Date.now(), goodSamples: 0}} : {},
            }))
            Object.defineProperty(window, 'screen', {configurable: true, value: {width, height}})
            Object.defineProperty(window, 'devicePixelRatio', {value: ratio})
            document.body.insertAdjacentHTML('beforeend', '<div id="input" tabindex="0"></div>' +
                '<div id="sidebar-root"><button id="sidebar-button"></button><div id="sidebar-parent"></div></div>')
            const {ViewerApp} = await import('/viewer.js')
            const requests = []
            window.WebSocket = class extends EventTarget {
                static OPEN = 1
                static CONNECTING = 0
                static CLOSED = 3
                readyState = 1
                send(payload) {
                    const msg = JSON.parse(payload).StartStream
                    if (msg) requests.push([msg.settings.width, msg.settings.height, msg.settings.bitrate_kbps, msg.settings.fps])
                }
                close() { this.readyState = 3 }
            }
            const api = {host_url: location.origin}
            const permissions = {allow_transport_webrtc: true, allow_codec_h264: true, maximum_bitrate_kbps: limit}
            let stream
            if (direct) {
                const {Stream} = await import('/stream/index.js')
                const defaults = (await import('/default_settings.js')).default
                stream = new Stream(api, 1, 42, defaults, [960, 720], permissions, {bitrateCeilingKbps: defaults.bitrate})
            } else {
                const viewer = new ViewerApp(api, 1, 42, {default_settings: role ?? {}, permissions})
                viewer.mount(document.getElementById('root'))
                stream = viewer.getStream()
            }
            await stream.startStream({H264: true})
            // A retry in this viewer keeps its original size and respects the session ceiling.
            Object.defineProperty(window, 'screen', {value: width >= 2000 ? {width: 1280, height: 720} : {width: 3840, height: 2160}})
            window.dispatchEvent(new Event('resize'))
            stream.stageBitrate(100000)
            await stream.startStream({H264: true})
            return requests
        }, options)
    }
    const fhd = {width: 1920, height: 1080}
    const qhd = {width: 2048, height: 1152, ratio: 1.25}
    assert.deepEqual(await start(fhd), Array(2).fill([1920, 1080, 10000, 60]))
    assert.deepEqual(await start({...fhd, direct: true}), Array(2).fill([1920, 1080, 10000, 60]))
    assert.deepEqual(await start({...qhd, browser: {videoSize: '1080p', bitrate: 15000}}),
        Array(2).fill([1920, 1080, 15000, 60]))
    assert.deepEqual(await start(qhd), Array(2).fill([2560, 1440, 20000, 60]))
    assert.deepEqual(await start({...fhd, scale: 0.5}), [[1920, 1080, 5000, 60], [1920, 1080, 10000, 60]])
    assert.deepEqual(await start({...qhd, limit: 12000, scale: 0.5}), [[2560, 1440, 6000, 60], [2560, 1440, 12000, 60]])
    assert.deepEqual(await start({...qhd, browser: {videoSize: 'custom', videoSizeCustom: fhd, bitrate: 10000}}),
        Array(2).fill([1920, 1080, 10000, 60]))
    const overrides = {...qhd, role: {videoSize: '1080p'}, browser: {videoSize: 'auto', bitrate: 9000}, host: {videoSize: '720p'}}
    assert.deepEqual(await start(overrides), Array(2).fill([1280, 720, 9000, 60]))
    assert.deepEqual(await start({...overrides, app: {videoSize: 'auto', fps: 90}}), Array(2).fill([2560, 1440, 9000, 90]))
    console.log('Automatic resolution, scaling, manual profiles, bitrate limits and stream retries passed')
}).catch(error => {console.error(error); process.exitCode = 1})
