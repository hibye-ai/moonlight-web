
// Drive the compiled viewer through its control socket without contacting a host.
const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const result = await page.evaluate(async () => {
        document.body.insertAdjacentHTML('beforeend', '<div id="input" tabindex="0"></div>' +
            '<div id="sidebar-root"><button id="sidebar-button"></button><div id="sidebar-parent"></div></div>')
        const {ViewerApp} = await import('/viewer.js')
        const settings = (await import('/default_settings.js')).default
        const sockets = []
        window.WebSocket = class extends EventTarget {
            static OPEN = 1
            static CONNECTING = 0
            static CLOSED = 3
            readyState = 1
            constructor() { super(); sockets.push(this) }
            send() {}
            message(state) {
                this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify({StreamIdle: state})}))
            }
            close(code = 1000) {
                this.readyState = 3
                this.dispatchEvent(new CloseEvent('close', {code}))
            }
        }
        const viewer = new ViewerApp({host_url: location.origin}, 1, 42, {
            default_settings: settings, permissions: {allow_transport_webrtc: true, allow_codec_h264: true},
        })
        viewer.mount(document.getElementById('root'))
        const stream = viewer.getStream()
        const desktop = viewer.getDesktopSession()
        const banner = desktop.getBannerElement()
        const button = banner.querySelector('[data-desktop="reconnect"]')
        const connected = () => {
            stream.hasDispatchedVideoReady = true
            stream.emitLifecycle({phase: 'connected'})
        }
        const released = []
        const media = name => ({unmount() { released.push(name + '-unmount') }, cleanup() { released.push(name) }})
        connected()
        const first = sockets[0]
        first.message('warning')
        const warning = [!banner.hidden, getComputedStyle(banner).pointerEvents,
            button.getClientRects().length, banner.innerText]
        first.message('resumed')
        const resumed = banner.hidden
        first.message('warning')
        stream.transport = {close: async () => { released.push('transport') }}
        stream.videoRenderer = media('video')
        stream.audioPlayer = media('audio')
        Object.defineProperty(document, 'pointerLockElement', {configurable: true, value: document.getElementById('input')})
        document.exitPointerLock = () => { released.push('pointer'); delete document.pointerLockElement }
        Object.defineProperty(navigator, 'keyboard', {configurable: true, value: {unlock: () => released.push('keyboard')}})
        first.message('disconnected')
        const closed = first.readyState === WebSocket.CLOSED
        first.message('resumed')
        window.dispatchEvent(new Event('offline'))
        window.dispatchEvent(new Event('online'))
        document.dispatchEvent(new Event('visibilitychange'))
        const blocked = [await stream.reconnect('online'), await stream.reconnectWithBitrate(5000)]
        const expired = [desktop.connection.getView().reason, !banner.hidden, button.getClientRects().length,
            stream.controlReconnectTimer === null, sockets.length, banner.innerText]
        button.click()
        await stream.manualReconnectInFlight
        connected()
        first.message('disconnected')
        const manual = [sockets.length, banner.hidden, stream.autoReconnectEnabled]
        // A close frame on its own still blocks recovery, an ordinary network error does not.
        sockets[1].close(4001)
        const fallback = [desktop.connection.getView().reason, stream.controlReconnectTimer === null]
        button.click()
        await stream.manualReconnectInFlight
        connected()
        sockets[2].close(1006)
        const network = stream.controlReconnectTimer !== null
        viewer.dispose()
        return {warning, resumed, expired, closed, released, blocked, manual, fallback, network}
    })
    assert.deepEqual(result.warning.slice(0, 3), [true, 'none', 0])
    assert.match(result.warning[3], /마우스|mouse/)
    assert.equal(result.resumed, true)
    assert.equal(result.closed, true)
    assert.deepEqual(result.expired.slice(0, 5), ['idle', true, 1, true, 1])
    assert.match(result.expired[5], /입력이 없어|without input/)
    assert.deepEqual(result.released.sort(), ['audio', 'audio-unmount', 'keyboard', 'keyboard', 'pointer', 'transport', 'video', 'video-unmount'])
    assert.deepEqual(result.blocked, [false, false])
    assert.deepEqual(result.manual, [2, true, true])
    assert.deepEqual(result.fallback, ['idle', true])
    assert.equal(result.network, true)
    console.log('Idle warning, resume, media cleanup, manual reconnect, close code and ordinary recovery passed')
}).catch(error => { console.error(error); process.exitCode = 1 })
