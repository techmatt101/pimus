# @pimus/remote-plugin

TypeScript types, lifecycle helpers and a bundler for Pimus Remote tiles.

Install the package from its tarball in your plugin project.

```sh
npm install /path/to/pimus-remote-plugin-0.1.0.tgz
```

Save this as `counter.mts`.

```ts
import {definePlugin} from '@pimus/remote-plugin'

export default definePlugin(({setFace, onPress}) => {
    let count = 0
    setFace({layout: 'caption', status: '0'})
    onPress(() => {
        count += 1
        setFace({status: String(count)})
    })
})
```

Build the standalone module.

```sh
npx pimus-plugin build counter.mts
```

Copy `dist/counter.js` into the directory opened by **Plugins → Manage plugins** in
Pimus Remote. Add the tile to your active profile's `tiles` list, then choose
**Settings → Reload configuration**.

```yaml
- plugin: counter
  label: Counter
```

Use `every(ms, callback)` for periodic updates and `pollJson(url, settings)`
for JSON feeds. Both return a stop function and clean up automatically on
reload. Use `onDispose(callback)` for resources you create yourself.

Pimus always draws a face's `label` as the key's caption. Set `layout: 'caption'`
to fit the face's image above it; the default `layout: 'full'` runs the image
under it, edge to edge. Use `tileContentSize?.('caption')` to size artwork for
the space above the label.
