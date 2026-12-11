export const USB_REMOTE_VERSION = 2
export const USB_LEGACY_SLOT_COUNT = 6
export const REMOTE_SLOT_COUNT = 7
export const REMOTE_DIAL_COUNT = 3
export const USB_REMOTE_FRAME_BYTES = 576 * 1024
export const USB_REMOTE_TIMEOUT_MS = 8000

export interface UsbTileFace {
    image: string
}

export interface RemoteDialFace {
    label: string
    detail: string
    level?: number
    color?: string
    canTurn?: boolean
    canPress?: boolean
}

export type RemoteDialInput = number | 'press'

export type UsbRemoteRequest =
    | {type: 'hello'; version: number; slots?: number}
    | {type: 'ping'}
    | {type: 'page'; revision: number; tiles: (UsbTileFace | null)[]; nested?: boolean; dials?: (RemoteDialFace | null)[]}
    | {type: 'tile'; revision: number; slot: number; face: UsbTileFace | null}
    | {type: 'dials'; revision: number; dials: (RemoteDialFace | null)[]}

export type UsbRemoteReply =
    | {type: 'welcome'; version: number; slots: number; dials?: number}
    | {type: 'pong'}
    | {type: 'press'; revision: number; slot: number}
    | {type: 'back'; revision: number}
    | {type: 'dial'; revision: number; index: number; input: RemoteDialInput}
    | {type: 'error'; code: 'version' | 'message'}
