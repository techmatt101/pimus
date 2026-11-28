// The presence and illuminance entities are the room's (`room.presence`, `room.illuminance`).
export const SLEEP = {
    standbyMilliseconds: 3 * 60_000, // idle time before the panel dims
    sleepMilliseconds: 5 * 60_000, // empty-room time before the panel and USB power switch off
    holdMilliseconds: 10 * 60_000, // how long one request from a test keeps an empty room awake
    dimPercent: 25, // dimmed brightness, as a percentage of the lit level
    dimFadeMilliseconds: 3_000, // how long dimming takes
    wakeFadeMilliseconds: 250, // how long waking from dim takes; waking from sleep lands at once
} as const

export const BRIGHTNESS = {
    minPercent: 15, // panel percent in an unlit room
    maxPercent: 100, // panel percent from brightLux up
    brightLux: 500, // lux at which the panel is fully lit; tuned live on SYSTEM's dial, not persisted
    jumpPercent: 20, // a change this big (lights on or off) lands at once
    settleMilliseconds: 60_000, // shortest spell between smaller changes
    fadeMilliseconds: 3_000, // how long a change the sensor drives takes to land; the dial's land at once
} as const
