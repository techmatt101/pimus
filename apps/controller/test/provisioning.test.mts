import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {ProvisioningWatch} from '../src/provisioning.mjs'

const MINUTE = 60_000

function flagIn(): string {
    return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'smartamp-provisioning-')), 'flag')
}

function touch(flag: string, word: string, at: number): void {
    fs.writeFileSync(flag, `${word}\n`)
    fs.utimesSync(flag, at / 1000, at / 1000)
}

test('a provision that stops moving reads as stalled, and as updating again once it moves', () => {
    const flag = flagIn()
    const started = Date.UTC(2026, 10, 28, 9, 0, 0)
    let elapsed = 0
    const watch = new ProvisioningWatch({
        path: flag,
        wallClock: () => started + elapsed,
        monotonicClock: () => elapsed,
    })

    assert.equal(watch.status(), null)

    touch(flag, 'updating', started)
    assert.equal(watch.status(), 'updating')
    elapsed = 14 * MINUTE
    assert.equal(watch.status(), 'updating')
    elapsed = 15 * MINUTE
    assert.equal(watch.status(), 'stalled')

    touch(flag, 'updating', started + elapsed)
    assert.equal(watch.status(), 'updating')
    elapsed += 15 * MINUTE
    assert.equal(watch.status(), 'stalled')

    touch(flag, 'failed', started + elapsed)
    assert.equal(watch.status(), 'failed')

    fs.rmSync(flag)
    assert.equal(watch.status(), null)
})

test('a controller that starts late counts the time the flag has already sat, and a stepped clock does not', () => {
    const flag = flagIn()
    const written = Date.UTC(2026, 10, 28, 9, 0, 0)
    touch(flag, 'updating', written)

    let wall = written + 20 * MINUTE
    let elapsed = 0
    const late = new ProvisioningWatch({path: flag, wallClock: () => wall, monotonicClock: () => elapsed})
    assert.equal(late.status(), 'stalled')

    wall = written + MINUTE
    const stepped = new ProvisioningWatch({path: flag, wallClock: () => wall, monotonicClock: () => elapsed})
    assert.equal(stepped.status(), 'updating')
    // NTP sets a clock that woke in the past: a year passes on the wall, two minutes on the amp.
    wall += 365 * 24 * 60 * MINUTE
    elapsed = 2 * MINUTE
    assert.equal(stepped.status(), 'updating')
    elapsed = 14 * MINUTE
    assert.equal(stepped.status(), 'stalled')
})
