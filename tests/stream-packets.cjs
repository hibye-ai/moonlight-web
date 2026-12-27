const assert = require('node:assert/strict')
const isolatedPage = require('./isolated-page.cjs')

isolatedPage(async page => {
    const frames = await page.evaluate(async () => {
        const {ByteBuffer} = await import('/stream/buffer.js')
        const {DepacketizeVideoPipe} = await import('/stream/video/depackitize_pipe.js')
        const output = []
        for (const little of [false, true]) {
            const bytes = new Uint8Array(20).fill(0xff)
            const data = new ByteBuffer(bytes.subarray(2,18), little)
            data.reset()
            data.putU8(0)
            data.putU8Array(Uint8Array.of(7),0)
            data.putU16Array(Uint16Array.of(0x1234))
            data.putU32Array(Uint32Array.of(0x12345678))
            data.putI32(-256)
            data.putF32(1)
            data.flip()
            const snapshot = Array.from(data.getRemainingBuffer())
            const values = [data.getU8(),data.getU16(),data.getU32()]
            const dest = new Uint8Array(10).fill(77)
            const invalid = [() => data.get(dest,0,9), () => data.get(dest,0,-1),
                () => data.getUtf8Raw(9), () => data.putU16(2,-1)].map(call => {
                try { call(); return false } catch (e) { return e instanceof RangeError }
            })
            output.push({sentinel: [bytes[0],bytes[1],bytes[17],bytes[18],bytes[19]],snapshot,values,
                invalid, untouched:dest.every(n=>n===77), position:data.getPosition()})
        }
        const decoded = []
        const video = new DepacketizeVideoPipe({implementationName:'test', submitDecodeUnit(unit) {
            decoded.push([unit.type,unit.timestampMicroseconds,unit.durationMicroseconds, ...new Uint8Array(unit.data)])
        }})
        for (const bytes of [[1,255,255,255,254,42], [], [1,2,3,4], [0,0,0,0,1,73]]) {
            video.submitPacket(Uint8Array.from(bytes).buffer)
        }
        return {output,decoded}
    })
    for (const frame of frames.output) {
        assert.deepEqual(frame.sentinel,[255,255,255,255,255])
        assert.deepEqual(frame.values,[7,0x1234,0x12345678])
        assert.ok(frame.untouched && frame.invalid.every(Boolean))
        assert.equal(frame.position,7)
    }
    assert.deepEqual(frames.output[0].snapshot,[7,18,52,18,52,86,120,255,255,255,0,63,128,0,0])
    assert.deepEqual(frames.output[1].snapshot,[7,52,18,120,86,52,18,0,255,255,255,0,0,128,63])
    assert.deepEqual(frames.decoded,[['key',4294967294,0,42],['delta',4294967297,3,73]])

    // Intercept the socket inside Playwright. Reuse one packet immediately after send.
    const received = []
    await page.routeWebSocket('wss://test.invalid/echo', ws => ws.onMessage(data => {
        received.push([...data])
        ws.send(data)
    }))
await page.reload()
    const {id,echoes} = await page.evaluate(async () => {
        const {WebSocketTransport} = await import('/stream/transport/web_socket.js')
        const {TransportChannelId} = await import('/api_bindings.js')
        const {ByteBuffer} = await import('/stream/buffer.js')
        const socket = new WebSocket('wss://test.invalid/echo')
        const transport = new WebSocketTransport(socket,new ByteBuffer(1024),null)
        await new Promise((resolve,reject) => {socket.onopen=resolve; socket.onerror=reject})
        const id = TransportChannelId.MOUSE_RELATIVE
        const channel = transport.getChannel(id)
        const packet = Uint8Array.of(0,1,2,3,4)
        const echoes = []
        await new Promise((resolve,reject) => {
            const timer = setTimeout(() => reject(Error('Missing WebSocket echoes')),2500)
            channel.addReceiveListener(data => {
                echoes.push([...new Uint8Array(data)])
                if (echoes.length === 2) { clearTimeout(timer); resolve() }
            })
            channel.sendBorrowed(packet.buffer)
            packet[4]=7
            channel.sendBorrowed(packet.buffer)
            packet.fill(99)
        })
        await transport.close()
        channel.sendBorrowed(packet.buffer)
        socket.close()
        return {id,echoes}
    })
    assert.deepEqual(echoes,[[0,1,2,3,4],[0,1,2,3,7]])
    assert.deepEqual(received,echoes.map(data=>[id,...data]))
    console.log('Packet bounds, byte order, video rollover and WebSocket snapshots passed')
}).catch(error => { console.error(error); process.exitCode = 1 })
