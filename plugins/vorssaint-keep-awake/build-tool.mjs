import {execFileSync} from 'node:child_process'
import {copyFile, mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

if (process.platform !== 'darwin') throw new Error('Build the Vorssaint Keep Awake helper on macOS.')

const source = fileURLToPath(new URL('./native/', import.meta.url))
const target = new URL('../dist/.vorssaint-keep-awake-tool/', import.meta.url)
execFileSync('cargo', ['build', '--locked', '--release', '--target-dir', fileURLToPath(target)], {
    cwd: source,
    stdio: 'inherit',
})
await mkdir(new URL('../dist/', import.meta.url), {recursive: true})
await copyFile(new URL('release/vorssaint-keep-awake-tool', target), new URL('../dist/vorssaint-keep-awake-tool', import.meta.url))
