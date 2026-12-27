const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const result = await page.evaluate(async () => {
        const {StreamInput} = await import('/stream/input.js')
        const {TransportChannelId: ids} = await import('/api_bindings.js')
        const makeTransport = () => {
            const channels = new Map()
            return {getChannel(id) {
                if (!channels.has(id)) {
                    const listeners = new Set(), sent = []
                    channels.set(id, {type:'data', listeners, sent,
                        addReceiveListener(fn) { listeners.add(fn) }, removeReceiveListener(fn) { listeners.delete(fn) },
                        receive(bytes) { for (const fn of listeners) fn(Uint8Array.from(bytes).buffer) },
                        send(data) { sent.push(Array.from(new Uint8Array(data))) }
                    })
                }
                return channels.get(id)
            }}
        }
        const pad = {index:1, mapping:'standard', axes:[0,0,0,0], buttons:Array.from({length:17}, () => ({value:0, pressed:false}))}
        const input = new StreamInput(), first = makeTransport(), second = makeTransport()
        const channel = (transport, id) => transport.getChannel(ids[id])
        const listeners = transport => ['TOUCH','CONTROLLERS'].map(id => channel(transport, id).listeners.size)
        let now = 0
        Object.defineProperty(performance, 'now', {value: () => now})
        Object.defineProperty(navigator, 'getGamepads', {configurable:true, value: () => [null, pad]})
        let haptics = 0
        pad.vibrationActuator = {effects:['dual-rumble','trigger-rumble'], playEffect(effect) {
            haptics++
            if (effect === 'trigger-rumble') throw new Error('Unsupported')
            return Promise.reject(new Error('Unavailable'))
        }}
        input.onGamepadConnect(pad)
        input.onGamepadConnect(pad)
        input.setTransport(first)
        input.onStreamStart({}, [1920,1080])
        const registrations = transport => channel(transport, 'CONTROLLERS').sent.length
        const states = channel(first, 'CONTROLLER0').sent
        for (let i=0; i<120; i++) { now += 1000/60; input.onGamepadUpdate() }
        const idle = states.length
        pad.buttons[0].pressed = true
        input.onGamepadUpdate()
        const pressed = states.at(-1)
        pad.buttons[0].pressed = false
        input.onGamepadUpdate()
        const released = states.at(-1)
        const edge = states.length - idle
        const rect = new DOMRect(0,0,800,600)
        const tap = {changedTouches:[{identifier:2,clientX:200,clientY:200}]}
        input.setConfig({...input.getConfig(), touchMode:'mouseRelative'})
        input.onTouchStart(tap, rect)
        input.onTouchEnd(tap, rect)
        input.setTransport(second)
        input.onStreamStart({}, [1920,1080])
        const summary = {idle, edge, distinct: pressed.join() !== released.join(), old:listeners(first),
            next:listeners(second), registered:[registrations(first), registrations(second)], idleTimer:input.gamepadRumbleInterval != null}
        console.log(JSON.stringify(summary))
        if (!input.detachTransport) return summary
        channel(first,'TOUCH').receive([1])
        summary.staleTouch = input.touchSupported
        channel(second,'TOUCH').receive([])
        channel(second,'CONTROLLERS').receive([0,0])
        channel(second,'CONTROLLERS').receive([0,0,255,255,0,0])
        summary.rumbling = input.gamepadRumbleInterval != null
        channel(second,'CONTROLLERS').receive([0,0,0,0,0,0])
        summary.rumbleStopped = input.gamepadRumbleInterval == null
        summary.haptics = haptics
        const mouse = channel(second,'MOUSE_RELIABLE').sent
        await new Promise(resolve => setTimeout(resolve, 240))
        summary.staleClicks = mouse.length
        input.onTouchStart(tap, rect)
        input.onTouchEnd(tap, rect)
        await new Promise(resolve => setTimeout(resolve, 240))
        summary.taps = mouse.length
        input.detachTransport()
        input.detachTransport()
        summary.afterDetach = listeners(second)
        input.setTransport(first)
        input.onStreamStart({}, [1920,1080])
        summary.reconnected = registrations(first)
        input.detachTransport(true)
        summary.disposed = !input.hasGamepads() && input.gamepadRumbleInterval == null
        Object.defineProperty(navigator, 'getGamepads', {value: () => { throw new DOMException('Blocked', 'SecurityError') }})
        const restricted = new StreamInput()
        restricted.onGamepadConnect(pad)
        restricted.setTransport(makeTransport())
        restricted.onStreamStart({}, [1920,1080])
        restricted.onGamepadUpdate()
        restricted.detachTransport(true)
        return summary
    })
    console.log('Gamepad at 60 Hz and transport transitions',result)
    assert.deepEqual(result.old, [0,0])
    assert.deepEqual(result.next, [1,1])
    assert.deepEqual(result.afterDetach, [0,0])
    assert.deepEqual(result.registered, [1,1])
    assert.equal(result.reconnected, 2)
    assert.ok(result.idle > 5 && result.idle < 40)
    assert.equal(result.edge, 2)
    assert.equal(result.haptics, 4)
    assert.equal(result.staleClicks, 0)
    assert.equal(result.taps, 2)
    assert.equal(result.staleTouch, null)
    assert.equal(result.idleTimer, false)
    assert.ok(result.disposed && result.distinct && result.rumbling && result.rumbleStopped)
}).catch(error => { console.error(error); process.exitCode = 1 })
