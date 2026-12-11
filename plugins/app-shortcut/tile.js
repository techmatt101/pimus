async function tileIcon(png) {
    const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes], {type: 'image/png'}))
    try {
        const canvas = document.createElement('canvas')
        canvas.width = 120
        canvas.height = 88
        const context = canvas.getContext('2d')
        if (!context) return
        const scale = 60 / Math.max(image.width, image.height)
        const width = image.width * scale
        const height = image.height * scale
        context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
        return await createImageBitmap(canvas)
    } finally {
        image.close()
    }
}

/** @type {import('@pimus/remote-plugin').Plugin} */
export default function appShortcut({options, setFace, readApplication, openApplication, openUrl, readData}) {
    const target = {
        macos: typeof options.macos === 'string' ? options.macos.trim() : undefined,
        windows: typeof options.windows === 'string' ? options.windows.trim() : undefined,
    }
    setFace({layout: 'caption', icon: '↗'})
    if (!target.macos && !target.windows) {
        setFace({status: 'Set app in profile'})
        return
    }

    async function showApp(app) {
        setFace({label: app.name, status: undefined})
        if (app.icon) {
            const image = await tileIcon(app.icon).catch(() => undefined)
            if (image) setFace({image})
        }
    }

    if (!openApplication) {
        void readData?.().then((records) => {
            const app = records.find((item) => item && typeof item.name === 'string' &&
                ((target.macos && item.macos === target.macos) ||
                 (target.windows && item.windows === target.windows)))
            if (app) return showApp(app)
        }).catch(() => {})
        const fallback = options.fallback
        if (fallback && typeof fallback.url === 'string' && /^https?:\/\//i.test(fallback.url)) {
            return {press: () => openUrl(fallback.url, fallback.browser === 'chrome')}
        }
        setFace({status: 'Update companion'})
        return
    }

    readApplication?.(target).then(async (app) => {
        if (!app) {
            setFace({status: 'App not found'})
            return
        }
        await showApp(app)
    }).catch(() => setFace({status: 'App info unavailable'}))

    return {press: () => openApplication(target)}
}
