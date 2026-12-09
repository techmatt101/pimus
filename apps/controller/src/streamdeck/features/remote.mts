import type {ControllerServices} from '../layout.mjs'
import {RemoteTile} from '../tiles/remote-tile.mjs'
import {back, type Feature, folder, row} from './feature.mjs'

export function remoteTiles({ha, remote}: Pick<ControllerServices, 'ha' | 'remote'>): Feature | null {
    if (!remote) return null
    return {
        key: folder(ha, 'REMOTE', {icon: 'computer', color: '#283593'}),
        pages: [{
            name: 'REMOTE',
            retainOnStandby: true,
            grid: [
                row(back(), ...[0, 1, 2].map((slot) => new RemoteTile(remote, {slot}))),
                row(...[3, 4, 5].map((slot) => new RemoteTile(remote, {slot}))),
            ],
        }],
    }
}
