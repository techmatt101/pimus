import {hostname} from 'node:os'

import {PowerButton} from '../power-button.mjs'
import {RemoteTileServer} from '../remote/server.mjs'
import type {ProvisioningSurface} from '../provisioning.mjs'
import {ControlModel, createState} from '../state.mjs'
import type {
    AudioControls,
    HomeAssistantService,
    HouseConfig,
    LvaSender,
    NotificationFeed,
    ProvisioningStatus,
    RemoteConfig,
    RoomConfig,
    SleepDeployment,
} from '../types.mjs'
import {UsbPower} from '../usb-power.mjs'
import {AutoBrightness} from './auto-brightness.mjs'
import {runDeckLoop} from './deck.mjs'
import {BRIGHTNESS, createLayout, createProvisioningLayout, SLEEP} from './layout.mjs'
import {DeckRenderer} from './renderer.mjs'
import {SleepController} from './sleep.mjs'

export interface ControlSurfaceServices {
    model: ControlModel
    clock: () => number
    lva: LvaSender
    audio: AudioControls
    ha: HomeAssistantService
    notifications: NotificationFeed
    postNotification(data: Record<string, unknown>): void
    shutdown(): void
    reboot(): void
    reattachRespeaker(): void
    sleep?: SleepDeployment
    remote?: RemoteConfig
    house?: HouseConfig
    room?: RoomConfig
}

export interface ControlSurface {
    /** The deck retains its last image, so the panel must be handed back before exit. */
    releasePanel(): Promise<void>

    run(): Promise<never>
}

export function createControlSurface({
    model,
    clock,
    lva,
    audio,
    ha,
    notifications,
    postNotification,
    shutdown,
    reboot,
    reattachRespeaker,
    sleep: sleepConfig,
    remote: remoteConfig,
    house = {},
    room = {},
}: ControlSurfaceServices): ControlSurface {
    const sleep = new SleepController({
        model,
        ha,
        presenceEntity: room.presence ?? '',
        standbyMilliseconds: SLEEP.standbyMilliseconds,
        sleepMilliseconds: SLEEP.sleepMilliseconds,
    })

    const brightness = new AutoBrightness({
        model,
        ha,
        clock,
        illuminanceEntity: room.illuminance ?? '',
        minPercent: BRIGHTNESS.minPercent,
        maxPercent: BRIGHTNESS.maxPercent,
        brightLux: BRIGHTNESS.brightLux,
        jumpPercent: BRIGHTNESS.jumpPercent,
        settleMilliseconds: BRIGHTNESS.settleMilliseconds,
    })

    const remote = remoteConfig?.enabled
        ? new RemoteTileServer({
            port: remoteConfig.port,
            token: remoteConfig.token,
            onChange: () => model.notify(),
            postNotification,
        })
        : null

    const layout = createLayout({
        // Ansible names each Pi after its inventory host, which is also how
        // Music Assistant names that amp's player.
        unit: hostname(),
        house,
        room,
        model,
        clock,
        lva,
        audio,
        ha,
        notifications,
        power: {
            forceSleep: () => sleep.forceSleep(),
            shutdown,
            reboot,
        },
        brightness,
        ...(remote ? {remote} : {}),
    })

    const renderer = new DeckRenderer({layout, model, dimPercent: SLEEP.dimPercent})

    const usbPower = new UsbPower({
        enabled: sleepConfig?.usb_power_off === true,
        ports: sleepConfig?.usb_ports ?? [],
    })

    return {
        releasePanel: () => renderer.releasePanel(),
        run: () => {
            remote?.start()
            sleep.start()
            brightness.start()
            let lastPanel = model.state.panel
            model.subscribe(() => {
                const panel = model.state.panel
                usbPower.set(panel !== 'off')
                if (lastPanel === 'off' && panel !== 'off') reattachRespeaker()
                lastPanel = panel
            })
            usbPower.set(model.state.panel !== 'off')
            new PowerButton({onPress: () => sleep.pressPowerButton()}).start()
            return runDeckLoop({layout, renderer, onActivity: () => sleep.touch()})
        },
    }
}

export function createProvisioningSurface(status: ProvisioningStatus): ProvisioningSurface {
    const layout = createProvisioningLayout(status)
    const renderer = new DeckRenderer({layout, model: new ControlModel(createState())})
    return {
        releasePanel: () => renderer.releasePanel(),
        run: () => runDeckLoop({layout, renderer}),
    }
}
