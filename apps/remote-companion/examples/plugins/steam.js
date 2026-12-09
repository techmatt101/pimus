const games = ['Hades', 'Portal 2', 'Stardew Valley', 'Half-Life 2', 'Celeste']

export default function ({setFace, showPage, showHome}) {
    setFace({status: 'Recent games', demo: true})

    function openGames(selected) {
        showPage([
            {label: 'Back', icon: '←', press: showHome},
            ...games.map((game) => ({
                label: game,
                icon: '▶',
                color: '#31445e',
                status: selected === game ? 'Selected' : 'Sample game',
                demo: true,
                press: () => openGames(game),
            })),
        ])
    }

    return {press: () => openGames()}
}
