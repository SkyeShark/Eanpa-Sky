// Shadows on the ground belong to the clouds in the sky. For a square of ground points: the
// light that the shadow map lets through, beside the light that the visible clouds let
// through on the way to the sun. Also with a storm line and a tornado in the same sky:
// all three write their own part of the clouds.
(async () => {
    const { makeList } = await import('/qa/contract-tools.mjs'), list = makeList(), { sky, weather, camera, T } = look, u = sky.uniforms;
    const compare = async (name, ok, size = 160, extent = 4096) => { const it = await look.shadowCheck(size, extent); list.add(name, ok(it), it); return it; };
    const agrees = (it) => it.agreement > 0.95 && it.meanDifference < 0.05 && it.clearlyWrong < 0.03;
    await look.apply({ weather: 'fair', tod: 11, yaw: 75, pitch: 14 });
    await compare('separate clouds, high sun', agrees);
    await look.apply({ weather: 'fair', tod: 16.5, yaw: 75, pitch: 14 });
    await compare('separate clouds, low sun', agrees);
    if (look.kind !== 'earth') return list.result;
    // A storm line whose shade has reached a part of the land around (its anvil hangs ten kilometres ahead of it) ...
    await look.apply({ weather: 'stormfront', tod: 13, yaw: 75, pitch: 14 });
    weather.stormFront.clear(); weather.stormFront.start(camera, { distance: 7000 });
    u.front.value.w = u.frontCalm.value = 1;
    await look.step(0.05, 2);
    const line = await compare('the shadow of a storm line', (it) => it.meanDifference < 0.08 && it.clearlyWrong < 0.05, 160, 5600);        // (the map ends at 6 km)
    list.add('the storm takes the light and the open sky keeps it', line.lightThroughShadowMap > 0.1 && line.lightThroughShadowMap < 0.95, { light: line.lightThroughShadowMap });
    // ... and a tornado at its foot. (It hangs from a storm of its own, which shades the rest of that land.)
    const d = camera.getWorldDirection(new T.Vector3());
    weather.tornado.clear(); weather.tornado.spawn({ x: camera.position.x + d.x * 1600, z: camera.position.z + d.z * 1600, radius: 22, age: 60 });
    await look.step(0.05, 2);
    list.add('storm line and tornado stand together', weather.stormFront.active && weather.tornado.position?.strength > 0.5 && sky.needsLiveClouds,
        { line: weather.stormFront.distance, strength: weather.tornado.position?.strength });
    await compare('their shadows, with those of the small clouds', (it) => it.meanDifference < 0.08 && it.clearlyWrong < 0.05, 160, 5600);
    // The map's own strength switch is what a host turns off; the clouds stay.
    const strength = u.cloudShadowStrength.value; u.cloudShadowStrength.value = 0;
    const off = await look.shadowCheck(32, 4096); u.cloudShadowStrength.value = strength;
    list.add('without strength no shadow falls', off.lightThroughShadowMap === 1, { light: off.lightThroughShadowMap });
    weather.tornado.clear(); weather.stormFront.clear();
    return list.result;
})()
