export default function ({options, setFace}) {
    const {states} = options
    if (!Array.isArray(states) || !states.length || states.some((state) => typeof state !== 'string')) {
        throw new Error('cycle requires a nonempty options.states list')
    }

    let index = 0
    const draw = () => setFace({layout: 'caption', status: states[index], demo: true})
    draw()
    return {
        press() {
            index = (index + 1) % states.length
            draw()
        },
    }
}
