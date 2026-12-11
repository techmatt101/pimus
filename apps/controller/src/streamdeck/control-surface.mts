
import {PowerButton} from '../power-button.mjs'
import {RemoteSerial} from '../remote/serial.mjs'
import {RemoteTileServer} from '../remote/server.mjs'
import type {ProvisioningSurface} from '../provisioning.mjs'
import {ControlModel, createState} from '../state.mjs'
import type {
    AudioControls,
    HomeAssistantService,
    HouseConfig,
    LvaMessage,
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
import {createLayout, createProvisioningLayout} from './layout.mjs'
import {PanelReport} from './panel-report.mjs'
import {remotePagePreference} from './remote-page-preference.mjs'
import {DeckRenderer} from './renderer.mjs'
import {SleepController} from './sleep.mjs'
import {WifiRadio} from './wifi-radio.mjs'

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
    wifiSwitch?: boolean
    sleep?: SleepDeployment
    remote?: RemoteConfig
    house?: HouseConfig
    room?: RoomConfig
}

export interface ControlSurface {
    /** The deck retains its last image, so the panel must be handed back before exit. */
    releasePanel(): Promise<void>

    holdAwake(): void

    handleLvaEvent(message: LvaMessage): void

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
    wifiSwitch,
    sleep: sleepConfig,
    remote: remoteConfig,
    house = {},
    room = {},
}: ControlSurfaceServices): ControlSurface {
    const sleep = new SleepController({model, ha, presenceEntity: room.presence ?? ''})

    const brightness = new AutoBrightness({model, ha, clock, illuminanceEntity: room.illuminance ?? ''})

    const remote = remoteConfig?.enabled
        ? createRemoteFeed(remoteConfig, () => model.notify(), postNotification)
        : null

    const layout = createLayout({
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
        wifi: wifiSwitch ? new WifiRadio(() => model.notify()) : undefined,
        remote: remote ?? undefined,
    })

    const renderer = new DeckRenderer({layout, model, ...(remote ? remotePagePreference() : {})})

    const panelReport = new PanelReport({model, lva, brightness})

    const cutsUsbPower = sleepConfig?.usb_power_off === true
    const usbPower = new UsbPower({enabled: cutsUsbPower, ports: sleepConfig?.usb_ports ?? []})

    const deckPowered = (): Promise<void> => new Promise((resolve) => {
        const powered = (): boolean => !cutsUsbPower || model.state.panel !== 'off'
        if (powered()) return resolve()
        const unsubscribe = model.subscribe(() => {
            if (!powered()) return
            unsubscribe()
            resolve()
        })
    })

    return {
        releasePanel: () => renderer.releasePanel(),
        holdAwake: () => sleep.holdAwake(),
        handleLvaEvent: ({event, data}) => {
            // A fresh peripheral connection may be to a restarted assistant.
            if (event === 'snapshot') panelReport.update(true)
            if (event !== 'smartamp_set_panel_brightness') return
            if (typeof data?.percent === 'number') brightness.setBrightness(data.percent)
            else if (typeof data?.auto === 'boolean') brightness.setAuto(data.auto)
        },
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
                panelReport.update()
            })
            usbPower.set(model.state.panel !== 'off')
            panelReport.update()
            new PowerButton({onPress: () => sleep.pressPowerButton()}).start()
            return runDeckLoop({layout, renderer, onActivity: () => sleep.touch(), powered: deckPowered})
        },
    }
}

export function createProvisioningSurface(status: () => ProvisioningStatus): ProvisioningSurface {
    const layout = createProvisioningLayout(status)
    const renderer = new DeckRenderer({layout, model: new ControlModel(createState())})
    return {
        releasePanel: () => renderer.releasePanel(),
        run: () => runDeckLoop({layout, renderer}),
    }
}

function createRemoteFeed(
    {transport, port, token}: RemoteConfig,
    onConnection: () => void,
    postNotification: ControlSurfaceServices['postNotification'],
): RemoteSerial | RemoteTileServer {
    if (transport === 'usb') return new RemoteSerial({onConnection})
    return new RemoteTileServer({port, token, onConnection, postNotification})
}
