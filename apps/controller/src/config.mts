import fs from 'node:fs'

import {ENTITY_ID} from './actions/catalog.mjs'
import type {ControllerConfig} from './types.mjs'

export const DEFAULT_CONFIG_PATH = '/etc/smartamp/controller.json'

// Hand-written on the Pi and loaded by the systemd unit; provisioning never carries a secret.
export const SECRETS_PATH = '/etc/smartamp/secrets.env'

const HOME_ASSISTANT_TOKEN = 'HOME_ASSISTANT_TOKEN'
const REMOTE_TILES_TOKEN = 'REMOTE_TILES_TOKEN'

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function applySecrets(value: Record<string, unknown>, env: Record<string, string | undefined>): void {
    // Always overwrite, so a token pasted into controller.json cannot become a stale second source.
    if (isRecord(value.home_assistant)) value.home_assistant.token = env[HOME_ASSISTANT_TOKEN] ?? ''
    if (isRecord(value.remote)) value.remote.token = env[REMOTE_TILES_TOKEN] ?? ''
}

// A field's rule: an entity id, a label, a colour, a nested device, or a list of entries.
type Rule = 'entity' | 'text' | 'color' | {readonly shape: Shape} | {readonly list: Shape}

interface Shape {
    readonly [field: string]: Rule
}

const SCENE: Shape = {label: 'text', entity: 'entity', color: 'color'}
const PLAYLIST: Shape = {label: 'text', media_content_id: 'text', media_content_type: 'text'}
const DESK_PRESET: Shape = {label: 'text', button: 'entity', height: 'entity'}
const HOUSE: Shape = {speakers: 'entity', weather: 'entity', playlists: {list: PLAYLIST}}
const ROOM: Shape = {
    lights: 'entity',
    scenes: {list: SCENE},
    radiator: 'entity',
    fan: 'entity',
    blinds: 'entity',
    desk: {shape: {height: 'entity', status: 'entity', stop: 'entity', presets: {list: DESK_PRESET}}},
    pc: {shape: {tracker: 'entity', wake: 'entity'}},
    satellite: 'entity',
    presence: 'entity',
    illuminance: 'entity',
}

// At the top of a block every field is optional, since a missing one is a
// feature the unit lacks; inside a list entry or a device everything is
// required but a colour.
function checkShape(value: unknown, shape: Shape, path: string, top: boolean): void {
    if (!isRecord(value)) throw new Error(`${path} must be an object`)
    for (const key of Object.keys(value)) {
        if (!(key in shape)) throw new Error(`${path}.${key} is not something the controller knows`)
    }
    for (const [key, rule] of Object.entries(shape)) {
        const field = value[key]
        if (field === undefined) {
            if (top || key === 'color') continue
            throw new Error(`${path}.${key} is required`)
        }
        checkRule(field, rule, `${path}.${key}`)
    }
}

function checkRule(value: unknown, rule: Rule, path: string): void {
    if (rule === 'entity') {
        if (typeof value !== 'string' || !ENTITY_ID.test(value)) throw new Error(`${path} must be a Home Assistant entity id such as "light.office"`)
    } else if (rule === 'text') {
        if (typeof value !== 'string' || value.length === 0) throw new Error(`${path} must be a non-empty string`)
    } else if (rule === 'color') {
        if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${path} must be a colour such as "#f9a825"`)
    } else if ('list' in rule) {
        if (!Array.isArray(value)) throw new Error(`${path} must be a list`)
        value.forEach((item, index) => checkShape(item, rule.list, `${path}[${index}]`, false))
    } else {
        checkShape(value, rule.shape, path, false)
    }
}

function validateControllerConfig(value: unknown, configPath: string): asserts value is ControllerConfig {
    if (!isRecord(value)) throw new Error(`Controller configuration at ${configPath} must be a JSON object`)

    if (value.voice_enabled) {
        if (typeof value.lva_uri !== 'string' || !/^wss?:\/\//i.test(value.lva_uri)) {
            throw new Error(`Controller configuration at ${configPath} must define a WebSocket lva_uri`)
        }
    }
    if (typeof value.audio_socket !== 'string' || value.audio_socket.length === 0) {
        throw new Error(`Controller configuration at ${configPath} must define audio_socket`)
    }

    if (isRecord(value.home_assistant) && value.home_assistant.enabled) {
        const {url, token} = value.home_assistant
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
            throw new Error(`Controller configuration at ${configPath} must define an http(s) home_assistant.url`)
        }
        if (typeof token !== 'string' || token.length === 0) {
            throw new Error(
                `Home Assistant is enabled in ${configPath}, so ${SECRETS_PATH} must set a non-empty ${HOME_ASSISTANT_TOKEN}`,
            )
        }
    }

    if (isRecord(value.home_assistant)) {
        const {house, room} = value.home_assistant
        try {
            if (house !== undefined) checkShape(house, HOUSE, 'home_assistant.house', true)
            if (room !== undefined) checkShape(room, ROOM, 'home_assistant.room', true)
        } catch (error) {
            throw new Error(`Controller configuration at ${configPath}: ${error instanceof Error ? error.message : String(error)}`)
        }
    }

    if (isRecord(value.sleep)) {
        if (typeof value.sleep.usb_power_off !== 'boolean') {
            throw new Error(`Controller configuration at ${configPath} must give sleep.usb_power_off as a boolean`)
        }
        const ports = value.sleep.usb_ports
        if (!Array.isArray(ports) || !ports.every((port): port is string => typeof port === 'string' && port.length > 0)) {
            throw new Error(`Controller configuration at ${configPath} must give sleep.usb_ports as an array of paths`)
        }
        if (value.sleep.usb_power_off && ports.length === 0) {
            throw new Error(
                `sleep.usb_power_off is on in ${configPath}, so sleep.usb_ports must name at least one port`,
            )
        }
    }

    // An unauthenticated inbound listener must be impossible to configure by accident.
    if (isRecord(value.remote) && value.remote.enabled) {
        const {port, token} = value.remote
        if (!(isRecord(value.streamdeck) && value.streamdeck.enabled)) {
            throw new Error(
                `remote.enabled is on in ${configPath}, but remote tiles are keys on the deck and streamdeck.enabled is off`,
            )
        }
        if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
            throw new Error(`Controller configuration at ${configPath} must define a TCP remote.port`)
        }
        if (typeof token !== 'string' || token.length === 0) {
            throw new Error(
                `The remote-tile server is enabled in ${configPath}, so ${SECRETS_PATH} must set a non-empty ${REMOTE_TILES_TOKEN}`,
            )
        }
    }
}

export function loadConfig(
    path: string = process.env.SMARTAMP_CONFIG || DEFAULT_CONFIG_PATH,
    env: Record<string, string | undefined> = process.env,
): ControllerConfig {
    const config: unknown = JSON.parse(fs.readFileSync(path, 'utf8'))
    if (isRecord(config)) applySecrets(config, env)
    validateControllerConfig(config, path)
    return config
}
