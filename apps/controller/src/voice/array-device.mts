import {LiteDevice} from './lite-device.mjs'
import {Xvf3800Device} from './xvf3800-device.mjs'
import type {LedDevice, ReSpeakerConfig, VoiceSensor} from '../types.mjs'

export type ArrayDevice = LedDevice & VoiceSensor

export function createArrayDevice(config: ReSpeakerConfig): ArrayDevice {
    const ids = {vendorId: Number(config.vendor_id), productId: Number(config.product_id)}
    return config.array === 'lite' ? new LiteDevice(ids) : new Xvf3800Device(ids)
}
