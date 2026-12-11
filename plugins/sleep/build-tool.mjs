import {execFileSync} from 'node:child_process'
import {copyFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

if (!['darwin', 'win32'].includes(process.platform)) throw new Error('Build the Sleep helper on macOS or Windows.')

const source = fileURLToPath(new URL('./native/', import.meta.url))
const target = new URL('../dist/.sleep-tool/', import.meta.url)
const helper = process.platform === 'win32' ? 'sleep-tool.exe' : 'sleep-tool'
execFileSync('cargo', ['build', '--locked', '--release', '--target-dir', fileURLToPath(target)], {
    cwd: source,
    stdio: 'inherit',
})
await copyFile(new URL(`release/${helper}`, target), new URL(`../dist/${helper}`, import.meta.url))
