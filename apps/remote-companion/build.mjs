import {copyFile, rm} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {build} from 'esbuild'

await rm('dist', {recursive: true, force: true})
await build({
    entryPoints: ['src/main.mts'],
    outdir: 'dist',
    bundle: true,
    format: 'esm',
    target: ['chrome105', 'safari16'],
    outExtension: {'.js': '.mjs'},
    minify: true,
})
await copyFile('src/index.html', 'dist/index.html')
execFileSync(process.execPath, ['../../plugins/bundle-companion.mjs', 'dist/plugins.json'], {stdio: 'inherit'})
