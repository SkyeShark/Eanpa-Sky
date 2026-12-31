// A small pass looks ahead how far the air is clear, and every ray starts there. That may
// only save time: the same moment with it and without it has to give the same picture to the eye.
// (Not to the bit: a ray that starts elsewhere looks at other points of the same cloud, and
// fine edges fall a little differently. A start behind a cloud's front would take a piece of it away.)
(async () => {
    const { makeList } = await import('/qa/contract-tools.mjs'), list = makeList(), u = look.sky.uniforms;
    const views = look.kind === 'earth' ? [
        { weather: 'fair', tod: 11, yaw: 75, pitch: 14 }, { weather: 'fair', tod: 17, yaw: 20, pitch: 40 }, { weather: 'overcast', tod: 11, yaw: 90, pitch: 30 },
        { weather: 'storm', tod: 11, yaw: 129, pitch: 13 }, { weather: 'stormfront', tod: 14, yaw: 64, pitch: 19, front: 5000 }, { weather: 'tornado', tod: 16, yaw: 60, pitch: 14 },
    ] : [{ weather: 'fair', tod: 11, yaw: 75, pitch: 14 }, { weather: 'storm', tod: 11, yaw: 129, pitch: 20 }];
    for (const view of views) {
        await look.apply(view);
        if (view.front) {
            look.weather.stormFront.clear(); look.weather.stormFront.start(look.camera, { distance: view.front });
            u.front.value.w = u.frontCalm.value = 1; await look.step(0.05, 2);
        }
        if (view.weather === 'tornado') { const d = look.camera.getWorldDirection(new look.T.Vector3()); look.weather.tornado.clear(); look.weather.tornado.spawn({ x: look.camera.position.x + d.x * 1200, z: look.camera.position.z + d.z * 1200, age: 60 }); await look.step(0.05, 2); }
        const it = await look.clearWayCheck();
        // No brighter and no darker on the whole, and few pixels plainly different. (Rays that start a tenth too late fail this by far;
        // three per cent too late do no harm, a ray that finds itself in a cloud steps back. A scene that never holds still proves nothing.)
        list.add(`${view.weather} at ${view.tod} h`, it !== 'not in use' && it.still !== false && Math.abs(it.brighter) < 0.03 && it.plain < 1.5, it === 'not in use' ? { answer: it } : it);
    }
    return list.result;
})()
