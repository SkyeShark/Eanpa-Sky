// Performance shows a panorama that is seconds old. A storm line or a tornado moves too fast
// for that: while one is near, the clouds are drawn live and faded over to, and afterwards
// the panorama comes back, but only one that was taken after the storm had gone.
(async () => {
    const { makeList, makePainter, difference, likeness } = await import('/qa/contract-tools.mjs');
    const list = makeList(), { T, renderer, sky, spatial, weather, camera } = look, u = sky.uniforms, cache = sky.cachedCloudDisplay;
    if (!cache) throw new Error('This check needs the Performance tier');
    const stats = cache.stats, dome = sky.domes[1], cloudScene = dome.parent, painter = makePainter(look, 192, 108);
    // How often are the live clouds drawn, and how often does the panorama move on? The first only
    // when they are needed, the second always: reflections are made from it.
    const draw = renderer.renderAsync, move = cache.update;
    let live = 0, moves = 0;
    renderer.renderAsync = function (scene, ...rest) { if (scene === cloudScene) live++; return draw.call(this, scene, ...rest); };
    cache.update = (...args) => { moves++; return move.apply(cache, args); };
    const go = async (frames, dt) => { live = moves = 0; await look.step(dt, frames); return { live, moves, frames }; };
    /** steps until `reached` holds for one stretch of frames; answers with the simulated seconds that took */
    const until = async (reached, dt, stretch, limit) => {
        const from = look.time;
        for (let i = 0; i < limit; i++) { if (reached(await go(stretch, dt))) return look.time - from; await new Promise((done) => setTimeout(done, 1)); }
        return null;
    };
    const allLive = (it) => it.live === it.frames, allPanorama = (it) => it.live === 0 && it.moves === it.frames;
    /** what the display shows beside the clouds drawn for this very moment */
    const compare = async () => {
        // (The display lays the ice behind by itself. The map of clear air is the last live frame's: a direct drawing must not start from it.)
        const ice = u.iceInDome.value, way = u.clearWay.value; u.iceInDome.value = 1; u.clearWay.value = 0;
        try { const direct = await painter.paint(cloudScene), shown = await painter.paint(spatial.proxy); return { apart: difference(direct, shown, 3).mean, alike: likeness(direct, shown, 3) }; }
        finally { u.iceInDome.value = ice; u.clearWay.value = way; }
    };
    try {
        await look.apply({ weather: 'fair', tod: 15, yaw: 200, pitch: 16 });
        list.add('a quiet sky is shown from the panorama', allPanorama(await go(3, 0.02)), { live, moves });
        for (const kind of ['stormfront', 'tornado']) {
            const name = kind === 'tornado' ? 'a tornado' : 'a storm line';
            weather.setWeather(kind);
            if (kind === 'stormfront') { weather.stormFront.clear(); weather.stormFront.start(camera, { distance: 5000 }); u.front.value.w = u.frontCalm.value = 1; }
            else { const d = camera.getWorldDirection(new T.Vector3()); weather.tornado.clear(); weather.tornado.spawn({ x: camera.position.x + d.x * 1300, z: camera.position.z + d.z * 1300, age: 60 }); }
            // (the first time its shader is built beside the running picture)
            const began = performance.now(), took = await until(allLive, 0.05, 6, 400);
            list.add(`${name} is drawn live`, took !== null && sky.needsLiveClouds, { simulatedSeconds: took, realSeconds: (performance.now() - began) / 1000 });
            const full = await go(look.lean ? 32 : 40, 0.05);          // the fade over takes a second and a half
            list.add(`${name}: the panorama goes on behind it`, allLive(full) && full.moves === full.frames, full);
            const during = await compare();
            list.add(`${name}: the display is the live picture`, during.apart < 0.03 && during.alike > 0.97, during);
            weather.stormFront.clear(); weather.tornado.clear(); weather.setWeather('fair');
            const left = look.time, back = await until(allPanorama, 0.3, 4, 120);
            list.add(`${name} gone, the panorama comes back`, back !== null && !sky.needsLiveClouds, { simulatedSeconds: back });
            list.add(`${name} gone, no picture of it is left`, stats.oldestTime > left, { oldestTakenSecondsAfterwards: stats.oldestTime - left });
            const after = await compare();
            list.add(`${name} gone, the panorama shows the sky of now`, after.apart < 0.12 && after.alike > 0.8, after);
        }
        return list.result;
    } finally { renderer.renderAsync = draw; cache.update = move; painter.dispose(); weather.stormFront.clear(); weather.tornado.clear(); }
})()
