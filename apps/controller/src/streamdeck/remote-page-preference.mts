import {existsSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

import {logger} from '../log.mjs'
import type {DeckRendererOptions} from './renderer.mjs'

export function remotePagePreference(
    stateDirectory = process.env.SMARTAMP_STATE_DIR ?? '/var/lib/smartamp',
): Pick<DeckRendererOptions, 'initialPage' | 'onPageChange'> {
    const marker = join(stateDirectory, 'streamdeck-remote-page')
    const log = logger('deck')
    let selected = existsSync(marker)
    return {
        initialPage: selected ? 'REMOTE' : undefined,
        onPageChange(name) {
            const remote = name === 'REMOTE'
            if (remote === selected) return
            try {
                if (remote) writeFileSync(marker, '')
                else rmSync(marker, {force: true})
                selected = remote
            } catch (error) {
                log.warn('could not save Remote page selection', error)
            }
        },
    }
}
