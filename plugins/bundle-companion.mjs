import {writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const manifest = process.argv[2]
if (!manifest) throw new Error('Provide the companion plugin manifest output path.')

const {outputFiles} = await build({
    absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
    entryPoints: {
        'app-shortcut': 'app-shortcut/tile.js',
        audio: 'audio/tile.mts',
        discord: 'discord/tile.mts',
        'hue-sync': 'hue-sync/tile.mts',
        'octocle-ci': 'octocle-ci/tile.mts',
        'octocle-problems': 'octocle-problems/tile.mts',
        steam: 'steam/tile.mts',
    },
    outdir: 'dist',
    write: false,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: ['chrome105', 'safari17'],
    minify: true,
})
const sources = outputFiles.map((file) => [file.path.split(/[\\/]/).at(-1).slice(0, -3), file.text])
await writeFile(manifest, JSON.stringify(sources))
