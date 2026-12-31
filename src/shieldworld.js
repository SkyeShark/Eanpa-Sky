// Red Giant Shieldworld skybox: procedural red giant riding the sun, hex
// radiation shield, destroyed moon in a stream of its own rubble. Faithful
// port of the vista's frame block (moon arc, extinction, night lighting),
// minus the offline camera/weather machinery.
import { makeLazyWeatherAttachment } from './weathersky.js';
import { layEvenLight } from './even_light.js';

const MOON_RADIUS = 3000;          // metres: some 11 degrees across. Its orbit has decayed, or the tides could not have torn it

function disposeObject(root) {
    const geometries = new Set(), materials = new Set();
    root?.traverse?.((o) => {
        if (o.geometry) geometries.add(o.geometry);
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) if (m) materials.add(m);
    });
    for (const g of geometries) g.dispose?.();
    for (const m of materials) m.dispose?.();
}

export async function makeShieldworld({
    THREE,
    scene,
    camera,
    sun,
    hemi,
    loadEngine,
    quality,
    hours,
    cloudPreset = 'cumulus',
    weatherState = 'none',
    weatherOptions = {},
}) {
    await loadEngine('sky_system.js');
    await loadEngine('redgiant.js');
    const { makeShatteredMoon } = await import('../engine/shattered_moon.js');

    const rg = await globalThis.makeRedGiant({ opts: { shield: true } });

    let moonSys = null;
    let moon = null;
    let sky = null;
    let rgSys = null;
    let evenLight = 0;
    let weatherAttachment = null;
    let disposed = false;
    const disposeShieldworld = () => {
        if (disposed) return;
        disposed = true;
        weatherAttachment?.dispose();
        if (moon) scene.remove(moon);
        if (rgSys?.shield) scene.remove(rgSys.shield);
        disposeObject(moon);
        moonSys?.disposeTextures?.();
        disposeObject(rgSys?.shield);
        sky?.dispose?.();
        if (globalThis._sky === sky) globalThis._sky = null;
        if (globalThis._asteroidMoon === moon) globalThis._asteroidMoon = null;
        if (globalThis._moonSys === moonSys) globalThis._moonSys = null;
        globalThis._shieldworldMoonStats = null;
    };

    try {

    // The destroyed moon. Its layer has a depth buffer of its own and is faded as a whole, so night comes
    // and goes without a jump.
    moonSys = await makeShatteredMoon(THREE, { loadTexture: globalThis.loadImageTexture });
    moon = moonSys.group;
    moon.scale.setScalar(MOON_RADIUS);
    const moonFade = THREE.uniform(0);
    // (behind the shield, -99, and the clouds, -98)
    moon.traverse((o) => { if (o.isMesh) { o.renderOrder = -99.5; o.userData.noCloudShadow = true; } });
    moon.userData.nightFade = moonFade;
    moon.visible = false;
    scene.add(moon);
    globalThis._asteroidMoon = moon;
    globalThis._moonSys = moonSys;

    const stars = await globalThis.loadImageTexture('./assets/starmap_tycho_4k.jpg', { srgb: true });
    sky = await globalThis.makeSkySystem({
        scene,
        textures: { stars },
        opts: {
            hours, clouds: cloudPreset,
            celestial: rg.celestial,
            paletteTint: rg.paletteTint,
            cloudPhaseSoften: 0.35,        // a star this wide does not burn out the rims of clouds
            moonLightColor: [1.0, 0.62, 0.35],
            lensUnderGrey: 2,          // the red giant leaves a storm about half the light it has on Earth
            skySamples: quality.skySamples,
            cloudDisplayCapture: quality.cloudDisplayCapture,
            cloudShadowResolution: quality.cloudShadowResolution,
        },
    });
    globalThis._sky = sky;
    // The sky's sun is where the light comes from: the middle of what is still to be seen of the
    // star. So its evening lasts until the last of it has set. The star itself stands at `starDir`.
    const starDir = new THREE.Vector3(), lightDir = new THREE.Vector3(), skylight = new THREE.Vector3(), lit = new THREE.Vector3(), night = () => Math.max(0, Math.min(1, (0.06 - sky.sunDir.y) / 0.24));
    const placeStar = () => {
        starDir.copy(sky.sunDir);
        sky.setSun(Math.atan2(starDir.z, starDir.x), rg.lightHeight(Math.asin(Math.max(-1, Math.min(1, starDir.y)))));
        lightDir.copy(sky.sunDir);
    };
    // By night the brightest thing above the clouds is the shield. Its light lies on their tops; under a
    // closed deck it is all there is, and more of it is let through, or a storm at night would be black.
    const closed = () => 1 - Math.max(0, Math.min(1, sky.uniforms.celestialVisibility.value));
    const lightClouds = () => {
        const light = sky.uniforms.cloudAmbSky.value;
        if (!light.equals(lit)) skylight.copy(light);          // (the sky has set it anew)
        lit.copy(light.copy(skylight).addScaledVector(rg._uShieldColor.value, night() * (0.030 + 0.24 * closed())));
    };
    rgSys = rg.attach({ scene, sky });
    placeStar();
    rg.direction = starDir;
    // (nothing of the moon is nearer than that: from the player's near plane its depths would be too coarse)
    sky.depthLayers = [{objects:[moon],renderOrder:-99.5,opacity:moonFade,near:9000,air:sky.tslSkyGradient}];
    rgSys?.shield?.traverse?.((o) => {
        if (!o.isMesh) return;
        o.userData.noWet = true;
        o.userData.noCloudShadow = true;
    });
    sky.wrapCloudShadows?.(scene);

    // faint diffuse night fills: the light of the shield + orange
    // moonlight when the cluster is up (pure diffuse — no fake speculars).
    // Bluer than the shield looks: its full cyan would turn all sand and wood green.
    // (Both lie in the sky's light and are no lights of the scene: see even_light.js.)
    const nightColor = new THREE.Color(0.24, 0.43, 1.0);
    // This moon reflects the red giant, not an Earth-like cool key. Its
    // bounced scene light stays amber-brown even after the giant sets.
    const moonColor = new THREE.Color(0xd06a3c);
    const hemiCyan = new THREE.Color(0.27, 0.56, 1.0);
    let curHours = hours;
    const debris = new THREE.Vector3();

    weatherAttachment = await makeLazyWeatherAttachment({
        scene,
        camera,
        sky,
        sun,
        hemi,
        loadEngine,
        quality,
        baseCloudPreset: cloudPreset,
        initialWeatherState: weatherState,
        weatherOptions,
    });

    return {
        sky,
        supportsWeather: true,
        weatherTransitionSeconds: weatherAttachment.weatherTransitionSeconds,
        setTime(h) { curHours = h; sky.setTime(h); placeStar(); },
        setCloudPreset(name, onTransitionStart) {
            return weatherAttachment.setCloudPreset(name, onTransitionStart);
        },
        setWeather(state, onTransitionStart) {
            return weatherAttachment.setWeather(state, onTransitionStart);
        },
        preloadWeather(){return weatherAttachment.preloadWeather();},
        // (and the moon: by day it is hidden, and its shaders would be built as it comes up)
        weatherWarmupObjects(){return [moon,...weatherAttachment.weatherWarmupObjects()];},
        update(t) {
            // moon rides its celestial arc OUTSIDE the 21k shield at every
            // point; rises 22.3h, transits in 6.2h
            const th = (((curHours - 22.3) + 24) % 24) / 6.2 * Math.PI;
            moon.position.set(Math.cos(th) * 34000, Math.sin(th) * 22000 + 2000, -12000);
            if (!lightDir.equals(sky.sunDir)) placeStar();      // (somebody set the sky's clock)
            sky.setMoonDirection(moon.position);

            sky.update(t, camera);
            weatherAttachment.update(t);
            lightClouds();
            // (while it is up, pieces of the moon burn up on the shield)
            rg.debris = moon.visible ? debris.copy(moon.position).normalize() : null;
            rg.update(t);

            // per-frame engine light model + shieldworld night specifics
            sky.applyToLights({ sun, hemi, fog: scene.fog });
            const nightK = night();
            hemi.color.lerp(hemiCyan, nightK * 0.8);
            hemi.intensity = Math.max(hemi.intensity, 0.75 * nightK);      // (the shield hangs above: most of its light comes from there)
            // The air before far land carries the shield's light too, or hills would stand black before lit clouds.
            if (scene.fog?.color) {
                const { r, g, b } = scene.fog.color, k = nightK * (0.010 + 0.045 * closed() * (sky.farShare ?? 1));
                scene.fog.color.setRGB(r + 0.70 * k, g + 0.95 * k, b + 1.05 * k);
            }
            // (a hit on the shield lights the land for a blink)
            const shieldLight = 0.32 * nightK * (1 + 0.8 * closed() + 0.5 * rg.flash * (1 - closed()));
            const moonUpK = Math.max(0, Math.min(1, moon.position.y / 16000)) * nightK;
            // Lattice glow washes the milky way and lifts the sky floor.  Base
            // this on the current time-of-day palette every frame: multiplying
            // the live uniform here compounded the dimming to zero and could
            // not recover until setTime() happened to run again.
            if (sky.uniforms.starFade) {
                sky.uniforms.starFade.value = (sky.state.palette?.star ?? 0) * (1 - 0.85 * nightK);
            }
            if (sky.uniforms.skyGlow) sky.uniforms.skyGlow.value.setRGB(0.29, 0.73, 1.0).multiplyScalar(0.014 * nightK);

            // Moon lighting: star direction/spectrum and atmospheric extinction
            // pins visibility above the lattice's horizon-fade band
            const mu = moonSys.uniforms;
            mu.sunDir.value.copy(starDir).normalize();
            // The moon receives the star's spectrum even while the observer
            // is on the planet's night side. The local twilight palette is
            // atmospheric attenuation at the observer, not at the moon.
            mu.sunCol.value.setRGB(1.0, 0.58, 0.32);
            globalThis._shieldworldMoonStats = {
                kind: 'rocky-shattered-moon',
                visibility: 'night-only-elevation-gated',
                reflectedKey: 'red-giant-warm-amber-brown',
                sceneMoonlight: '#d06a3c',
                keyColor: mu.sunCol.value.toArray(),
            };
            const mp = moon.position;
            const elev = mp.y / Math.max(mp.length(), 1);
            const ext = Math.max(0, Math.min(1, (elev - 0.36) / 0.14));
            const extEase = ext * ext * (3 - 2 * ext);
            const nightEase = nightK * nightK * (3 - 2 * nightK);
            const visibility = nightEase * extEase;
            moonFade.value = visibility;
            moon.visible = visibility > 0.001;
            mu.gain.value = 2.0 * extEase;
            // (its pieces go on with the hours of the day too, counted from when it stands highest: so the day begins anew while it is down)
            if (moon.visible) moonSys.update(t, camera, undefined, (curHours - 25.4 + 60) % 24 - 12);
            // Apply the live weather attenuation after the wrapper restores
            // red-giant/shield-specific lighting, so neither update silently
            // overwrites the other.
            weatherAttachment.applyLightDim();
            if (hemi) evenLight = layEvenLight(hemi, [nightColor, shieldLight], [moonColor, 0.22 * moonUpK]);
        },
        /** how bright the light of shield and moon is that lies in the sky's light since the last frame (the lamps of a scene go by the sky's own) */
        get evenLight() { return evenLight; },
        dispose: disposeShieldworld,
    };
    } catch (error) {
        // The moon is attached before the starmap, sky, and shield finish.
        // Retire every completed stage if a later asset or constructor fails.
        disposeShieldworld();
        throw error;
    }
}
