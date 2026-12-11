import type {HouseConfig, RoomConfig} from '../../../apps/controller/src/types.mjs'

// The office's blocks from ansible/inventory (group_vars/all.yml's `house`,
// host_vars/office-amp.yml's `room`): the playground stands in for that amp.
export const OFFICE_HOUSE: HouseConfig = {
    speakers: 'media_player.house_speakers',
    weather: 'weather.met_office_stafford',
    calendar: 'calendar.me',
    cameras: [
        {label: 'Door', entity: 'camera.doorbell_high_resolution_channel'},
        {label: 'Printer', entity: 'camera.3d_printer_h2s_camera'},
    ],
}

export const OFFICE_ROOM: RoomConfig = {
    lights: 'light.office',
    scenes: [
        {label: 'Day', entity: 'scene.office_bright', color: '#f9a825'},
        {label: 'Tron', entity: 'scene.office_tron', color: '#0277bd'},
    ],
    radiator: 'climate.office_radiator',
    fan: 'fan.office_ceiling_fan',
    blinds: 'cover.office_blinds',
    desk: {
        height: 'sensor.standing_desk_desk_height',
        status: 'sensor.standing_desk_desk_status',
        stop: 'button.standing_desk_desk_stop',
        presets: [
            {label: 'Sit', button: 'button.standing_desk_desk_m2', height: 'sensor.standing_desk_desk_m2_height'},
            {label: 'Stand', button: 'button.standing_desk_desk_m3', height: 'sensor.standing_desk_desk_m3_height'},
        ],
    },
    pc: {tracker: 'device_tracker.techmatt_pc', wake: 'button.wake_on_lan_10_ff_e0_6c_3a_f3'},
    satellite: 'assist_satellite.office_amp_voice_assist_satellite',
    player: 'media_player.office_amp_voice',
    presence: 'binary_sensor.office_presence',
    illuminance: 'sensor.office_sensor_illuminance',
}
