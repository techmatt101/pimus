import {definePlugin} from '@pimus/remote-plugin'

export default definePlugin(({setFace, onPress, isPlayground, runTool}) => {
    let requestingSleep = false
    setFace({layout: 'caption', icon: '☾', color: '#263459'})

    onPress(async () => {
        if (isPlayground()) {
            setFace({status: 'Would sleep'})
            return
        }
        if (!runTool) {
            setFace({status: 'Update Pimus Remote'})
            return
        }
        if (requestingSleep) return
        requestingSleep = true
        setFace({status: 'Sleeping…'})

        try {
            const response = await runTool({type: 'sleep'})
            if (response === null) {
                setFace({status: 'Helper missing'})
                return
            }
            if (typeof response !== 'object' || !('ok' in response) || response.ok !== true) {
                throw new Error('The Sleep helper did not confirm the sleep request.')
            }
            setFace({status: undefined})
        } catch (error) {
            setFace({status: 'Sleep failed'})
            throw error
        } finally {
            requestingSleep = false
        }
    })
})
