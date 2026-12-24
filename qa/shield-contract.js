// Shieldworld's lattice hangs above the clouds. It is hidden by a cloud exactly where that
// cloud stands, and never shaded by the map of the shadows on the ground: that one follows
// the sun and not the eye, and would leave dark patches beside the clouds.
(async () => {
    const { makeList, makeCamera, makePainter, difference } = await import('/qa/contract-tools.mjs');
    const list = makeList(), { sky, scene } = look, u = sky.uniforms, shield = scene.getObjectByName('planet_shield');
    if (!shield) throw new Error('This check needs Shieldworld');
    const painter = makePainter(look, 192, 108), camera = makeCamera(look), strength = u.cloudShadowStrength.value;
    const upper = (data, of) => { let sum = 0, n = 0, most = 0; for (let i = 0; i < data.length * 0.45; i += 4) { const v = of(i); sum += v; most = Math.max(most, v); n++; } return { mean: sum / n, most }; };
    try {
        await look.apply({ weather: 'fair', tod: 11, yaw: 120, pitch: 34 });
        await sky.prepareCloudShadows(look.renderer, look.camera, true);
        u.cloudShadowStrength.value = 1; const shaded = await painter.paint(shield);
        u.cloudShadowStrength.value = 0; const plain = await painter.paint(shield);
        u.cloudShadowStrength.value = strength;
        const light = upper(plain, (i) => plain[i + 1]);
        list.add('the lattice can be seen', light.most > 0.001 && [...plain].every(Number.isFinite), light);
        list.add('cloud shadows do not touch it', difference(shaded, plain).most === 0, difference(shaded, plain));
        // The same moment with and without the lattice: its light arrives between the clouds and not through them.
        const difference255 = async () => { shield.visible = true; const a = await camera.take(); shield.visible = false; const b = await camera.take(); shield.visible = true; return upper(a, (i) => Math.abs(a[i + 1] - b[i + 1])); };
        const open = await difference255();
        await look.apply({ weather: 'storm', tod: 11, yaw: 120, pitch: 34 });
        const closed = await difference255();
        list.add('it shines between separate clouds', open.most >= 2, open);
        list.add('a closed deck hides it', closed.most <= 1, closed);
        return list.result;
    } finally { u.cloudShadowStrength.value = strength; shield.visible = true; painter.dispose(); }
})()
