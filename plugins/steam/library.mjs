import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'

const MAX_GAMES = 30

// Steam writes the manifests and library index as quoted Valve KeyValues.
function readVdf(path) {
    let source
    try {
        source = readFileSync(path, 'utf8')
    } catch (error) {
        if (error.code === 'ENOENT') return {}
        throw error
    }
    const root = Object.create(null)
    const stack = [root]
    let key
    for (const [token, quoted] of source.matchAll(/\/\/[^\n]*|"((?:\\.|[^"\\])*)"|[{}]/g)) {
        const section = stack.at(-1)
        if (token === '{' && key !== undefined) {
            const child = Object.create(null)
            section[key] = child
            stack.push(child)
            key = undefined
        } else if (token === '}' && stack.length > 1) {
            stack.pop()
            key = undefined
        } else if (quoted !== undefined) {
            const value = quoted.replace(/\\(["\\])/g, '$1')
            if (key === undefined) key = value.toLowerCase()
            else {
                section[key] = value
                key = undefined
            }
        }
    }
    return root
}

export function recentGames(steamDir) {
    const libraries = readVdf(join(steamDir, 'steamapps', 'libraryfolders.vdf')).libraryfolders ??
        readVdf(join(steamDir, 'config', 'libraryfolders.vdf')).libraryfolders ?? {}
    const roots = new Set([steamDir])
    for (const [index, library] of Object.entries(libraries)) {
        if (!/^\d+$/.test(index)) continue
        const path = typeof library === 'string' ? library : library.path
        if (path) roots.add(path)
    }

    const games = new Map()
    for (const root of roots) {
        const folder = join(root, 'steamapps')
        let files
        try {
            files = readdirSync(folder, {withFileTypes: true})
        } catch (error) {
            if (error.code === 'ENOENT') continue
            throw error
        }
        for (const file of files) {
            const id = file.isFile() && /^appmanifest_([1-9]\d*)\.acf$/.exec(file.name)?.[1]
            if (!id) continue
            const app = readVdf(join(folder, file.name)).appstate
            const lastPlayed = Number(app?.lastplayed)
            // Steam may leave a manifest behind for an uninstalled app.
            if (app?.appid !== id || !app.name?.trim() || !(Number(app.stateflags) & 4) ||
                !Number.isSafeInteger(lastPlayed) || lastPlayed <= 0 || lastPlayed > 8.64e12) continue
            if (lastPlayed > (games.get(id)?.lastPlayed ?? 0)) {
                games.set(id, {id, name: app.name.trim().slice(0, 100), lastPlayed})
            }
        }
    }
    return [...games.values()].sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, MAX_GAMES)
}
