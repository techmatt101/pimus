export const USB_REMOTE_VERSION = 2
export const REMOTE_SLOT_COUNT = 6
export const USB_REMOTE_FRAME_BYTES = 512 * 1024
export const USB_REMOTE_TIMEOUT_MS = 8000

export interface UsbTileFace {
    image: string
}

export type UsbRemoteRequest =
    | {type: 'hello'; version: number}
    | {type: 'ping'}
    | {type: 'page'; revision: number; tiles: (UsbTileFace | null)[]; nested?: boolean}
    | {type: 'tile'; revision: number; slot: number; face: UsbTileFace | null}

export type UsbRemoteReply =
    | {type: 'welcome'; version: number; slots: number}
    | {type: 'pong'}
    | {type: 'press'; revision: number; slot: number}
    | {type: 'back'; revision: number}
    | {type: 'error'; code: 'version' | 'message'}
