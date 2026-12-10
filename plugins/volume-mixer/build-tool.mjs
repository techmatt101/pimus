import {spawnSync} from 'node:child_process'
import {copyFile, mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

if (process.platform !== 'win32') throw new Error('Build the native Volume Mixer helper on Windows.')

const source = fileURLToPath(new URL('./native/', import.meta.url))
const target = fileURLToPath(new URL('./native/target/', import.meta.url))
const build = spawnSync('cargo', ['build', '--locked', '--release', '--target-dir', target], {
    cwd: source,
    stdio: 'inherit',
})
if (build.error) throw build.error
if (build.status !== 0) throw new Error('Could not build the Volume Mixer helper.')

const dist = new URL('../dist/', import.meta.url)
await mkdir(dist, {recursive: true})
await copyFile(new URL('./native/target/release/volume-mixer-tool.exe', import.meta.url), new URL('volume-mixer-tool.exe', dist))
