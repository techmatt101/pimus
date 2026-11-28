// The controller's provisioning mode, as an amp runs it while `make provision`
// holds /run/smartamp-provisioning. The real ProvisioningWatch, runProvisioning,
// provisioning layout, strip face, and ring faces run against a flag file of the
// playground's own; the page's update buttons write that file the way the
// playbook writes the real one. A session runs either this or the app, never
// both, exactly as index.mts chooses at startup.

import fs from 'node:fs'

import {busLogger, type PlaygroundBus} from './bus.mjs'
import type {FakeDeckHardware} from './fake-deck.mjs'
import type {FakeLedRing} from './fake-led.mjs'
import {type PlaygroundInput, PlaygroundServer} from './server.mjs'
import type {SessionMessage} from './supervisor.mjs'

import {ProvisioningWatch, runProvisioning} from '../../../apps/controller/src/provisioning.mjs'
import {ControlModel, createState} from '../../../apps/controller/src/state.mjs'
import {runDeckLoop} from '../../../apps/controller/src/streamdeck/deck.mjs'
import {createProvisioningLayout} from '../../../apps/controller/src/streamdeck/layout.mjs'
import {DeckRenderer} from '../../../apps/controller/src/streamdeck/renderer.mjs'
import type {ProvisioningStatus} from '../../../apps/controller/src/types.mjs'
import {LedRenderer} from '../../../apps/controller/src/voice/led-renderer.mjs'

export interface ProvisioningSessionOptions {
    bus: PlaygroundBus
    hardware: FakeDeckHardware
    ledRing: FakeLedRing
    port: number
    /** Where the flag lives: a file of this session's own, never the real /run path. */
    flag: string
    /** How long the flag may sit untouched before the run reads as stalled; fifteen minutes on an amp. */
    stallSeconds: number
    dryRun: boolean
    /** Null when the session was started without the supervisor and cannot restart itself. */
    restart: ((message: SessionMessage) => void) | null
}

export async function runProvisioningSession({
    bus,
    hardware,
    ledRing,
    port,
    flag,
    stallSeconds,
    dryRun,
    restart,
}: ProvisioningSessionOptions): Promise<never> {
    fs.writeFileSync(flag, 'updating\n')
    process.on('exit', () => fs.rmSync(flag, {force: true}))
    bus.log('system', 'note', `provision started: the controller is in its provisioning mode, and calls the run stalled after ${stallSeconds} s untouched here (fifteen minutes on an amp)`)

    let status: () => ProvisioningStatus = () => 'updating'
    let house = dryRun

    const leave = (message: SessionMessage): void => {
        if (!restart) {
            bus.log('system', 'note', 'leaving provisioning mode needs the supervisor: restart the playground with make dev or make playground')
            return
        }
        restart(message)
        // After this turn, so the page's request is answered before the process goes.
        setTimeout(() => process.exit(0), 50)
    }

    const handleInput = (input: PlaygroundInput): void => {
        if (input.kind === 'key') hardware.pressKey(Number(input.index))
        else if (input.kind === 'lcd') hardware.pressLcd(Number(input.x))
        else if (input.kind === 'dial') {
            if (input.direction === 'press') hardware.pressDial(Number(input.index))
            else hardware.rotateDial(Number(input.index), input.direction === 'left' ? -1 : 1)
        } else if (input.kind === 'deck') hardware.setPlugged(Boolean(input.plugged))
        else if (input.kind === 'dry-run') {
            house = Boolean(input.enabled)
            restart?.({dryRun: house})
        } else if (input.kind === 'boot') leave({restartWith: ['--boot']})
        else if (input.kind === 'provision') {
            if (input.step === 'start') {
                bus.log('system', 'note', 'provision started again')
                leave({restartWith: ['--provision']})
            } else if (input.step === 'progress') {
                const now = new Date()
                fs.utimesSync(flag, now, now)
                bus.log('system', 'note', 'the run moved on: the flag was touched')
            } else if (input.step === 'fail') {
                fs.writeFileSync(flag, 'failed\n')
                bus.log('system', 'note', 'a task failed: the flag says failed')
            } else {
                // As the playbook ends a run: the flag goes, then the controller restarts into the app.
                fs.rmSync(flag, {force: true})
                bus.log('system', 'note', 'provision finished: the flag is gone and the controller restarts into the app')
                leave({restartWith: []})
            }
        } else {
            bus.log('system', 'note', `${input.kind} does nothing while the controller is in provisioning mode`)
        }
    }

    const server = new PlaygroundServer({bus, onInput: handleInput, port})
    await server.start()

    let lastSnapshot = ''
    setInterval(() => {
        const snapshot = {
            deckAttached: hardware.attached,
            deckBrightness: hardware.brightness,
            panel: 'lit',
            page: 'PROVISIONING',
            dryRun: house,
            lvaConnected: false,
            audioConnected: false,
            assist: 'DISCONNECTED',
            micMuted: false,
            volMuted: false,
            musicVolume: undefined,
            voiceVolume: undefined,
            media: false,
            sources: {},
            ducked: false,
            homeAssistant: false,
            provisioning: status(),
        }
        const serialized = JSON.stringify(snapshot)
        if (serialized === lastSnapshot) return
        lastSnapshot = serialized
        bus.state(snapshot)
    }, 200).unref()

    const deckLogger = busLogger(bus, 'deck')
    return runProvisioning({
        watch: new ProvisioningWatch({path: flag, stallMilliseconds: stallSeconds * 1000}),
        ring: new LedRenderer({device: ledRing, brightness: 64, logger: busLogger(bus, 'led')}),
        createSurface: (current) => {
            status = current
            // createProvisioningSurface, with the fake deck in place of USB.
            const layout = createProvisioningLayout(current)
            const renderer = new DeckRenderer({layout, model: new ControlModel(createState()), logger: deckLogger})
            return {
                releasePanel: () => renderer.releasePanel(),
                run: () => runDeckLoop({
                    layout,
                    renderer,
                    listDevices: hardware.listDevices,
                    openDevice: hardware.openDevice,
                    retryMilliseconds: 500,
                    logger: deckLogger,
                }),
            }
        },
    })
}
