// No frame may hold anything of the frames before it, or clouds leave ghosts. The clouds
// move for a while; then the clock stops, the camera looks away and back: the same moment
// has to give the same picture. `next` tells how much one more thirtieth of a second changes.
(async () => {
    const { makeList } = await import('/qa/contract-tools.mjs'), list = makeList(), u = look.sky.uniforms, frames = look.lean ? 6 : 45;
    for (const weather of look.kind === 'earth' ? ['fair', 'storm', 'stormfront', 'tornado'] : ['fair']) {
        await look.apply({ weather, tod: 15, yaw: 75, pitch: 16 });
        if (weather === 'stormfront') { look.weather.stormFront.distance = 5000; u.front.value.w = u.frontCalm.value = 1; }
        const { sameMoment, next } = await look.historyCheck(frames);
        list.add(`${weather}: the same moment twice`, sameMoment.most <= 1, sameMoment);
        list.add(`${weather}: one frame on`, next.mean < 1.5, next);
    }
    return list.result;
})()
