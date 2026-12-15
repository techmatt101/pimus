export const USB_REMOTE_VERSION = 3
export const USB_LEGACY_SLOT_COUNT = 6
export const REMOTE_SLOT_COUNT = 7
export const REMOTE_DIAL_COUNT = 3
export const REMOTE_STRIP_WIDTH = 600
export const REMOTE_STRIP_HEIGHT = 100
export const USB_REMOTE_FRAME_BYTES = 576 * 1024
export const USB_REMOTE_TIMEOUT_MS = 8000

export interface UsbTileFace {
    image: string
    color?: string
    label?: string
    stripLoading?: string
}

export interface RemoteDialActions {
    canTurn?: boolean
    canPress?: boolean
}

export interface RemoteDialFace extends RemoteDialActions {
    label: string
    detail: string
    level?: number
    color?: string
}

export interface UsbStripFrame {
    id: number
    slot: number
    image: string
    dials: (RemoteDialActions | null)[]
}

export type RemoteDialInput = number | 'press'

export type UsbRemoteRequest =
    | {type: 'hello'; version: number; slots?: number}
    | {type: 'ping'}
    | {type: 'page'; revision: number; tiles: (UsbTileFace | null)[]; nested?: boolean; dials?: (RemoteDialFace | null)[]}
    | {type: 'tile'; revision: number; slot: number; face: UsbTileFace | null}
    | {type: 'dials'; revision: number; dials: (RemoteDialFace | null)[]}
    | {type: 'strip'; revision: number; strip: UsbStripFrame | null}

export type UsbRemoteReply =
    | {type: 'welcome'; version: number; slots: number; dials?: number; strip?: true; jpeg?: true}
    | {type: 'pong'}
    | {type: 'press'; revision: number; slot: number}
    | {type: 'back'; revision: number; stripId?: number}
    | {type: 'dial'; revision: number; index: number; input: RemoteDialInput; stripId?: number}
    | {type: 'error'; code: 'version' | 'message'}
