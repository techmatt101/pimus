import {stripBinding} from '../bindings.mjs'
import type {ControllerServices} from '../layout.mjs'
import type {CameraConfig, CameraView} from '../../types.mjs'
import {back, type Feature, folder, key, row} from './feature.mjs'

export function houseFolder(
    {ha, model}: Pick<ControllerServices, 'ha' | 'model'>,
    cameras: readonly CameraConfig[],
    view: CameraView | undefined,
): Feature | null {
    if (!view) return null
    return {
        key: folder(ha, 'HOUSE', {label: 'Home', icon: 'home', color: '#3e2723'}),
        pages: [{
            name: 'HOUSE',
            grid: [
                row(back()),
                row(...cameras.map((camera) => key(model, camera.label, '#3e2723', stripBinding(view, 'toggle_camera', camera), 'cctv'))),
            ],
        }],
    }
}
