// Use the real viewer with a fake control socket. Never open a remote session.
const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const traces = await page.evaluate(async () => {
        document.body.insertAdjacentHTML('beforeend', '<div id="input" tabindex="0"></div>' +
            '<div id="sidebar-root"><button id="sidebar-button"></button><div id="sidebar-parent"></div></div>')
        const {ViewerApp} = await import('/viewer.js')
        const settings = (await import('/default_settings.js')).default
        const results = []
        for (const action of ['exit', 'pagehide', 'recovering-exit', 'startup-pagehide', 'startup-exit']) {
            const trace = []
            window.WebSocket = class extends EventTarget {
                static OPEN = 1
                static CONNECTING = 0
                readyState = 1
                send() {}
                close(...args) { trace.push(args); this.readyState = 2 }
            }
            window.close = () => {}
            const viewer = new ViewerApp({host_url: location.origin}, 1, 42, {
                default_settings: settings, permissions: {allow_transport_webrtc: true, allow_codec_h264: true},
            })
            const stream = viewer.getStream()
            stream.hasDispatchedVideoReady = !action.startsWith('startup-')
            stream.sendGeneralMessage = message => { trace.push(message); return true }
            if (action.endsWith('exit')) {
                stream.restartingControlSocket = action === 'recovering-exit'
                document.getElementById('sidebar-button').click()
                document.querySelector('[data-action="exit"]').click()
            }
            window.dispatchEvent(new Event('pagehide'))
            results.push(trace)
        }
        return results
    })
    assert.deepEqual(traces, [[[1000, 'user-exit']], ['Stop'], [[1000, 'user-exit']], [[], 'Stop'], [[1000, 'user-exit']]])
    console.log('Only explicit exit sends user-exit, including during recovery')
}).catch(error => { console.error(error); process.exitCode = 1 })
