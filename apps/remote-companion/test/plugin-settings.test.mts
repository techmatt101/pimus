import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate as settle} from 'node:timers/promises'

import {PluginSettingsSession} from '../src/plugin-settings.mts'
import {settings} from '../src/profiles.mts'

test('the active profile owns plugin menus, actions, shared values and credential scope', async () => {
    const {pluginSettings} = settings('startup_profile: work\nplugin_settings:\n  tracker: {account: alex}')
    const publications = []
    const events: string[] = []
    const settingsHost = {
        async publish(menus) { publications.push(menus) },
        async openSettings() { events.push('open') },
        async readSecret(scope, key) { events.push(`read:${scope}:${key}`); return null },
        async writeSecret(scope, key) { events.push(`write:${scope}:${key}`) },
        onError(error) { throw error },
    }
    const session = new PluginSettingsSession(pluginSettings ?? {}, settingsHost)
    const tracker = session.scope('tracker')
    assert.deepEqual(tracker.values, {account: 'alex'})
    const first = tracker.shared('client', () => ({}))
    assert.equal(session.scope('tracker').shared('client', () => assert.fail('Duplicate resource')), first)
    assert.notEqual(session.scope('different').shared('client', () => ({})), first)
    tracker.setMenu({
        label: 'My tracker',
        items: [
            {label: 'Account: Alex'},
            {label: 'Pair', onSelect: () => { events.push('pair') }},
            {label: 'Enabled', checked: true, onSelect: () => { events.push('toggle') }},
            {label: 'Disconnect', enabled: false, onSelect: () => assert.fail('Disabled')},
        ],
    })
    session.scope('other').setMenu({label: 'Other', items: [{label: 'Edit', onSelect: tracker.openSettings}]})
    tracker.onDispose(() => events.push('cleanup'))
    await settle()
    assert.deepEqual(publications, [])

    session.activate()
    await settle()
    const [menu, other] = publications.at(-1)
    assert.equal(menu.label, 'My tracker')
    assert.equal(other.label, 'Other')
    assert.equal(menu.items[0].action, undefined)
    assert.equal(menu.items[2].checked, true)
    assert.equal(menu.items[3].action, undefined)
    session.select(menu.items[1].action)
    session.select(menu.items[2].action)
    session.select(other.items[0].action)
    await settle()
    await tracker.readSecret('token')
    await tracker.writeSecret('token', 'value')
    assert.deepEqual(events, ['pair', 'toggle', 'open', 'read:tracker:token', 'write:tracker:token'])

    const staleAction = menu.items[1].action
    tracker.setMenu({label: 'My tracker', items: [{label: 'Paired'}]})
    await settle()
    session.select(staleAction)
    session.dispose()
    tracker.setMenu({label: 'Old', items: [{label: 'Old'}]})
    const latest = new PluginSettingsSession({}, settingsHost)
    latest.activate()
    await settle()
    assert.deepEqual(publications.at(-1), [])
    assert.equal(events.at(-1), 'cleanup')
})
