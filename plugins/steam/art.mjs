import {existsSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {createCanvas, loadImage} from '@napi-rs/canvas'

const ART_FILES = ['library_600x900.jpg', 'library_header.jpg', 'header.jpg']
const SIZE = 120

export async function cachedCover(steamDir, id) {
    const cache = join(steamDir, 'appcache', 'librarycache')
    const game = join(cache, id)
    const folders = [game]
    if (existsSync(game)) {
        for (const entry of readdirSync(game, {withFileTypes: true})) {
            if (entry.isDirectory()) folders.push(join(game, entry.name))
        }
    }
    for (const name of ART_FILES) {
        const candidates = [...folders.map((folder) => join(folder, name)), join(cache, id + '_' + name)]
        for (const path of candidates) {
            if (!existsSync(path)) continue
            try {
                const image = await loadImage(path)
                const side = Math.min(image.width, image.height)
                const canvas = createCanvas(SIZE, SIZE)
                canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2,
                    side, side, 0, 0, SIZE, SIZE)
                const jpeg = canvas.toBuffer('image/jpeg', 75).toString('base64')
                if (jpeg.length < 15 * 1024) return jpeg
            } catch {
                // Steam may still be writing the cover. Try the next cached image.
            }
        }
    }
}
