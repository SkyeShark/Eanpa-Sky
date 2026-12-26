// Can what falls be seen? The same moment with and without the rain, snow or sand. A drop
// that is drawn but hidden, or too thin for a pixel, leaves the weather without its rain.
(async () => {
    const { makeList } = await import('/qa/contract-tools.mjs'), list = makeList();
    // least share of the pixels that has to change (%), well below what is right today
    const least = { rain: 0.1, storm: 0.2, cyclone: 0.2, darkstorm: 0.2, snow: 0.02, blizzard: 0.02, sandstorm: 0.02 };
    for (const [weather, share] of Object.entries(least)) {
        await look.apply({ weather, tod: 11, yaw: 90, pitch: 6 });
        if (weather === 'sandstorm') await look.step(0.5, look.lean ? 60 : 120);     // its wall has to arrive first
        const it = await look.fallCheck(), seen = Number.parseFloat(it.changedPixels);
        list.add(weather, it.falling && seen >= share, { ...it, atLeast: share });
    }
    await look.apply({ weather: 'fair', tod: 11, yaw: 90, pitch: 6 });
    const dry = await look.fallCheck();
    list.add('fair: nothing falls', !dry.falling, dry);
    return list.result;
})()
