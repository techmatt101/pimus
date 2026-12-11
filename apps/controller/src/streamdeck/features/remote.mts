import type {ControllerServices} from '../layout.mjs'
import {REMOTE_DIAL_COUNT} from '../../remote/usb-protocol.mjs'
import {RemoteStripScreen} from '../screens/remote-strip-screen.mjs'
import {RemoteDial} from '../dials/remote-dial.mjs'
import {BackTile} from '../tiles/back-tile.mjs'
import {RemoteTile} from '../tiles/remote-tile.mjs'
import {type Feature, folder, row} from './feature.mjs'

export function remoteTiles({ha, remote}: Pick<ControllerServices, 'ha' | 'remote'>): Feature | null {
    if (!remote) return null
    return {
        key: folder(ha, 'REMOTE', {
            icon: 'computer',
            color: '#283593',
            status: () => ({unavailable: !remote.connected()}),
        }),
        pages: [{
            name: 'REMOTE',
            retainOnStandby: true,
            stage: remote.strip ? new RemoteStripScreen(remote) : undefined,
            controls: remote.dial ? Array.from({length: REMOTE_DIAL_COUNT}, (_, index) => new RemoteDial(remote, index)) : undefined,
            grid: [
                row(new BackTile('HOME', () => remote.back?.() ?? false, 'BACK'),
                    ...[0, 1, 2].map((slot) => new RemoteTile(remote, {slot}))),
                row(...[3, 4, 5, 6].map((slot) => new RemoteTile(remote, {slot}))),
            ],
        }],
    }
}
