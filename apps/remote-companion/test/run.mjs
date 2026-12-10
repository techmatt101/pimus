import {test} from 'node:test'
import {build} from 'esbuild'

const {outputFiles} = await build({
    entryPoints: ['test/deck.test.mts', 'test/plugin-settings.test.mts'],
    outdir: 'dist-test',
    bundle: true,
    format: 'esm',
    platform: 'browser',
    external: ['node:*'],
    write: false,
})
for (const output of outputFiles) {
    const source = Buffer.from(output.contents).toString('base64')
    await test(output.path.split(/[\\/]/).at(-1), () => import(`data:text/javascript;base64,${source}`))
}
