import {copyFile, mkdir, rm} from 'node:fs/promises'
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
await mkdir('dist/fonts')
await Promise.all([
    copyFile('src/index.html', 'dist/index.html'),
    copyFile('../controller/assets/fonts/BarlowCondensed-SemiBold.ttf', 'dist/fonts/BarlowCondensed-SemiBold.ttf'),
    copyFile('../controller/assets/fonts/OFL.txt', 'dist/fonts/OFL.txt'),
])
execFileSync(process.execPath, ['../../plugins/bundle-companion.mjs', 'dist/plugins.json'], {stdio: 'inherit'})
