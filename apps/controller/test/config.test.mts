import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {loadConfig} from '../src/config.mjs'

const SECRETS = {HOME_ASSISTANT_TOKEN: 'token'}

function load(homeAssistant: Record<string, unknown>) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'smartamp-config-'))
    const file = path.join(directory, 'controller.json')
    fs.writeFileSync(file, JSON.stringify({
        voice_enabled: false,
        audio_socket: '/run/smartamp-audio.sock',
        home_assistant: {enabled: true, url: 'https://home.example', ...homeAssistant},
    }))
    try {
        return loadConfig(file, SECRETS)
    } finally {
        fs.rmSync(directory, {recursive: true, force: true})
    }
}

test('a room lists what it has, and the controller reads every field', () => {
    const room = {
        lights: 'light.office',
        scenes: [{label: 'DAY', entity: 'scene.office_bright', color: '#f9a825'}, {label: 'TRON', entity: 'scene.office_tron'}],
        radiator: 'climate.office_radiator',
        desk: {
            height: 'sensor.desk_height',
            status: 'sensor.desk_status',
            stop: 'button.desk_stop',
            presets: [{label: 'SIT', button: 'button.desk_m2', height: 'sensor.desk_m2_height'}],
        },
        pc: {tracker: 'device_tracker.pc', wake: 'button.wake_pc'},
        presence: 'binary_sensor.office_presence',
    }
    const house = {
        speakers: 'media_player.house_speakers',
        calendar: 'calendar.personal',
        cameras: [{label: 'DOOR', entity: 'camera.doorbell'}, {label: 'PRINTER', entity: 'camera.3d_printer_h2s_camera'}],
    }
    const config = load({house, room})
    assert.deepEqual(config.home_assistant?.room, room)
    assert.deepEqual(config.home_assistant?.house, house)
})

test('a room with nothing listed, or no room at all, is a valid unit', () => {
    assert.deepEqual(load({room: {}, house: {}}).home_assistant?.room, {})
    assert.equal(load({}).home_assistant?.room, undefined)
})

test('a mistyped room is refused with the field named', () => {
    assert.throws(() => load({room: {lights: 'Light.Office'}}), /home_assistant\.room\.lights must be a Home Assistant entity id/)
    assert.throws(() => load({room: {sceens: []}}), /home_assistant\.room\.sceens is not something the controller knows/)
    assert.throws(() => load({room: {pc: {tracker: 'device_tracker.pc'}}}), /home_assistant\.room\.pc\.wake is required/)
    assert.throws(() => load({room: {scenes: [{label: 'DAY', entity: 'scene.day', color: 'yellow'}]}}), /home_assistant\.room\.scenes\[0\]\.color must be a colour/)
    assert.throws(() => load({house: {playlists: []}}), /home_assistant\.house\.playlists is not something the controller knows/)
    assert.throws(() => load({house: {calendar: 'sensor.calendar'}}), /home_assistant\.house\.calendar must be a Home Assistant calendar entity id/)
})
