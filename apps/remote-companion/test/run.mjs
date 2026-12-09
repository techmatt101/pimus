import {test} from 'node:test'
import {build} from 'esbuild'

const {outputFiles} = await build({
    entryPoints: ['test/deck.test.mts'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    external: ['node:*'],
    write: false,
})
await test('companion deck', () => import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`))
