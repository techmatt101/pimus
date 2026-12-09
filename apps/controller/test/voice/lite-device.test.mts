import assert from 'node:assert/strict'
import test from 'node:test'

import {LiteDevice} from '../../src/voice/lite-device.mjs'
import type {Logger} from '../../src/log.mjs'
import type {UsbControlDevice} from '../../src/types.mjs'
import {LED_COUNT, LedEffect} from '../../src/types.mjs'

const ignore = (): void => {
}
const quiet: Logger = {debug: ignore, info: ignore, warn: ignore, error: ignore}

const READ = 0xC0
const VERSION = [48, 0x80]
const LED_BRIGHTNESS = [20, 13]
const LED_COLOR = [20, 16]
const LED_EFFECT = [20, 12]

/** A board that keeps what it is sent, and stalls every request while `stock`. */
function board({stock = false} = {}) {
    const kept = new Map<string, Buffer>()
    const transfers: number[][] = []
    const usbDevice: UsbControlDevice = {
        timeout: 0,
        open() {
        },
        close() {
        },
        controlTransfer(requestType, _request, command, resource, data, callback) {
            transfers.push([requestType, resource, command])
            if (board.stock) return callback(new Error('LIBUSB_TRANSFER_STALL'))
            if (requestType !== READ) {
                kept.set(`${resource}:${command}`, data as Buffer)
                return callback(null)
            }
            const value = resource === 48 ? Buffer.from([3, 4, 0]) : kept.get(`${resource}:${command & 0x7F}`)
            callback(null, Buffer.concat([Buffer.from([0]), value ?? Buffer.alloc(data as number - 1)]))
        },
    }
    const board = {stock, kept, transfers, usbDevice}
    return board
}

test('The ReSpeaker Lite shows one colour of a ring face once its firmware answers', async () => {
    const lite = board()
    const device = new LiteDevice({vendorId: 0x2886, productId: 0x0019, findDevice: () => lite.usbDevice, logger: quiet})

    await device.apply({effect: LedEffect.Ring, brightness: 128, ring: [0x102030, ...Array(LED_COUNT - 1).fill(0xFFFFFF)]})

    // The firmware is asked for its version first, and the first frame on a handle is read back.
    assert.deepEqual(lite.transfers.slice(0, 4), [
        [READ, ...VERSION],
        [0x40, ...LED_BRIGHTNESS],
        [0x40, ...LED_COLOR],
        [0x40, ...LED_EFFECT],
    ])
    assert.deepEqual([...lite.kept.get('20:13') ?? []], [128])
    assert.deepEqual([...lite.kept.get('20:16') ?? []], [0x30, 0x20, 0x10, 0])
    assert.deepEqual([...lite.kept.get('20:12') ?? []], [LedEffect.Solid])

    lite.transfers.length = 0
    await device.apply({effect: LedEffect.Off, brightness: 128})
    assert.deepEqual(lite.transfers, [[0x40, ...LED_EFFECT]])
    assert.deepEqual([...lite.kept.get('20:12') ?? []], [LedEffect.Off])
})

test('A ReSpeaker Lite on stock firmware is asked again only now and then, and lights once it answers', async () => {
    const lite = board({stock: true})
    let now = 0
    const device = new LiteDevice({
        vendorId: 0x2886, productId: 0x0019, findDevice: () => lite.usbDevice, now: () => now, logger: quiet,
    })
    const frame = {effect: LedEffect.Ring, brightness: 64, ring: Array<number>(LED_COUNT).fill(0xFF0000)}

    await assert.rejects(device.apply(frame), /refuses host control/)
    await assert.rejects(device.apply(frame), /refuses host control/)
    assert.equal(lite.transfers.length, 1)

    // A development build answers after its first 20 s.
    now = 20_000
    lite.stock = false
    await device.apply(frame)
    assert.deepEqual([...lite.kept.get('20:16') ?? []], [0, 0, 0xFF, 0])
})
