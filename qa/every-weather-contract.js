// Every weather by day and by night: no pixel of the sky without a number (one of them
// spreads over the whole picture with the glow), nothing below zero, and never a black hole
// where a sky should be.
(async () => {
    const { makeList, makePainter } = await import('/qa/contract-tools.mjs'), list = makeList(), { sky, spatial, weather, camera } = look;
    const painter = makePainter(look, 240, 136), errors = look.errors.length;
    const count = (data) => { let odd = 0, below = 0, sum = 0; for (let i = 0; i < data.length; i++) { if (!Number.isFinite(data[i])) odd++; else if (data[i] < -1e-3) below++; else if (i % 4 !== 3) sum += data[i]; } return { odd, below, light: sum / (data.length * 0.75) }; };
    try {
        for (const name of Object.keys(weather.WEATHER)) for (const tod of look.lean ? [15] : [15, 1]) {
            await look.apply({ weather: name, tod, yaw: tod === 1 ? 20 : 75, pitch: 24 });
            const back = count(await painter.paint(spatial.backgroundProxy)), front = count(await painter.paint(spatial.proxy));
            const odd = back.odd + front.odd, below = back.below + front.below;
            list.add(`${name}, ${tod} h`, odd === 0 && below === 0 && back.light + front.light > (tod === 1 ? 1e-5 : 0.002), { withoutNumber: odd, belowZero: below, sky: back.light, clouds: front.light });
        }
        list.add('no errors on the way', look.errors.length === errors, { errors: look.errors.slice(errors, errors + 3) });
        return list.result;
    } finally { painter.dispose(); }
})()
