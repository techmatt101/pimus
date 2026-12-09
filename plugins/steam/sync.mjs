import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, renameSync, writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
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
const output = join(dataDir, 'recent.json')
const temporary = join(dataDir, 'recent.' + process.pid + '.tmp')
let previous

function sync() {
    const games = recentGames(steam)
    const snapshot = JSON.stringify({games})
    if (snapshot === previous && existsSync(output)) return
    mkdirSync(dataDir, {recursive: true})
    writeFileSync(temporary, snapshot)
    renameSync(temporary, output)
    previous = snapshot
    console.log('Synced %d recently played Steam games to %s', games.length, output)
}

sync()
if (values.watch) {
    setInterval(() => {
        try {
            sync()
        } catch (error) {
            console.error(error.message)
        }
    }, INTERVAL_MS)
}
