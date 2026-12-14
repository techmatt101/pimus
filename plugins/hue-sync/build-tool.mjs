import {execFileSync} from 'node:child_process'
import {copyFile, mkdir} from 'node:fs/promises'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {resolve} from 'node:path'

const source = fileURLToPath(new URL('./native/', import.meta.url))
const target = new URL('../dist/.hue-sync-tool/', import.meta.url)
const output = pathToFileURL(resolve(process.argv[2] ?? fileURLToPath(new URL('../dist/', import.meta.url))) + '/')
const helper = process.platform === 'win32' ? 'hue-sync-tool.exe' : 'hue-sync-tool'
execFileSync('cargo', ['build', '--locked', '--release', '--target-dir', fileURLToPath(target)], {
    cwd: source,
    stdio: 'inherit',
})
await mkdir(output, {recursive: true})
await copyFile(new URL(`release/${helper}`, target), new URL(helper, output))
