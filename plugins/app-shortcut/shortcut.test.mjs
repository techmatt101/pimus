import assert from 'node:assert/strict'
import test from 'node:test'
import plugin from '../dist/app-shortcut.js'

test('App Shortcut uses the installed name and launches the target from YAML', async () => {
    const options = {macos: 'com.example.Tool', windows: 'example.exe'}
    const face = {}
    const launches = []
    const tile = plugin({
        options,
        setFace(patch) { Object.assign(face, patch) },
        async readApplication(target) {
            assert.deepEqual(target, options)
            return {name: 'Example Tool'}
        },
        async openApplication(target) { launches.push(target) },
        async openUrl() { assert.fail('Opened a URL instead of the app') },
    })
    await Promise.resolve()
    assert.equal(face.label, 'Example Tool')
    await tile.press()
    assert.deepEqual(launches, [options])
})

test('an older companion can use the profile’s fallback shortcut', async () => {
    const urls = []
    const tile = plugin({
        options: {
            macos: 'com.example.Browser',
            fallback: {url: 'https://example.com/', browser: 'chrome'},
        },
        setFace() {},
        async openUrl(...args) { urls.push(args) },
    })
    await tile.press()
    assert.deepEqual(urls, [['https://example.com/', true]])
})
