// What water and metal reflect is the sky above them: the same clouds in the same place, as
// bright as the eye sees them. Looked up the way a smooth material does it, through the
// filtered environment. That is coarse on purpose, so whole regions are compared.
(async () => {
    const { makeList, makePainter, difference, likeness } = await import('/qa/contract-tools.mjs');
    const { makeReflectionEnvironment } = await import('/src/reflection_environment.js');
    const list = makeList(), { T, renderer, sky, camera } = look, bake = { width: 384, height: 192, assign: false }, environment = makeReflectionEnvironment(T, renderer);
    const painter = makePainter(look, 48, 27), quad = new T.QuadMesh(), rays = T.uniform(new T.Matrix4()), world = T.uniform(new T.Matrix4());
    let material = null; const quiet = [];
    /** mean of blocks of 6 x 3 pixels, bright parts held at 1.5 so that the sun's disc does not decide */
    const coarse = (data) => { const out = []; for (let y = 0; y < 27; y += 3) for (let x = 0; x < 48; x += 6) { const sum = [0, 0, 0, 0]; for (let j = 0; j < 3; j++) for (let i = 0; i < 6; i++) for (let c = 0; c < 4; c++) sum[c] += Math.min(1.5, data[((y + j) * 48 + x + i) * 4 + c]) / 18; out.push(...sum); } return out; };
    const { x, y, z } = camera.position;
    /** leaves out the blocks that reach below the horizon: a mirror shows the light of the land there, not a sky */
    const corner = new T.Vector3(), aloft = (blocks) => { const out = []; for (let k = 0, v = 0; v < 27; v += 3) for (let h = 0; h < 48; h += 6, k += 4) if ([h, h + 6].every((q) => corner.set(q / 24 - 1, 1 - (v + 3) / 13.5, 0.5).unproject(camera).sub(camera.position).normalize().y > 0.05)) out.push(...blocks.slice(k, k + 4)); return out; };
    try {
        for (const weather of ['fair', 'storm', 'fog']) {
            await look.apply({ weather, tod: 15, yaw: 90, pitch: 20 });
            // (lightning lights the clouds for a blink; it is kept out of what is reflected on purpose, or it would stay there for seconds)
            const def = look.weather.state.def, { lightning } = def; quiet.push(() => { def.lightning = lightning; }); def.lightning = 0; await look.step(0, 2);
            const map = environment.update(await sky.bakeEnv(renderer, bake));
            if (!material) {
                material = new T.NodeMaterial(); material.depthTest = material.depthWrite = material.toneMapped = false;
                const view = T.getViewPosition(T.screenUV, T.float(0.5), rays), ray = world.mul(T.vec4(T.normalize(view), 0)).xyz.normalize();
                material.fragmentNode = T.vec4(T.pmremTexture(map, ray, T.float(0.05)).rgb, 1); quad.material = material;
            }
            const seen = [], mirrored = [];
            for (const [ahead, up] of [[0, 35], [90, 35], [180, 35], [270, 35], [45, 62], [225, 18]]) {
                const a = ahead * Math.PI / 180, e = up * Math.PI / 180;
                camera.lookAt(x + Math.cos(a) * Math.cos(e), y + Math.sin(e), z + Math.sin(a) * Math.cos(e)); camera.updateMatrixWorld(true);
                rays.value.copy(camera.projectionMatrixInverse); world.value.copy(camera.matrixWorld);
                await look.step(0, 1);
                const back = await painter.paint(look.spatial.backgroundProxy), front = await painter.paint(look.spatial.proxy);
                seen.push(...aloft(coarse(back.map((v, i) => i % 4 === 3 ? 1 : v * (1 - front[i - i % 4 + 3]) + front[i]))));
                mirrored.push(...aloft(coarse(await painter.paint(quad))));
            }
            const apart = difference(seen, mirrored), mean = seen.reduce((s, v, i) => i % 4 === 3 ? s : s + v, 0) / (seen.length * 0.75), alike = likeness(seen, mirrored);
            list.add(`${weather}: as bright as the sky`, apart.mean / mean < 0.2, { apart: apart.mean, brightness: mean });
            // (fog is one grey: there is nothing to be alike in)
            if (weather !== 'fog') list.add(`${weather}: every cloud where it stands`, alike > 0.85, { alike });
            list.add(`${weather}: only finite light`, mirrored.every(Number.isFinite) && seen.every(Number.isFinite));
        }
        return list.result;
    } finally { for (const back of quiet) back(); material?.dispose(); environment.dispose(); painter.dispose(); }
})()
