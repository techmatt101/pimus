import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, renameSync, writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {setTimeout as delay} from 'node:timers/promises'
import {cachedCover} from './art.mjs'
import {recentGames} from './library.mjs'

const INTERVAL_MS = 30_000
const {values} = parseArgs({options: {
    'steam-dir': {type: 'string'},
    'config-dir': {type: 'string'},
    watch: {type: 'boolean'},
}})

function steamRegistryPath() {
    try {
        const result = execFileSync('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            windowsHide: true,
        })
        return /^\s*SteamPath\s+REG_SZ\s+(.+)$/im.exec(result)?.[1]?.trim()
    } catch {
        return undefined
    }
}

function locations() {
    if (process.platform === 'darwin') {
        const support = join(homedir(), 'Library', 'Application Support')
        return {steam: join(support, 'Steam'), config: join(support, 'app.pimus.remote')}
    }
    if (process.platform === 'win32') {
        const steam = [steamRegistryPath(), ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
            .filter(Boolean).map((path) => join(path, 'Steam'))]
            .find((path) => path && existsSync(join(path, 'steamapps')))
        const config = process.env.APPDATA && join(process.env.APPDATA, 'app.pimus.remote')
        return {steam, config}
    }
    return {}
}

const defaults = locations()
const steam = values['steam-dir'] ?? defaults.steam
const config = values['config-dir'] ?? defaults.config
if (!steam || !existsSync(join(steam, 'steamapps')) || !config) {
    console.error('Could not locate Steam or Pimus Remote. Set --steam-dir and --config-dir as needed.')
    process.exit(1)
}
const dataDir = join(config, 'plugin-data', 'steam')
const previous = new Map()
mkdirSync(dataDir, {recursive: true})

function writeRecord(name, value) {
    const output = join(dataDir, name + '.json')
    const temporary = join(dataDir, name + '.' + process.pid + '.tmp')
    const snapshot = JSON.stringify(value)
    if (snapshot === previous.get(name) && existsSync(output)) return false
    writeFileSync(temporary, snapshot)
    renameSync(temporary, output)
    previous.set(name, snapshot)
    return true
}

async function sync() {
    const games = recentGames(steam)
    const covers = await Promise.all(games.slice(0, 6).map(async ({id}) => ({id, jpeg: await cachedCover(steam, id)})))
    let updated = false
    for (let index = 0; index < 6; index++) {
        if (writeRecord('cover-' + index, covers[index] ?? {})) updated = true
    }
    if (writeRecord('recent', {games}) || updated) {
        console.log('Synced %d recently played Steam games and %d covers', games.length, covers.filter(({jpeg}) => jpeg).length)
    }
}

await sync()
if (values.watch) {
    while (true) {
        await delay(INTERVAL_MS)
        try {
            await sync()
        } catch (error) {
            console.error(error.message)
        }
    }
}
