// The sky and the land take their mist from one formula, so a hill fades into exactly the
// grey that stands behind it. A black wall well beyond the visibility has to vanish: the
// same picture with it and without it. Close by it has to be seen.
(async () => {
    const { makeList } = await import('/qa/contract-tools.mjs'), list = makeList(), { T, scene, camera } = look, { grab } = look.pictures(), { width, height } = look.renderer.domElement;
    const material = new T.MeshStandardNodeMaterial({ color: 0x000000, roughness: 1 }), wall = new T.Mesh(new T.BoxGeometry(1, 1, 1), material);
    wall.userData.noWet = true; wall.name = 'black wall'; scene.add(wall);
    const forward = new T.Vector3();
    /** How far up the picture the mist before the sky is whole, as a share of the height above its middle: rain lies on the ground
     *  a hundred metres thick, and what stands higher shows through its top like the sky behind it. */
    const whole = () => { const { thickness, top } = look.weather.mist.uniforms, up = Math.min(0.9, thickness.value * top.value / 4); return Math.min(0.045, up / Math.sqrt(1 - up * up) / (2 * Math.tan(camera.fov * Math.PI / 360))); };
    /** largest and mean difference the wall makes in the middle of the picture, in steps of 255 */
    const seen = async (metres, high = 0.045) => {
        camera.getWorldDirection(forward); forward.y = 0; forward.normalize();
        wall.position.copy(camera.position).addScaledVector(forward, metres); wall.scale.set(metres * 0.5, metres * 0.16, 1); wall.lookAt(camera.position.x, wall.position.y, camera.position.z);
        wall.visible = true; const a = await grab(0); wall.visible = false; const b = await grab(0);
        let most = 0, sum = 0, n = 0;
        // above the horizon and inside the wall
        for (let y = Math.round(height * (0.5 - high)); y < height * 0.49; y++) for (let x = Math.round(width * 0.42); x < width * 0.58; x++) {
            const i = (y * width + x) * 4, d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
            most = Math.max(most, d); sum += d; n++;
        }
        return { metres: Math.round(metres), most, mean: sum / n };
    };
    try {
        for (const weather of look.kind === 'earth' ? ['fog', 'rain', 'snow', 'blizzard', 'sandstorm'] : ['fog', 'rain']) {
            await look.apply({ weather, tod: 11, yaw: 110, pitch: 0 });
            if (weather === 'sandstorm') await look.step(0.5, look.lean ? 60 : 120);     // its wall has to arrive first
            const visibility = look.weather.mist.visibility, far = await seen(visibility * 3, whole()), near = await seen(visibility * 0.15);
            list.add(`${weather}: beyond the visibility land and sky are one grey`, far.mean < 1.5 && far.most <= 6, { visibility: Math.round(visibility), ...far });
            list.add(`${weather}: close by the wall stands out`, near.mean > 6, near);
        }
        return list.result;
    } finally { scene.remove(wall); wall.geometry.dispose(); material.dispose(); }
})()
