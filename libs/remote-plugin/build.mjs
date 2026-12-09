#!/usr/bin/env node

import {basename, extname, join} from 'node:path'
import {parseArgs} from 'node:util'
import {build, context} from 'esbuild'

const usage = 'Usage: pimus-plugin build <entry.js|entry.ts> [--out <plugin.js>] [--watch]'

try {
    const {positionals, values} = parseArgs({
        allowPositionals: true,
        options: {out: {type: 'string'}, help: {type: 'boolean', short: 'h'}, watch: {type: 'boolean'}},
    })
    const [command, entry] = positionals
    if (values.help) {
        console.log(usage)
    } else {
        if (command !== 'build' || !entry || positionals.length !== 2) throw new Error(usage)
        const outfile = values.out ?? join('dist', basename(entry, extname(entry)) + '.js')
        if (extname(outfile) !== '.js') throw new Error('Pimus loads plugins from .js files.')
        const options = {
            entryPoints: [entry],
            outfile,
            bundle: true,
            format: 'esm',
            platform: 'browser',
            target: ['chrome105', 'safari17'],
            logLevel: 'warning',
        }
        if (values.watch) {
            const watcher = await context(options)
            await watcher.watch()
            console.log(`Watching ${entry} → ${outfile}`)
        } else {
            await build(options)
            console.log(`Built ${outfile}`)
        }
    }
} catch (error) {
    console.error(error.message ?? error)
    process.exitCode = 1
}
