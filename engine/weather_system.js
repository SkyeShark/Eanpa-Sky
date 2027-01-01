// weather_system.js — weather layer composing with the eidoverse sky system
// (v2, redesigned after lookdev review of v1).
//
// Replaces the old screenspace rain pass the way sky_system replaced the
// old screenspace clouds. v2 fixes the three v1 sins:
//   · SKY COUPLING: weather greys/darkens the live TOD palette every frame
//     (storms stay stormy through a day cycle), authors visible cloud form via
//     cloudRadiance, and keeps rain/shafts/Ring response on cloudDim.
//   · WORLD-ANCHORED RAIN: streak positions are tiled in WORLD space around
//     the camera (mod-wrap), so the field stands still while the camera moves
//     through it; billboards use the camera-right uniform (no overhead flip).
//   · WATER-LOOK STREAKS: bright-core/soft-edge cross profile, sun-forward
//     glint (backlit rain lights up), per-state length/speed/tilt/dashing.
// Plus deterministic LIGHTNING (separated storm events with bounded
// return-stroke clusters, no runtime RNG).
//
//   await loadEngine('sky_system.js') first, then:
//   const weather = await makeWeatherSystem({ scene, sky });
//   weather.wrapScene();                  // wetness on existing materials
//   weather.setWeather('storm', 1.0);     // see WEATHER table below
//   // per frame: weather.update(t, camera)
//
// States (these are whole dialed-in looks — pick one, don't rebuild it):
//   clear · fair · sunshower · overcast · rain · storm (great-plains
//   towering deck + lightning) · cyclone (sealed canopy sheet) ·
//   darkstorm (near-black green-cast sky, heavy lightning) · tornado (a
//   supercell's turning base with a funnel under it) · fog · lightsnow · snow · blizzard ·
//   sandstorm.
// Retired: 'drizzle' and 'hurricane' (pre-Eanpa stubs) and 'noreaster'
// (renamed) — all still accepted as legacy aliases, see LEGACY_STATES.
//
// COLOUR OVERRIDES layer ON TOP of the chosen state; they retint a dialed-in
// look and never replace it. Pass in opts, or set later via setColors():
//   rainColor    [r,g,b]  precipitation streaks + splashes
//   cloudColor   [r,g,b]  cloud body tint
//   sunColor     [r,g,b]  the star's light + disc
//   shieldColor  [r,g,b]  red giant shieldworld's hex shield
// Omit any of them to keep the state's authored colour.
import { makeRainSurfaceField } from './rain_surface_field.js';
import { makeWeatherListener } from './weather_listener.js';
import { makeRainAccumulationField } from './rain_accumulation_field.js';
import { makeImpactSmoke } from './impact_smoke.js';
import { sharedGroundMist } from './ground_mist.js';
import { makeWind } from './wind.js';
import { makeGroundDrift } from './ground_drift.js';
import { makeDustPass, makeTornadoPass } from './column_pass.js';
import { makeFunnel, makeFunnelUniforms } from './funnel.js';
import { makeStormFront } from './storm_front.js';
import { makeDustDevils, makeTornadoKeeper } from './vortex_keeper.js';
import { makeDustFront } from './dust_front.js';
import { makeSnow } from './snow.js';
import { makeSnowPaint } from './snow_paint.js';

(function () {
    const T3 = globalThis.THREE;
    const {
        uniform, Fn, vec2, vec3, vec4, float, instanceIndex, positionLocal,
        uv, fract, floor, mix, clamp, smoothstep, dot, normalize, max, min,
        pow, sqrt, abs, exp, sin, cos, length, cameraPosition, normalWorldGeometry, positionWorld,
        materialColor, materialRoughness, materialMetalness,
    } = T3;
    const atan2w = T3.atan2 || T3.atan;
    const V = (x, y, z) => new T3.Vector3(x, y, z);
    // (Shader functions of their own: every material calls them two dozen times, and written
    // out each time they made up a third of its text. They may read nothing but their inputs.)
    const at2 = (name, body) => Fn(body).setLayout({ name, type: 'float', inputs: [{ name: 'p', type: 'vec2' }] });
    const hash2 = at2('weatherHash', ([p]) => {
        const a = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
        const b = a.add(dot(a, vec3(a.y, a.z, a.x).add(33.33))).toVar();
        return fract(b.x.add(b.y).mul(b.z));
    });
    const vnoise2 = at2('weatherNoise', ([p]) => {
        const i = floor(p).toVar(), f = fract(p).toVar();
        const sm = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10)).toVar(); // quintic: C2, no lattice creases
        const a = hash2(i), b = hash2(i.add(vec2(1, 0)));
        const c = hash2(i.add(vec2(0, 1))), d = hash2(i.add(vec2(1, 1)));
        return mix(mix(a, b, sm.x), mix(c, d, sm.x), sm.y);
    });

    // Lightning color is selected from the event seed rather than runtime RNG.
    // A captured event therefore reproduces the same bolt, scene light,
    // rain response, cloud glow, impact color, and audit result on every load.
    const jsHash = (n) => {
        const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
        return x - Math.floor(x);
    };
    const LIGHTNING_STYLES = Object.freeze({
        white: Object.freeze({ hex: 0xf2f6ff }),
        blue: Object.freeze({ hex: 0x5d9dff }),
        purple: Object.freeze({ hex: 0xb26cff }),
        red: Object.freeze({ hex: 0xff4438 }),
        green: Object.freeze({ hex: 0x54ff8a }),
    });
    const LIGHTNING_PALETTES = Object.freeze({
        standard: Object.freeze([
            Object.freeze(['white', 0.52]),
            Object.freeze(['blue', 0.44]),
            Object.freeze(['purple', 0.04]),
        ]),
        darkstorm: Object.freeze([
            Object.freeze(['white', 0.40]),
            Object.freeze(['blue', 0.36]),
            Object.freeze(['purple', 0.16]),
            Object.freeze(['red', 0.04]),
            Object.freeze(['green', 0.04]),
        ]),
    });
    const lightningStyleKeyAt = (interval, paletteName = 'standard') => {
        const palette = LIGHTNING_PALETTES[paletteName] ?? LIGHTNING_PALETTES.standard;
        const sample = jsHash(interval * 23.17 + 91.3);
        let cumulative = 0;
        for (const [key, weight] of palette) {
            cumulative += weight;
            if (sample < cumulative) return key;
        }
        return palette.at(-1)[0];
    };
    // A lightning *event* is separated from the next event by seconds of real
    // storm darkness. The fast pulses inside one event are return strokes on
    // the same channel, not new strikes. Keeping these as pure deterministic
    // helpers makes cadence reproducible and directly auditable.
    const LIGHTNING_CADENCE = Object.freeze({
        standard: Object.freeze({
            referenceLevel: 0.30,
            minGapSeconds: 16,
            maxGapSeconds: 38,
            maxStrokes: 2,
            clusterThresholds: Object.freeze([0.72]),
            strokeGapMinSeconds: 0.085,
            strokeGapMaxSeconds: 0.19,
        }),
        darkstorm: Object.freeze({
            referenceLevel: 0.85,
            initialGapMinSeconds: 6,
            initialGapMaxSeconds: 9,
            minGapSeconds: 12,
            maxGapSeconds: 28,
            maxStrokes: 2,
            clusterThresholds: Object.freeze([0.68]),
            strokeGapMinSeconds: 0.075,
            strokeGapMaxSeconds: 0.17,
            firstLocalCandidateWithinEvents: 1,
            maxRemoteEventsBetweenLocalCandidates: 6,
        }),
    });
    const lightningCadenceFor = (paletteName = 'standard') => (
        LIGHTNING_CADENCE[paletteName] ?? LIGHTNING_CADENCE.standard
    );
    // GAP SCALE — the cadence above is authored for a realtime world you stand
    // around in, where 16-38 s of dark between strikes is the point.
    //
    // The realtime browser default is 1.0, the authored spacing. Compressing it
    // makes the storm restless and multiplies how often every per-strike path
    // runs. Non-realtime callers can request another cadence explicitly.
    //
    // Override either way with makeWeatherSystem({ opts: { lightningGapScale } }).
    const lightningEventGapAt = (
        eventIndex, paletteName = 'standard', level = 1, gapScale = 1,
    ) => {
        const cadence = lightningCadenceFor(paletteName);
        const safeLevel = Math.max(0.01, Math.min(1, Number(level) || 0));
        // Less electrical weather stretches the same natural base range. It
        // can never make events closer than the authored minimum.
        const rarityScale = Math.max(
            1,
            Math.min(2.75, Math.sqrt(cadence.referenceLevel / safeLevel)),
        );
        const spread = cadence.maxGapSeconds - cadence.minGapSeconds;
        return (cadence.minGapSeconds
            + jsHash(eventIndex * 47.17 + 19.73) * spread)
            * rarityScale * gapScale;
    };
    const lightningInitialEventGapAt = (
        eventIndex, paletteName = 'standard', level = 1, gapScale = 1,
    ) => {
        const cadence = lightningCadenceFor(paletteName);
        if (!Number.isFinite(cadence.initialGapMinSeconds)
            || !Number.isFinite(cadence.initialGapMaxSeconds)) {
            return lightningEventGapAt(eventIndex, paletteName, level, gapScale);
        }
        return (cadence.initialGapMinSeconds
            + jsHash(eventIndex * 53.71 + 41.9)
                * (cadence.initialGapMaxSeconds - cadence.initialGapMinSeconds))
            * gapScale;
    };
    const lightningStrokePlanAt = (eventIndex, paletteName = 'standard') => {
        const cadence = lightningCadenceFor(paletteName);
        const clusterSample = jsHash(eventIndex * 61.31 + 7.91);
        let count = 1;
        for (const threshold of cadence.clusterThresholds) {
            if (clusterSample >= threshold) count++;
        }
        count = Math.max(1, Math.min(cadence.maxStrokes, count));
        const offsets = [0];
        const amplitudes = [0.78 + jsHash(eventIndex * 67.9 + 5.3) * 0.22];
        for (let stroke = 1; stroke < count; stroke++) {
            const gapMix = jsHash(eventIndex * 71.7 + stroke * 13.1 + 11.9);
            offsets.push(offsets.at(-1)
                + cadence.strokeGapMinSeconds
                + gapMix * (cadence.strokeGapMaxSeconds - cadence.strokeGapMinSeconds));
            amplitudes.push(0.42 + jsHash(eventIndex * 73.3 + stroke * 17.7 + 3.1) * 0.38);
        }
        return {
            count,
            offsets,
            amplitudes,
            // Long enough for the channel afterglow envelope below to decay
            // fully; the scene flash itself is ~1e-9 by this point.
            durationSeconds: offsets.at(-1) + 0.85,
        };
    };
    // Every return stroke flares up and dies away, so much of it a second. The light on the scene is gone within a tenth of
    // a second; the glowing channel stays some half a second, as the eye keeps it. The cloud and the air around the channel
    // are lit by it as long as it glows, or it would hang there like a wire.
    const strokesAt = (rate) => (elapsedSeconds, plan) => {
        if (!plan || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) return 0;
        let light = 0;
        for (let stroke = 0; stroke < plan.count; stroke++) {
            const age = elapsedSeconds - plan.offsets[stroke];
            if (age >= 0) light += Math.exp(-age * rate) * plan.amplitudes[stroke];
        }
        return Math.max(0, Math.min(1, Number.isFinite(light) ? light : 0));
    };
    const lightningFlashAt = strokesAt(25), lightningChannelAt = strokesAt(6.5), lightningCloudAt = strokesAt(10);
    const lightningLocalCandidateAt = (
        eventIndex,
        chance,
        {
            paletteName = 'standard',
            entryEventCount = 0,
            remoteEventsSinceLocal = 0,
            hasLocalStrike = false,
        } = {},
    ) => {
        const randomCandidate = jsHash(eventIndex * 101.9 + 43.7)
            < Math.max(0, Math.min(1, chance));
        if (paletteName !== 'darkstorm') return randomCandidate;
        const cadence = LIGHTNING_CADENCE.darkstorm;
        const entryGuarantee = !hasLocalStrike
            && entryEventCount >= cadence.firstLocalCandidateWithinEvents;
        const remoteRunGuarantee = remoteEventsSinceLocal
            >= cadence.maxRemoteEventsBetweenLocalCandidates;
        return randomCandidate || entryGuarantee || remoteRunGuarantee;
    };
    globalThis.EANPA_LIGHTNING_PROFILE = Object.freeze({
        styles: LIGHTNING_STYLES,
        palettes: LIGHTNING_PALETTES,
        styleKeyAt: lightningStyleKeyAt,
        cadence: LIGHTNING_CADENCE,
        eventGapAt: lightningEventGapAt,
        initialEventGapAt: lightningInitialEventGapAt,
        strokePlanAt: lightningStrokePlanAt,
        flashAt: lightningFlashAt,
        localCandidateAt: lightningLocalCandidateAt,
    });

    //           clouds     overrides                                              sunDim grey dark greyTint           rain  wet  windK len  fall dash lightning
    // Retired state names, mapped to the nearest surviving look so an older
    // scene still renders instead of throwing. 'drizzle' and 'hurricane' were
    // eidoverse's own pre-Eanpa stubs and never existed in the Eanpa engine —
    // keeping them alongside the ported set left the list reading as two
    // different weather vocabularies bolted together (a light-rain state the
    // engine had no look for, and a second severe state doing cyclone's job).
    const LEGACY_STATES = {
        noreaster: 'cyclone',   // renamed during the Eanpa port
        hurricane: 'cyclone',   // retired stub — cyclone is the severe state
        drizzle:   'rain',      // retired stub — use rain at a low k
    };

    const WEATHER = {
        clear:     { clouds: 'clear',   over: {},                                                 sunDim: 1.00, grey: 0.00, dark: 1.00, greyTint: [1, 1, 1],        visibility: Infinity, mistTop: 400, hazeDist: 38000, rain: 0.00, wet: 0.00, windK: 0.0, len: 0.30, fall: 1.0, dash: 0.0, lightning: 0.00 },
        sunshower: { clouds: 'cumulus', over: { largeT: 0.34, largeA: 3.0, finalMul: 0.24, start: 1050, height: 1250, cellScale: 0.55, relief: 40 }, sunDim: 0.92, grey: 0.05, dark: 1.00, greyTint: [1, 1, 1], visibility: 40000, mistTop: 260, hazeDist: 30000, rain: 0.45, wet: 0.55, windK: 0.5, len: 0.42, fall: 0.9, dash: 0.0, lightning: 0.00, cellLo: 0.85, cellHi: 1.25 },
        fair:      { clouds: 'cumulus', over: { largeT: 0.47, largeA: 3.4, finalMul: 0.24, start: 1250, height: 620 }, sunDim: 0.88, grey: 0.15, dark: 1.00, greyTint: [1, 1, 1], visibility: Infinity, mistTop: 400, hazeDist: 38000, rain: 0.00, wet: 0.00, windK: 0.5, len: 0.3, fall: 1.0, dash: 0.0, lightning: 0.00 },
        overcast:  { clouds: 'stratus', lens: 0.8, far: 0.49, over: { largeT: -0.05, largeA: 2.6, weatherT: 0.10, finalMul: 0.18, start: 950, height: 680, wScale: 0.8, relief: 170, rollK: 1.0 }, sunDim: 0.45, cloudRadiance: 1.00, grey: 0.62, dark: 1.00, greyTint: [1, 1, 1], visibility: 20000, mistTop: 200, hazeDist: 26000, rain: 0.00, virga: 0.45, wet: 0.15, windK: 0.4, len: 0.3, fall: 1.0, dash: 0.0, lightning: 0.00, horMul: 1.00, under: 0.52, cellLo: 0.5, cellHi: 0.9, celestialVisibility: 0.30 },
        rain:      { clouds: 'stratus', lens: 1.3, far: 0.38, over: { largeT: -0.06, largeA: 2.8, weatherT: 0.05, finalMul: 0.16, start: 650, height: 1000, wScale: 0.7, relief: 190, edge: 38, foldK: 0.70, scudK: 0.70, rollK: 0.8 }, sunDim: 0.30, cloudRadiance: 1.00, grey: 0.78, dark: 0.95, greyTint: [1, 1, 1], visibility: 4300, mistTop: 130, hazeDist: 15000, rain: 0.70, wet: 0.85, windK: 1.0, len: 0.5, fall: 1.0, dash: 0.0, lightning: 0.00, horMul: 1.00, under: 0.42, cellLo: 0.5, cellHi: 0.85, celestialVisibility: 0.15 },
        storm:     { clouds: 'cumulus', lens: 1.25, far: 0.225, farFall: 3, over: { largeT: 0.05, largeA: 3.0, weatherT: 0.10, finalMul: 0.22, start: 780, height: 2600, cellK: 0, relief: 260, edge: 38, foldK: 0.70, scudK: 0.90, rollK: 1.0 }, sunDim: 0.18, cloudRadiance: 1.00, grey: 0.72, dark: 1.15, greyTint: [1, 1, 1], visibility: 9800, mistTop: 120, mistShade: 3000, mistShadeLight: 0.45, hazeDist: 20000, rain: 1.00, wet: 1.00, windK: 2.2, len: 0.62, fall: 1.2, dash: 0.0, lightning: 0.30, lightningPalette: 'standard', localStrikeChance: 0.018, horMul: 1.00, under: 0.42, cellLo: 0.35, cellHi: 0.75, distant: 0.5, celestialVisibility: 0.10 },
        // Cyclone's upper sheet uses moderate anisotropy: the old
        // [0.14, 0.15, 3.30] stretch drew 20:1 straight streaks instead of
        // wind-torn cloud masses.
        cyclone:   { clouds: 'stratus', lens: 1.25, far: 0.44, over: { largeT: -0.20, largeA: 3.0, weatherT: 0.05, finalMul: 0.20, start: 440, height: 1600, wScale: 1.0, relief: 300, edge: 44, foldK: 0.70, scudK: 1.00, rollK: 0.9 }, sunDim: 0.10, cloudRadiance: 1.00, grey: 0.85, dark: 0.62, greyTint: [0.92, 0.97, 1.06], visibility: 2300, mistTop: 120, hazeDist: 9000, rain: 1.00, wet: 1.00, windK: 6.5, len: 0.8, fall: 1.6, dash: 0.0, lightning: 0.05, lightningPalette: 'standard', localStrikeChance: 0.010, horMul: 0.90, under: 0.47, cellLo: 0.10, cellHi: 0.35, dense: 1.0, distant: 0.15, celestialVisibility: 0.06 },
        // ~19.3 km cumulonimbus system represented by its only visible part:
        // a shallow sealed 3D underside plus a running ordinary volumetric
        // underlayer, with the dark-tinted canopy sheet as the textured cloud
        // ceiling visible in the gaps between the low masses. Direct
        // sun/celestial input reaches exact zero; low skylight and lightning
        // remain, and rain has its own full-coverage gate below the canopy.
        // Settled Dark Storm keeps the ordinary volumetric marcher running as
        // a dense hole-free underlayer beneath the sealed canopy: the canopy
        // blots out the sky while the 3D cumulus mass gives the underside its
        // visible layering (the look of the mid Nor'easter transition, before
        // clear holes open between the volume clouds).
        // A supercell: one dark, turning base with the funnel under it. It ends
        // beyond the tornado, so open, bright sky stands behind the funnel.
        tornado:   { clouds: 'cumulus', far: 0.42, lens: 1.25, over: { largeT: 0.27, largeA: 4.0, weatherT: 0.10, finalMul: 0.26, start: 820, height: 3800, cellK: 0, relief: 260, edge: 36, foldK: 0.70, scudK: 1.00 }, sunDim: 0.30, cloudRadiance: 0.70, grey: 0.48, dark: 1.00, greyTint: [0.98, 1.00, 1.03], visibility: 26000, mistTop: 160, mistShade: 5000, mistShadeLight: 0.35, hazeDist: 34000, rain: 0.05, wet: 0.40, windK: 3.2, len: 0.5, fall: 1.2, dash: 0.0, lightning: 0.45, lightningPalette: 'standard', localStrikeChance: 0.02, horMul: 1.25, cellLo: 1.05, cellHi: 1.5, distant: 0.6, celestialVisibility: 0.35, tornado: 1, cloudSun: 0.35 },
        // A storm on the horizon, coming closer: fair weather in front of its line. It
        // brings the storm's own weather with it and becomes `storm` (storm_front.js).
        stormfront: { clouds: 'cumulus', over: { largeT: 0.48, largeA: 3.2, finalMul: 0.24, start: 1200, height: 700 }, sunDim: 0.90, grey: 0.18, dark: 1.00, greyTint: [1, 1, 1], visibility: 60000, mistTop: 300, hazeDist: 34000, rain: 0.00, wet: 0.00, windK: 0.8, len: 0.5, fall: 1.1, dash: 0.0, lightning: 0.45, lightningPalette: 'standard', localStrikeChance: 0, distant: 0.7, front: 1 },
        // Ground fog under a thin deck; the sun is a pale patch in it. The ground layer that
        // comes with the banks leaves a third of this visibility at the height of the eyes.
        fog:       { clouds: 'stratus', lens: 0.92, far: 0.92, over: { largeT: 0.10, largeA: 2.2, weatherT: 0.16, finalMul: 0.13, start: 700, height: 300, wScale: 0.8, relief: 120 }, sunDim: 0.42, cloudRadiance: 1.00, grey: 0.55, dark: 1.00, greyTint: [1, 1, 1.01], visibility: 420, mistTop: 90, mistBanks: 0.9, mistLift: 0.5, hazeDist: 22000, rain: 0.00, wet: 0.40, windK: 0.15, len: 0.3, fall: 1.0, dash: 0.0, lightning: 0.00, horMul: 1.0, celestialVisibility: 0.55 },
        // A quiet fall from a thin, bright deck: few flakes, hills still in sight, and grass
        // that stands out of what lies. (dense: few flakes, but each as clear as in heavy snow.)
        lightsnow: { clouds: 'stratus', lens: 1, far: 0.66, over: { largeT: 0.02, largeA: 2.4, weatherT: 0.12, finalMul: 0.13, start: 840, height: 520, wScale: 0.75, relief: 150, foldK: 0.30, scudK: 0.12, rollK: 0.9 }, sunDim: 0.52, hemiDim: 1.00, cloudRadiance: 1.00, grey: 0.68, dark: 1.05, greyTint: [0.99, 1.00, 1.02], visibility: 3600, mistTop: 240, hazeDist: 13000, rain: 0.30, snow: 1, snowLimit: 0.012, wet: 0.06, windK: 0.22, len: 0.2, fall: 0.11, dash: 0.0, lightning: 0.00, horMul: 1.00, under: 0.72, cellLo: -0.2, cellHi: 0.1, dense: 1.6, celestialVisibility: 0.26 },
        snow:      { clouds: 'stratus', lens: 1.2, far: 0.6, over: { largeT: 0.00, largeA: 2.6, weatherT: 0.08, finalMul: 0.14, start: 520, height: 800, wScale: 0.7, relief: 160, foldK: 0.80, scudK: 0.50, rollK: 0.7 }, sunDim: 0.50, hemiDim: 0.95, cloudRadiance: 1.00, grey: 0.80, dark: 1.05, greyTint: [0.98, 1.00, 1.03], visibility: 650, mistTop: 160, mistBanks: 0.25, hazeDist: 7000, rain: 0.80, snow: 1, snowLimit: 0.25, wet: 0.12, windK: 0.45, len: 0.2, fall: 0.13, dash: 0.0, lightning: 0.00, horMul: 1.00, under: 0.66, cellLo: -0.2, cellHi: 0.1, celestialVisibility: 0.18 },
        blizzard:  { clouds: 'stratus', lens: 1.15, far: 0.92, over: { largeT: 0.00, largeA: 3.0, weatherT: 0.05, finalMul: 0.18, start: 380, height: 1100, wScale: 0.7, relief: 180, foldK: 0.80, scudK: 0.70 }, sunDim: 0.30, hemiDim: 0.80, cloudRadiance: 1.00, grey: 0.90, dark: 0.86, greyTint: [0.97, 1.00, 1.05], visibility: 190, mistTop: 140, mistBanks: 0.7, hazeDist: 3000, rain: 1.00, snow: 1, snowLimit: 0.45, wet: 0.10, windK: 5.5, len: 0.3, fall: 0.20, dash: 0.0, lightning: 0.00, horMul: 0.95, cellLo: -0.2, cellHi: 0.1, dense: 1.3, celestialVisibility: 0.08 },
        // Blown sand. No water anywhere: the streaks are grains near the ground.
        sandstorm: { clouds: 'cumulus', lens: 0.9, far: 0.79, over: { largeT: 0.46, largeA: 3.0, finalMul: 0.20, start: 1500, height: 500 }, sunDim: 0.40, cloudRadiance: 1.00, grey: 0.30, dark: 0.80, greyTint: [1.10, 0.96, 0.80], visibility: 190, mistTop: 620, mistBanks: 0.6, mistLift: 0.9, mistTint: [1.20, 0.80, 0.47], hazeDist: 9000, rain: 0.75, sand: 1, wet: 0.00, windK: 4.6, len: 0.34, fall: 0.10, dash: 0.0, lightning: 0.00, horMul: 0.9, cellLo: -0.2, cellHi: 0.1, celestialVisibility: 0.42 },
        darkstorm: { clouds: 'cumulus', lens: 1.7, far: 0.44, farFall: 10, over: { largeT: -0.15, largeA: 3.5, weatherT: 0.00, finalMul: 0.32, start: 560, height: 4200, cellK: 0, relief: 280, edge: 38, foldK: 0.70, scudK: 1.00, rollK: 1.0, stormCanopy: 1.00 }, stormTopMeters: 19300, sunDim: 0.00, hemiDim: 0.12, celestialVisibility: 0.00, cloudRadiance: 0.80, grey: 0.80, dark: 0.85, greyTint: [0.90, 0.95, 1.00], visibility: 2400, mistTop: 100, hazeDist: 10000, rain: 1.00, wet: 1.00, windK: 1.6, len: 0.62, fall: 1.25, dash: 0.0, lightning: 0.85, lightningPalette: 'darkstorm', localStrikeChance: 0.16, horMul: 0.60, under: 0.42, cellLo: 0.9, cellHi: 1.4, dense: 1.75, distant: 0.8, cloudSun: 0.50 },
    };

    globalThis.makeWeatherSystem = async function makeWeatherSystem({ scene, sky, opts = {} } = {}) {
        // A scene may rebuild its sky/weather attachment while an older lazy
        // attachment is still alive. More than one scheduler means individually
        // natural 12--28 second events combine into apparent continuous flashing.
        // Enforce one owning weather system per scene and let dispose() restore
        // wrapped materials before the replacement attaches.
        const weatherRegistry = globalThis.__eanpaWeatherByScene
            ?? (globalThis.__eanpaWeatherByScene = new WeakMap());
        weatherRegistry.get(scene)?.dispose?.();
        // ---- COLOUR OVERRIDES (multipliers over the chosen preset) --------
        // The weather states and skybox packages are complete, dialed-in
        // looks; these do NOT rebuild them. Each is a per-channel multiplier
        // defaulting to [1,1,1] = the authored colour, applied AFTER the
        // preset has driven its value each frame. Anything else gets
        // overwritten on the next tick by the state machine.
        const asRGB = (v, dflt) => (Array.isArray(v) && v.length === 3)
            ? [+v[0], +v[1], +v[2]] : dflt.slice();
        const COLOR = {
            rain:   asRGB(opts.rainColor,   [1, 1, 1]),
            cloud:  asRGB(opts.cloudColor,  [1, 1, 1]),
            sun:    asRGB(opts.sunColor,    [1, 1, 1]),
            shield: asRGB(opts.shieldColor, [1, 1, 1]),
        };
        // 1 = the authored realtime cadence (16-38 s between events). Capture
        // this per instance so another scene cannot alter a live scheduler.
        const lightningGapScale = Number.isFinite(opts.lightningGapScale)
            ? Math.max(0.05, Math.min(4, Number(opts.lightningGapScale)))
            : 1;
        const N_RAIN = opts.rainCount ?? 16000;
        const RAD = opts.rainRadius ?? 45;     // world tile half-extent (m)
        const HGT = opts.rainHeight ?? 24;     // vertical recycle height (m)
        const N_SPLASH = opts.splashCount ?? 1200;
        const P = RAD * 2;

        const u = {
            time: uniform(0),
            camPos: uniform(V(0, 0, 0)),
            camRight: uniform(V(1, 0, 0)),
            camUp: uniform(V(0, 1, 0)),
            rainK: uniform(0),
            fallSpeed: uniform(opts.fallSpeed ?? 9),
            fallMul: uniform(1),
            windVec: uniform(V(0, 0, 0)),        // horizontal wind (m/s), state-driven
            // Integrated motion phases keep velocity changes continuous.
            // Multiplying absolute time by an interpolating speed makes
            // d(time*speed)/dt reverse when a storm weakens, which was the
            // visible upward/backward rain suction during weather morphs.
            fallPhase: uniform(0),
            fallPhaseSmall: uniform(0),
            windOffset: uniform(V(0, 0, 0)),
            streakLen: uniform(0.4),
            streakW: uniform(0.014),
            dashK: uniform(0),
            rainColor: uniform(V(0.72, 0.78, 0.86)),   // alien rains recolor this
            rainLight: uniform(1),
            wetness: uniform(0),
            wetTarget: uniform(0),
            surfaceWater: uniform(0),
            snowK: uniform(0),          // share of the precipitation that falls as flakes
            snowCover: uniform(0),      // snow lying on open surfaces, 0..1
            sandK: uniform(0),          // share that is blown sand instead of water
            pixelWorldScale: uniform(0.001),
            wetTint: uniform(V(1, 1, 1)),
            puddleK: uniform(opts.puddles ?? 1),
            cellLo: uniform(0.9),
            cellHi: uniform(1.45),
            denseA: uniform(1),
        };
        // Weather is updated once by the simulation, then shared by every wet
        // receiver, streak and surface capture in that frame.
        if (T3.frameGroup) for (const node of Object.values(u)) node.setGroup(T3.frameGroup);
        const surfaceField = makeRainSurfaceField(T3, scene, {
            radius: Math.max(72, RAD * 1.6),
            resolution: opts.surfaceResolution ?? 768,
            refreshHz: opts.surfaceRefreshHz ?? 8,
            getMaterialRoots: (material) => wrappedRoots.get(material)?.before ?? material,
        });
        const rainWhere=(world,shower)=>{
            const source=world.xz.sub(u.windVec.xz.mul(max(sky.uniforms.cloudStart.sub(world.y),0)
                .div(max(u.fallSpeed.mul(u.fallMul),1))));
            // Cumulus rain where the sky draws their showers. (Below zero cellLo means
            // everywhere: blown sand and a storm line's rain ask no cloud.)
            const separate=sky.uniforms.cellK.mul(clamp(u.cellLo.mul(2),0,1));
            return mix(mix(smoothstep(u.cellLo,u.cellHi,sky.tslCoverage(source)),shower,separate),float(1),
                clamp(sky.uniforms.stormCanopy,0,1));
        };
        const rainCellAt=Fn(([world])=>sky?rainWhere(world,sky.tslShower(world)):float(1));
        const listener=makeWeatherListener(T3,{surfaceField,cellAt:rainCellAt,rain:u.rainK});
        const accumulation=makeRainAccumulationField(T3,{cellAt:rainCellAt,rain:u.rainK,wetTarget:u.wetTarget,
            // showers from single clouds wet about a third of the land, a deck all of it
            beyond:vec2(u.wetness,u.surfaceWater).mul(sky?.uniforms?.cellK?mix(float(1),float(0.35),clamp(sky.uniforms.cellK,0,1)):float(1)),
            radius:opts.moistureRadius??1024,resolution:opts.moistureResolution??((opts.surfaceResolution??768)<=512?128:256)});

        // Under a closed cover light goes to and fro between snow and cloud: in photographs
        // a snowy field is about half as bright again as the sky above the horizon.
        const snowEcho = sky?.uniforms?.celestialVisibility ? mix(float(1.34), float(1), clamp(sky.uniforms.celestialVisibility, 0, 1)) : float(1);
        // Snow with thickness. It makes and draws nothing until some of it lies.
        const snowDepth = makeSnow(T3, { scene, quality: opts.snow ?? {}, echo: snowEcho,
            getMaterialRoots: (material) => wrappedRoots.get(material)?.before ?? material });
        const snowPaint = makeSnowPaint(T3, { shading: snowDepth.shading ?? undefined, cover: u.snowCover, deep: snowDepth.uniforms.depth, pixelWorldScale: u.pixelWorldScale, echo: snowEcho, wind: u.windVec.xz });

        // ---------------- world-space rain (instanced streaks) ----------------
        // deterministic: every streak's world position is a pure function of
        // (instanceIndex, time, wind) tiled around the camera — same frame in,
        // same pixels out, and the field does NOT translate with the camera.
        // Independent integer PCG channels avoid the correlated curves made
        // by offsetting one fractional float seed for X/Y/Z and population.
        const hashI = (n,k) => T3.hash(T3.uint(n).add(T3.uint(Math.imul(k,0x9e3779b9)>>>0)));
        // ALL weather quads stay OUT of the auto-enhance G-buffer: alpha-blended
        // billboards smear garbage normals/metalrough over their footprint and
        // GTAO/SSR stamp hard dark marks on them (the task-#18 smoke-square
        // lesson — rain rendered as brown chunks until this).
        const noGBuffer = (mat) => {
            if (T3.mrt && T3.vec4 && !globalThis.EANPA_NO_MRT) mat.mrtNode = T3.mrt({ normal: T3.vec4(0), metalrough: T3.vec4(0) });   // EANPA: forward path — mrt stamps compile to empty structs in Chrome
            return mat;
        };
        const rainGeo = new T3.PlaneGeometry(1, 1);
        // What falls is seen in the light of the air it falls through. Taken from there, a
        // drop or flake can never stand out from the sky behind it by more than its own
        // contrast: under a dark deck, toward the sun and in a flash of lightning alike.
        const airAround = sky?.mist ?? sharedGroundMist(T3);
        const airThickness = airAround.uniforms.thickness;
        const snowlight = sky ? airAround.uniforms.color.mul(u.rainColor).mul(1.12) : u.rainColor.mul(u.rainLight);
        const rainMat = noGBuffer(new T3.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: T3.DoubleSide, forceSinglePass: true }));
        {
            // In a picture of rain nearly every pixel of a dark wood holds a short dim
            // stroke, and none of them stands out: many drops, each one faint. A single
            // drop shows only close by, and there it is soft, because no lens is sharp
            // at arm's length and at the horizon at once.
            const [hx, size0, hy, h4, h5, population, hz, h8] = [1, 2, 3, 4, 5, 6, 7, 8].map((k) => hashI(instanceIndex, k));
            // Rain turns to snow drop by drop. Numbers and no branches: what both sides
            // of a branch share would be computed in one of them only.
            const flaky = T3.step(h4.mul(0.98).add(0.01), u.snowK);
            // Three nested world tiles, the widest with most of the drops. Each stands in
            // front of the viewer instead of around him, so few drops are spent behind his
            // back; where a drop hangs in the world does not depend on where he looks. Tile
            // widths divide the way after which the wind's offset wraps: nothing ever jumps.
            const near = T3.step(h5, mix(float(0.13), float(0.34), u.snowK)), middle = T3.step(h5, mix(float(0.42), float(0.64), u.snowK)).sub(near);
            const share = (a, b, c) => near.mul(a - c).add(middle.mul(b - c)).add(c);
            const wide = share(P / 6, P / 3, P), laps = share(3, 2, 1);
            // A 1 mm drop falls at 4 m/s, a 4 mm drop at nearly 9.
            const drop = pow(size0, 2.2).mul(3.2).add(1.1);
            const pace = mix(exp(drop.mul(-0.6)).mul(-1.12).add(1.05), h8.mul(0.5).add(0.75), flaky);
            const tall = pace.mul(HGT).div(laps);
            const ahead = T3.cross(u.camUp, u.camRight).mul(0.40);
            const cx = u.camPos.x.add(ahead.x.mul(wide)), cy = u.camPos.y.add(ahead.y.mul(tall)), cz = u.camPos.z.add(ahead.z.mul(wide));
            const fx = fract(hx.add(u.windOffset.x.sub(cx).div(wide))).sub(0.5);
            const fz = fract(hz.add(u.windOffset.z.sub(cz).div(wide))).sub(0.5);
            const fy = fract(hy.sub(u.fallPhase.mul(laps).div(HGT)).sub(cy.div(tall))).sub(0.5);
            const fieldFade = smoothstep(0.80, 1, max(max(abs(fx), abs(fz)), abs(fy)).mul(2)).oneMinus();
            const sway = flaky.mul(0.13);                    // flakes wander
            const base = vec3(
                cx.add(fx.mul(wide)).add(sin(u.time.mul(hx.mul(0.9).add(0.9)).add(hz.mul(41))).mul(sway)), cy.add(fy.mul(tall)),
                cz.add(fz.mul(wide)).add(cos(u.time.mul(hz.mul(0.8).add(0.8)).add(hx.mul(37))).mul(sway)),
            );
            // Eddies: no two drops fall quite side by side, and flakes far from it.
            const fall = u.fallSpeed.mul(u.fallMul).mul(pace), eddy = fall.mul(mix(float(0.12), float(1.3), flaky));
            const velocity = vec3(u.windVec.x.add(h4.sub(0.5).mul(eddy)), fall.negate(), u.windVec.z.add(h8.sub(0.5).mul(eddy)));
            const toDrop = base.sub(cameraPosition), dist = max(toDrop.length(), 0.05), viewDir = toDrop.div(dist);
            const pixel = dist.mul(u.pixelWorldScale);
            // The lens looks past the nearest drops and spreads them.
            const blur = max(float(1).sub(dist.div(mix(float(11), float(7.5), flaky))), 0).mul(mix(float(0.0042), float(0.0080), flaky));
            // A gale breaks flakes into grains.
            const flake = pow(size0, 2.4).mul(0.0200).add(0.0060).mul(smoothstep(5, 16, length(u.windVec)).mul(-0.55).add(1));
            const body = mix(drop.mul(0.001), flake, flaky);
            // Flakes tumble and turn their edge to the viewer now and then.
            const turned = mix(float(1), abs(cos(u.time.mul(hz.mul(3).add(2)).add(hx.mul(17)))).mul(0.38).add(0.62), flaky);
            const spread = body.mul(turned).add(blur), thick = max(spread.mul(mix(float(1.2), float(1.8), flaky)), pixel.mul(mix(float(1.4), float(2.7), flaky)));
            // The stroke is the way it travels while the shutter is open, as the viewer
            // sees it: a drop that comes straight at him stays a dot.
            const across = velocity.sub(viewDir.mul(dot(velocity, viewDir)));
            const run = length(across).mul(mix(u.streakLen.mul(0.034), float(0.0045), flaky));
            const long = thick.add(max(run, pixel.mul(2.2).mul(flaky.oneMinus())));
            const alongDir = normalize(across.add(u.camUp.mul(1e-4))), acrossDir = T3.cross(alongDir, viewDir);
            rainMat.positionNode = base.add(acrossDir.mul(positionLocal.x.mul(thick))).add(alongDir.mul(positionLocal.y.mul(long)));

            // A drop is a soft stroke with round ends. A flake is a loose clump: four soft balls that overlap, every clump another one, thin at its edge;
            // what flies close by is out of focus, there the balls melt into one pale disc. (All of it stays inside the quad. An outline
            // that was bent and cut off at the quad's border made squares and shards of the flakes, like confetti.)
            const tip = T3.varying(max(thick.div(long), flaky.oneMinus().mul(0.55)));
            const at = uv().mul(2).sub(1), q = vec2(at.x, max(abs(at.y).sub(tip.oneMinus()), 0).div(tip).mul(T3.sign(at.y)));
            const loose = blur.div(spread).oneMinus(), balls = [[0.06, 0.76, 0, 0.80], [0.41, 0.57, 2.0, 0.72], [0.47, 0.51, 3.9, 0.72], [0.51, 0.47, 5.3, 0.72]];
            const middles = balls.map(([way, , turn], i) => { const a = hx.mul(6.283).add(turn).add(hz.mul([0, 1, 1.7, 0.6][i])); return vec2(cos(a), sin(a)).mul(loose.mul(way)); });
            const m01 = T3.varying(vec4(middles[0], middles[1])), m23 = T3.varying(vec4(middles[2], middles[3])), reaches = T3.varying(vec4(...balls.map(([, reach]) => mix(float(0.98), float(reach), loose))));
            const ball = (to, reach, weight) => { const inside = max(dot(to, to).div(reach.mul(reach)).oneMinus(), 0); return inside.mul(inside).mul(weight); };
            const clump = ball(q.sub(m01.xy), reaches.x, balls[0][3]).add(ball(q.sub(m01.zw), reaches.y, balls[1][3])).add(ball(q.sub(m23.xy), reaches.z, balls[2][3])).add(ball(q.sub(m23.zw), reaches.w, balls[3][3]));
            const stroke = smoothstep(0, 1, length(q)).oneMinus(), fluff = exp(clump.mul(T3.varying(loose.mul(-1.25).add(2.5))).negate()).oneMinus();

            const canopy = sky ? clamp(sky.uniforms.stormCanopy, 0, 1) : float(0);
            // Rain between the viewer and the sun lights up. Not under a sealed canopy.
            const glint = sky ? mix(pow(max(dot(viewDir, sky.uniforms.cloudLightDir ?? sky.uniforms.sunDir), 0), 6).mul(1.6).mul(clamp(sky.uniforms.celestialVisibility, 0, 1)).add(1), float(1), max(canopy, flaky)) : float(1);
            // WORLD gating: it rains where the weather map says so, and you can walk out of it.
            const cellGate = mix(rainCellAt(base), h4.mul(0.18).add(0.82), canopy);
            const countGate = smoothstep(population, population.add(0.001), u.rainK);
            // Rain comes in curtains that drift along with the wind.
            const bx = base.x.sub(u.windOffset.x).mul(Math.PI * 2 / P), bz = base.z.sub(u.windOffset.z).mul(Math.PI * 2 / P);
            const curtain = sin(bx.mul(2).add(bz).add(sin(bz.mul(3).sub(bx)).mul(1.3))).mul(0.30).add(0.80);
            // A drop bends the light of half the sky toward the viewer: as bright as the sky,
            // so it shows against land and hardly ever against cloud. A flake throws back what falls on it from all sides: looked down upon it is as
            // bright as the snow that lies below, before the sky about halfway between that snow and the sky, over bare ground a little darker than the sky.
            const against = smoothstep(-0.06, 0.14, viewDir.y);
            const contrast = mix(mix(float(1.20), float(1.06), against), mix(u.snowCover.mul(0.57).add(1.20), u.snowCover.mul(0.38).add(0.95), smoothstep(-0.10, 0.30, viewDir.y)).mul(h8.mul(0.13).add(0.94)), flaky);
            const inAir = sky ? airAround.light(viewDir) : vec3(u.rainLight);
            // sand brings its own colour and light from update()
            const water3 = mix(inAir, vec3(u.rainLight), u.sandK).mul(u.rainColor).mul(glint);
            rainMat.colorNode = T3.varying(mix(water3, inAir.mul(u.rainColor), flaky).mul(contrast));
            // What a pixel holds of the real drop. A far one stands for all its neighbours
            // that are not drawn, so it fades more slowly than its size.
            const water = pow(clamp(body.div(thick), 0, 1), 0.55).mul(against.mul(-0.11).add(0.28));
            const ice = min(pow(clamp(spread.div(thick), 0, 1), 0.62).mul(4.8), 1).mul(body.mul(turned).div(spread)).mul(pow(body.div(body.add(run)), 0.6)).mul(1.4);
            const strength = mix(water, ice, flaky);
            const perDrop = T3.varying(strength.mul(smoothstep(0.28, 0.9, dist)).mul(fieldFade).mul(cellGate).mul(curtain).mul(h8.mul(0.7).add(0.65))
                .mul(u.denseA).mul(countGate).mul(clamp(u.rainK.mul(2), 0, 1)).mul(surfaceField.visibilityAt(base.add(alongDir.mul(long.mul(0.5))), float(0.025)))
                .mul(exp(dist.mul(airThickness).negate())));
            rainMat.opacityNode = mix(clamp(stroke.mul(perDrop), 0, 0.92), fluff.mul(min(perDrop.mul(1.15), 0.96)), T3.varying(flaky));
        }
        // Far drops are a pixel wide: many cost little. A plain mesh with a count needs no matrices.
        const rainInst = Object.assign(new T3.Mesh(rainGeo, rainMat), { count: Math.round(N_RAIN * 2.6) });
        rainInst.frustumCulled = false;
        rainInst.userData.noSupportCheck = true;
        rainInst.userData.noWet = true;
        rainInst.visible = false;
        scene.add(rainInst);

        const drift = makeGroundDrift(T3, { uniforms: u, surfaceField, thickness: airThickness, light: snowlight, tile: P / 2 });
        noGBuffer(drift.material);
        rainInst.add(drift);

        // ---------------- ground splashes (the world-anchor cue) ----------------
        // Brief surface contacts and unequal ballistic ejecta. Puddle ripples
        // remain normal perturbations in the water shader, not painted rings.
        // Where drops land shows on the first dozen metres of ground: a field of them in front
        // of the viewer, thick with small ones, each no more than a glint.
        const SP = Math.min(9,RAD/3);
        // One contact quad and six droplets per impact, in a single draw.
        const splashPositions=[],splashUV=[],splashParts=[],splashIndices=[];
        const addQuad=(positions,part)=>{
            const first=splashParts.length;splashPositions.push(...positions);
            splashUV.push(0,0,1,0,1,1,0,1);splashParts.push(part,part,part,part);
            splashIndices.push(first,first+1,first+2,first,first+2,first+3);
        };
        addQuad([-.5,0,-.5,.5,0,-.5,.5,0,.5,-.5,0,.5],0);
        for(let bead=1;bead<=6;bead++)addQuad([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0],bead);
        const splashGeo=new T3.BufferGeometry();
        splashGeo.setAttribute('position',new T3.Float32BufferAttribute(splashPositions,3));
        splashGeo.setAttribute('uv',new T3.Float32BufferAttribute(splashUV,2));
        splashGeo.setAttribute('impactPart',new T3.Float32BufferAttribute(splashParts,1));
        splashGeo.setIndex(splashIndices);
        const splashMat = noGBuffer(new T3.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: T3.DoubleSide, forceSinglePass: true }));
        {
            const s3 = hashI(instanceIndex, 13);
            // New locations and independent ejecta for every event. Reusing
            // eight equally spaced trajectories produced expanding dot rings.
            const clock=u.time.mul(s3.mul(1.4).add(2.1)).add(s3.mul(9.7));
            const cycle=T3.uint(floor(clock));
            const eventSeed=T3.uint(instanceIndex).add(cycle.mul(T3.uint(1597334677)));
            const s1=hashI(eventSeed,11),s2=hashI(eventSeed,12);
            const ahead = T3.cross(u.camUp, u.camRight).mul(SP * 0.8), mx = u.camPos.x.add(ahead.x), mz = u.camPos.z.add(ahead.z);
            const px = mx.add(fract(s1.sub(mx.div(SP * 2))).sub(0.5).mul(SP * 2));
            const pz = mz.add(fract(s2.sub(mz.div(SP * 2))).sub(0.5).mul(SP * 2));
            const age = fract(clock).div(s3.mul(1.4).add(2.1));
            const seed = vec3(px, u.camPos.y, pz);
            const hit = surfaceField.impactAt(seed);
            const hitNormal = surfaceField.normalAt(seed);
            const axis = abs(hitNormal.y).lessThan(0.95).select(vec3(0, 1, 0), vec3(1, 0, 0));
            const tangent = normalize(T3.cross(axis, hitNormal));
            const bitangent = T3.cross(hitNormal, tangent);
            const part=T3.attribute('impactPart','float');
            const spread=age.mul(.20).add(.008).mul(s3.mul(.65).add(.65));
            const contactPosition = hit.xyz.add(hitNormal.mul(.003))
                .add(tangent.mul(positionLocal.x.mul(spread)))
                .add(bitangent.mul(positionLocal.z.mul(spread).mul(.73)));
            const beadSeed=eventSeed.add(T3.uint(part).mul(T3.uint(747796405)));
            const a=hashI(beadSeed,21),b=hashI(beadSeed,22),d=hashI(beadSeed,23);
            const beadAngle=a.mul(Math.PI*2);
            const speed=b.mul(.70).add(.36),sideSpeed=d.mul(.50).add(.10);
            const launch=tangent.mul(cos(beadAngle).mul(sideSpeed))
                .add(bitangent.mul(sin(beadAngle).mul(sideSpeed)))
                .add(hitNormal.mul(speed))
                .add(u.windVec.mul(.006));
            const beadCenter=hit.xyz.add(hitNormal.mul(.004)).add(launch.mul(age))
                .add(vec3(0,age.mul(age).mul(-4.905),0));
            const velocity=launch.add(vec3(0,age.mul(-9.81),0));
            const screenVelocity=vec2(dot(velocity,u.camRight),dot(velocity,u.camUp));
            const projectedUp=normalize(screenVelocity.add(vec2(.00001,0)));
            const streakUp=u.camRight.mul(projectedUp.x).add(u.camUp.mul(projectedUp.y));
            const streakRight=u.camRight.mul(projectedUp.y).sub(u.camUp.mul(projectedUp.x));
            const diameter=d.mul(.0015).add(.0014);
            const pixelSize=length(hit.xyz.sub(cameraPosition)).mul(u.pixelWorldScale);
            const beadSize=max(diameter,pixelSize.mul(1.4));
            const streakLength=max(beadSize,length(screenVelocity).mul(1/180).add(diameter));
            const beadPosition=beadCenter.add(streakRight.mul(positionLocal.x.mul(beadSize)))
                .add(streakUp.mul(positionLocal.y.mul(streakLength)));
            splashMat.positionNode=part.greaterThan(.5).select(beadPosition,contactPosition);
            const ordinaryCellGateS = rainCellAt(hit.xyz);
            const stormSplashCover = sky
                ? clamp(sky.uniforms.stormCanopy, 0, 1)
                : float(0);
            const stormCellGateS = s3.mul(0.18).add(0.82);
            const cellGateS = mix(
                ordinaryCellGateS, stormCellGateS, stormSplashCover,
            );
            const population=hashI(instanceIndex,14);
            const countGate = smoothstep(population, population.add(0.001), u.rainK);
            const fieldDistance = vec2(px.sub(mx), pz.sub(mz)).length();
            const fieldFade = float(1).sub(smoothstep(SP * 0.70, SP, fieldDistance));
            const q=uv().sub(.5).mul(2);
            const footprint=exp(dot(q,q).mul(-3));
            const aboveSurface=dot(beadCenter.sub(hit.xyz),hitNormal);
            const beadAlpha=footprint.mul(smoothstep(0,.004,aboveSurface))
                .mul(float(1).sub(smoothstep(.14,.23,age)))
                // Minimum pixel width stabilizes rasterization, while coverage
                // compensation prevents distant millimetre drops becoming dots.
                .mul(clamp(diameter.div(beadSize),.12,1))
                .mul(hashI(beadSeed,24).lessThan(.74).select(1,0));
            const contactAlpha=footprint.mul(float(1).sub(smoothstep(.010,.045,age))).mul(.26);
            splashMat.colorNode = sky ? airAround.uniforms.color.mul(u.rainColor).mul(1.35) : u.rainColor.mul(u.rainLight).mul(1.15);
            const shape=part.greaterThan(.5).select(beadAlpha,contactAlpha);
            splashMat.opacityNode = shape.mul(s3.mul(.45).add(.25)).mul(u.snowK.max(u.sandK).oneMinus())
                .mul(fieldFade).mul(cellGateS).mul(countGate).mul(clamp(u.rainK.mul(2), 0, 1))
                .mul(hit.w).mul(clamp(hitNormal.y, 0, 1));
        }
        const splashInst = Object.assign(new T3.Mesh(splashGeo, splashMat), { count: Math.round(N_SPLASH * 3) });
        splashInst.frustumCulled = false;
        splashInst.userData.noSupportCheck = true;
        splashInst.userData.noWet = true;
        splashInst.visible = false;
        scene.add(splashInst);

        // ---------------- lightning (deterministic schedule + visible bolt) ----------------
        // A finite local flash must illuminate without turning wet dielectric
        // terrain into a clipped white sheet. The sky-volume flash remains
        // separately visible over distance.
        const LIGHTNING_LIGHT_PEAK = 16000;
        const LIGHTNING_LIGHT_RANGE = 900;
        const LOCAL_STRIKE_COOLDOWN = 45;
        const LOCAL_STRIKE_PLAYER_GUARD = 28;
        // The first Dark Storm event is deliberately framed in front of the
        // player: outside the safety guard, but near enough that its endpoint,
        // impact volume, and scorch can actually be inspected.
        const FORCED_LOCAL_STRIKE_MIN_RADIUS = 34;
        const FORCED_LOCAL_STRIKE_MAX_RADIUS = 58;
        const LOCAL_STRIKE_SURFACE_DAMAGE_RADIUS = 4.5;
        const IMPACT_POOL_SIZE = 2;
        const IMPACT_SPARK_COUNT = Math.max(24, Math.min(64, Math.round(N_RAIN / 250)));
        const IMPACT_PUFF_COUNT = Math.max(8, Math.min(16, Math.round(N_RAIN / 850)));
        const SCORCH_POOL_SIZE = 4;
        const SCORCH_LIFETIME = 90;
        const activeStrikeColor = new T3.Color(LIGHTNING_STYLES.white.hex);
        let activeStrikeKey = 'white';
        const bolt = new T3.PointLight(
            LIGHTNING_STYLES.white.hex, 0, LIGHTNING_LIGHT_RANGE, 2,
        );
        bolt.name = 'weather_lightning_scene_light';
        bolt.castShadow = false;
        // Keep the light in the WebGPU light topology for the weather system's
        // complete lifetime. A strike changes uniform data only.
        bolt.visible = true;
        bolt.userData.noSupportCheck = true;
        bolt.userData.noWet = true;
        scene.add(bolt);
        // Visible strike: jagged camera-facing ribbon, rebuilt once per event
        // from its seed; return strokes reuse that physical channel.
        const boltK = uniform(0);
        // Channel afterglow envelope: drives ONLY the ribbon's color/opacity.
        // Scene light, sky radiance, and terrain flash stay on boltK.
        const boltChannelK = uniform(0);
        const boltColor = uniform(V(
            activeStrikeColor.r, activeStrikeColor.g, activeStrikeColor.b,
        ));
        const boltMat = noGBuffer(new T3.MeshBasicNodeMaterial({
            transparent: true, depthWrite: false, fog: false,
            blending: T3.AdditiveBlending, side: T3.DoubleSide, forceSinglePass: true,
        }));
        {
            // The channel is far brighter than any picture can hold, so it is white with a
            // coloured glow beside it. `boltEnergy` is negative in the wide ribbon of light
            // that air and rain send back from around it.
            const energy = T3.attribute('boltEnergy', 'float'), side = abs(uv().x.mul(2).sub(1)), inner = max(side.oneMinus(), 0);
            const core = exp(side.mul(side).mul(-34)), glow = inner.mul(inner).mul(inner).mul(0.055);
            const wide = float(1).div(side.mul(side).mul(30).add(1)).sub(1 / 31).mul(inner.mul(0.6).add(0.4)).mul(smoothstep(0, 0.10, uv().y)).mul(smoothstep(0, 0.06, uv().y.oneMinus()));
            const line = mix(boltColor, vec3(1), 0.80).mul(core).add(boltColor.mul(glow)).mul(max(energy, 0));
            boltMat.colorNode = line.add(boltColor.mul(wide).mul(max(energy.negate(), 0))).mul(boltChannelK.mul(22));
        }
        const boltGeo = new T3.BufferGeometry();
        // A strike changes the ribbon's contents, not its topology budget. The
        // old implementation replaced position/uv/index BufferAttributes on
        // every bolt. Three's WebGPU geometry-dispose listener only sees the
        // attributes that are still attached at final disposal, so every
        // superseded attribute could leave its GPU buffer behind. Keep one
        // bounded dynamic allocation for the lifetime of the weather system.
        // A strike beside the viewer needs up to 17,000 vertices at 1080 rows and
        // 30,000 at 2160; a ribbon that would not fit is left out.
        const BOLT_MAX_VERTICES = 32768;
        const BOLT_MAX_INDICES = 98304;
        const boltPositionAttribute = new T3.BufferAttribute(new Float32Array(BOLT_MAX_VERTICES * 3), 3);
        const boltUvAttribute = new T3.BufferAttribute(new Float32Array(BOLT_MAX_VERTICES * 2), 2);
        const boltEnergyAttribute = new T3.BufferAttribute(new Float32Array(BOLT_MAX_VERTICES), 1);
        const boltIndexAttribute = new T3.BufferAttribute(new Uint16Array(BOLT_MAX_INDICES), 1);
        boltGeo.setAttribute('position', boltPositionAttribute);
        boltGeo.setAttribute('uv', boltUvAttribute);
        boltGeo.setAttribute('boltEnergy', boltEnergyAttribute);
        boltGeo.setIndex(boltIndexAttribute);
        boltGeo.setDrawRange(0, 0);
        const boltMesh = new T3.Mesh(boltGeo, boltMat);
        boltMesh.frustumCulled = false; boltMesh.visible = false;
        boltMesh.userData.noSupportCheck = true; boltMesh.userData.noWet = true;
        scene.add(boltMesh);
        let lightningEventIndex = 0;
        let lightningEventStart = -Infinity;
        let lightningEventSeed = -1;
        let lightningEventPlan = null;
        let lightningSheetScale = 0;
        let lightningCadenceKey = 'none';
        let nextLightningEventAt = null;
        let lastLightningScheduleT = null;
        let darkstormEntryEventCount = 0;
        let remoteEventsSinceLocalStrike = 0;
        let darkstormHasLocalStrike = false;
        const clearLightningSchedule = () => {
            lightningEventStart = -Infinity;
            lightningEventSeed = -1;
            lightningEventPlan = null;
            lightningSheetScale = 0;
            lightningCadenceKey = 'none';
            nextLightningEventAt = null;
            lastLightningScheduleT = null;
            darkstormEntryEventCount = 0;
            remoteEventsSinceLocalStrike = 0;
            darkstormHasLocalStrike = false;
        };
        // (a coming storm has a lower base of its own: from higher up the channel would stand in front of its wall)
        const baseOver = (x, z) => { const storm = sky?.stormOver?.(x, z); return storm?.share > 0.3 ? storm.base : Number(sky?.cloudBaseAt?.(x, z) ?? sky?.uniforms.cloudStart.value ?? 500); };
        const rebuildBolt = (I, camera, gx, gz, bottomY = 2) => {
            const rng = (i) => jsHash(I * 131.7 + i * 17.3);
            // start slightly INSIDE the deck — bolts come from the clouds
            const topY = baseOver(gx, gz) + 40;
            const pos = [], uvs = [], energies = [], idx = [];
            // pts: points of a line; metres: how wide it shows close by; pixels: the least it may
            // cover; power(t): its light along the way; flat: one direction across for all of it,
            // for a broad glow, whose corners would fold over one another
            const addRibbon = (pts, metres, pixels, power, flat = false) => {
                const b0 = pos.length / 3, last = pts.length - 1, eye = camera.position, right = { x: 1, y: 0, z: 0 };
                if (last < 1 || b0 + pts.length * 2 > BOLT_MAX_VERTICES) return;
                for (let i = 0; i <= last; i++) {
                    // Across the channel and across the view. The direction comes from both
                    // neighbours, so corners keep their width. Plain numbers: a near strike
                    // has thousands of points and must fit into one frame.
                    const t = i / last, p = pts[i], q = pts[flat ? last : Math.min(i + 1, last)], o = pts[flat ? 0 : Math.max(i - 1, 0)];
                    const dx = q[0] - o[0], dy = q[1] - o[1], dz = q[2] - o[2], ex = eye.x - p[0], ey = eye.y - p[1], ez = eye.z - p[2];
                    const cx = dy * ez - dz * ey, cy = dz * ex - dx * ez, cz = dx * ey - dy * ex, size = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
                    right.x = cx / size; right.y = cy / size; right.z = cz / size;
                    const w = Math.max(metres, Math.sqrt(ex * ex + ey * ey + ez * ez) * u.pixelWorldScale.value * pixels) / 2, energy = power(t);
                    pos.push(p[0] - right.x * w, p[1] - right.y * w, p[2] - right.z * w);
                    pos.push(p[0] + right.x * w, p[1] + right.y * w, p[2] + right.z * w);
                    uvs.push(0, t, 1, t);
                    energies.push(energy, energy);
                    if (i > 0) {
                        const a = b0 + (i - 1) * 2;
                        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
                    }
                }
            };
            // The channel feels its way down in steps, so it wanders at every scale:
            // a few long leans, each broken into shorter and sharper ones. Halving
            // each stretch and pushing its middle aside by a share of its length
            // gives that, and keeps both ends where they belong.
            // A piece is split until it covers a few pixels (at least 0.3 m), so a
            // strike beside the viewer is as crooked as one a kilometre away.
            const wander = (points, seed, share, finest = 6) => {
                const line = [points[0]], eye = camera.position, shown = u.pixelWorldScale.value * finest;
                const split = (a, b, s, level) => {
                    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, mz = (a[2] + b[2]) / 2, dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
                    const ex = mx - eye.x, ey = my - eye.y, ez = mz - eye.z, len = Math.sqrt(dx * dx + dy * dy + dz * dz);
                    const away = Math.max(4, Math.sqrt(ex * ex + ey * ey + ez * ez) - len / 2);
                    if (level > 13 || len < Math.max(0.3, away * shown)) { line.push(b); return; }
                    const push = len * share * (level < 3 ? 1.25 : 1);   // the long leans swing wider than the small kinks
                    const m = [mx + (rng(s) - 0.5) * 2 * push, my + (rng(s + 0.31) - 0.5) * 0.9 * push, mz + (rng(s + 0.67) - 0.5) * 2 * push];
                    split(a, m, s * 2 + 1, level + 1); split(m, b, s * 2 + 2, level + 1);
                };
                for (let i = 1; i < points.length; i++) split(points[i - 1], points[i], seed + i * 7.3, 0);
                return line;
            };
            const high = topY - bottomY, lean = [(rng(2) - 0.5) * high * 0.60, (rng(4) - 0.5) * high * 0.60];
            const spine = wander([[gx + lean[0], topY, gz + lean[1]],
                [gx + lean[0] * 0.62 + (rng(6) - 0.5) * high * 0.20, bottomY + high * 0.63, gz + lean[1] * 0.62 + (rng(8) - 0.5) * high * 0.20],
                [gx + lean[0] * 0.18 + (rng(10) - 0.5) * high * 0.16, bottomY + high * 0.28, gz + lean[1] * 0.18 + (rng(12) - 0.5) * high * 0.16], [gx, bottomY, gz]], 500, 0.165);
            // the light around it: a close glow that follows the channel, and a wide faint one
            const course = (count, reach) => Array.from({ length: count + 1 }, (_, i) => {
                const at = i / count * (spine.length - 1), from = Math.max(0, Math.floor(at - reach)), to = Math.min(spine.length - 1, Math.ceil(at + reach)), sum = [0, 0, 0];
                for (let n = from; n <= to; n++) for (let c = 0; c < 3; c++) sum[c] += spine[n][c] / (to - from + 1);
                return i === 0 ? spine[0] : i === count ? spine.at(-1) : sum;
            });
            // (it comes out of the cloud: its upper end fades into it)
            const comes = (t) => { const s = Math.min(1, t / 0.15); return s * s * (3 - 2 * s); };
            addRibbon(course(64, spine.length / 90), 1.2, 46, (t) => -0.0055 * comes(t), true);
            addRibbon(course(32, spine.length / 26), 16, 460, (t) => -0.0024 * comes(t), true);
            // brighter knots where it turns toward the viewer or splits
            addRibbon(spine, 0.30, 6.5, (t) => (0.75 + 0.5 * jsHash(I * 3.7 + Math.floor(t * 23))) * comes(t));
            // Branches leave the way the channel grew, downward and outward, and end in the
            // air: a few long ones with twigs of their own, and many short ones.
            const branch = (parent, seed, from, reach, power, depth) => {
                const last = parent.length - 1, at = Math.min(last, Math.floor(from * last)), a = parent[at], p = parent[Math.max(0, at - 5)], q = parent[Math.min(last, at + 5)];
                const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) || 1, along = [(q[0] - p[0]) / len, (q[1] - p[1]) / len, (q[2] - p[2]) / len];
                const open = 0.45 + rng(seed) * 0.65, turn = rng(seed + 1) * Math.PI * 2, aside = [Math.cos(turn), 0, Math.sin(turn)], off = aside[0] * along[0] + aside[2] * along[2];
                const side = aside.map((v, c) => v - along[c] * off), wide = Math.hypot(...side) || 1;
                const way = along.map((v, c) => v * Math.cos(open) + side[c] / wide * Math.sin(open)); way[1] = Math.min(way[1], 0.08) - 0.10;
                const end = a.map((v, c) => v + way[c] * reach); end[1] = Math.max(bottomY + high * 0.04, end[1]);
                const line = wander([a, end], 900 + seed * 7.1, 0.17, depth > 1 ? 12 : 8);
                addRibbon(line, 0.08, depth > 1 ? 2.8 : 3.6, (t) => power * Math.pow(1 - t, 0.7) + power * 0.06);
                const twigs = depth > 2 ? 0 : Math.min(6, Math.floor(reach / high * 14 * (0.6 + rng(seed + 2))));
                for (let n = 0; n < twigs; n++) branch(line, seed * 1.7 + 11.3 + n * 5.9, 0.10 + 0.82 * rng(seed + 3 + n), reach * (0.16 + 0.34 * rng(seed + 9 + n)), power * 0.42, depth + 1);
            };
            const branches = 9 + Math.floor(rng(50) * 8);
            for (let n = 0; n < branches; n++) {
                const size = Math.pow(rng(70 + n * 3.1), 2.4);          // many short, few long
                branch(spine, 60 + n * 23.7, 0.04 + 0.80 * Math.pow(rng(130 + n * 7.7), 0.8), high * (0.05 + size * 0.42), 0.05 + size * 0.20, 1);
            }
            if (pos.length > boltPositionAttribute.array.length
                || uvs.length > boltUvAttribute.array.length
                || idx.length > boltIndexAttribute.array.length) {
                throw new Error(`[weather] bolt topology exceeded its fixed buffer budget (${pos.length / 3}v/${idx.length}i)`);
            }
            boltPositionAttribute.array.fill(0);
            boltUvAttribute.array.fill(0);
            boltIndexAttribute.array.fill(0);
            boltPositionAttribute.array.set(pos);
            boltUvAttribute.array.set(uvs);
            boltEnergyAttribute.array.set(energies);
            boltIndexAttribute.array.set(idx);
            boltPositionAttribute.needsUpdate = true;
            boltUvAttribute.needsUpdate = true;
            boltEnergyAttribute.needsUpdate = true;
            boltIndexAttribute.needsUpdate = true;
            boltGeo.setDrawRange(0, idx.length);
            boltGeo.computeBoundingSphere();
            return { gx, gz, bottomY };
        };

        // ---------------- pooled local lightning impact ----------------
        // No geometry, material, particle, decal, or light is allocated by a
        // strike. Two short effect slots and four long-lived scorch slots are
        // built once, oldest-recycled, then disposed with the weather system.
        const impactSparkGeometry = new T3.OctahedronGeometry(1, 0);
        // A crossed/billboard plane is not a volumetric impact. A small pooled
        // low-poly sphere keeps the puff readable from every view direction
        // without allocating anything when a strike occurs.
        const impactPuffGeometry = new T3.IcosahedronGeometry(1, 2);
        const scorchGeometry = new T3.CircleGeometry(1, 32);
        const impactObjects = [];
        const makeImpactSlot = (slotIndex) => {
            const sparkAlpha = uniform(0);
            const sparkColor = uniform(V(1, 1, 1));
            const sparkMaterial = noGBuffer(new T3.MeshBasicNodeMaterial({
                transparent: true,
                depthWrite: false,
                depthTest: true,
                fog: true,
                blending: T3.AdditiveBlending,
            }));
            sparkMaterial.colorNode = sparkColor.mul(sparkAlpha.mul(9.0));
            sparkMaterial.opacityNode = sparkAlpha;
            const sparks = new T3.InstancedMesh(
                impactSparkGeometry, sparkMaterial, IMPACT_SPARK_COUNT,
            );
            sparks.name = `weather_lightning_impact_sparks_${slotIndex}`;
            sparks.visible = false;
            sparks.frustumCulled = false;
            sparks.userData.noSupportCheck = true;
            sparks.userData.noWet = true;

            const puffAlpha = uniform(0);
            const puffColor = uniform(V(0.12, 0.14, 0.17));
            const puffGlowColor = uniform(V(1, 1, 1));
            const puffAge = uniform(0);
            const puffAge01 = uniform(0);
            const puffMaterial = noGBuffer(new T3.MeshBasicNodeMaterial({
                transparent: true,
                depthWrite: false,
                depthTest: true,
                fog: true,
            }));
            // Eight front-to-back volume samples in each bounded puff. The
            // previous surface mask used local XY on a spinning icosphere,
            // exposing hard balloon silhouettes and a flat painted interior.
            const puffVolume={age:puffAge,life:puffAge01,alpha:puffAlpha,color:puffColor,
                glowColor:puffGlowColor,sceneLight:u.rainLight,air:sky?airAround.uniforms.color:null};
            const puffRgba=makeImpactSmoke(T3,puffVolume);
            puffMaterial.userData.volumeUniforms=puffVolume;
            puffMaterial.colorNode = puffRgba.rgb;
            puffMaterial.opacityNode = puffRgba.a;
            const puffs = new T3.InstancedMesh(
                impactPuffGeometry, puffMaterial, IMPACT_PUFF_COUNT,
            );
            puffs.name = `weather_lightning_impact_puff_${slotIndex}`;
            puffs.visible = false;
            puffs.frustumCulled = false;
            puffs.userData.noSupportCheck = true;
            puffs.userData.noWet = true;

            scene.add(sparks, puffs);
            impactObjects.push(sparks, puffs);
            return {
                active: false,
                birth: -Infinity,
                interval: -1,
                origin: V(0, -999, 0),
                normal: V(0, 1, 0),
                color: new T3.Color(LIGHTNING_STYLES.white.hex),
                sparks,
                puffs,
                sparkMaterial,
                puffMaterial,
                sparkAlpha,
                sparkColor,
                puffAlpha,
                puffColor,
                puffGlowColor,
                puffAge,
                puffAge01,
                sparkVelocity: Array.from({ length: IMPACT_SPARK_COUNT }, () => V(0, 0, 0)),
                sparkLength: new Float32Array(IMPACT_SPARK_COUNT),
                puffOffset: Array.from({ length: IMPACT_PUFF_COUNT }, () => V(0, 0, 0)),
                puffDrift: Array.from({ length: IMPACT_PUFF_COUNT }, () => V(0, 0, 0)),
                puffSize: new Float32Array(IMPACT_PUFF_COUNT),
            };
        };
        const impactSlots = Array.from(
            { length: IMPACT_POOL_SIZE }, (_, index) => makeImpactSlot(index),
        );

        const makeScorchSlot = (slotIndex) => {
            const alpha = uniform(0);
            const color = uniform(V(0.025, 0.016, 0.010));
            const material = noGBuffer(new T3.MeshBasicNodeMaterial({
                transparent: true,
                depthWrite: false,
                depthTest: true,
                fog: true,
                side: T3.DoubleSide, forceSinglePass: true,
                polygonOffset: true,
                polygonOffsetFactor: -2,
                polygonOffsetUnits: -2,
            }));
            const scorchUv = uv().sub(0.5);
            const radius = scorchUv.length().mul(2);
            const angle = atan2w(scorchUv.y, scorchUv.x);
            const brokenEdge = sin(angle.mul(5).add(1.7)).mul(0.075)
                .add(sin(angle.mul(11).sub(0.8)).mul(0.038));
            const edgeRadius = float(0.91).add(brokenEdge);
            const charShape = float(1).sub(smoothstep(
                edgeRadius.sub(0.18), edgeRadius.add(0.045), radius,
            ));
            const tendrilAngular = pow(max(sin(angle.mul(7).add(0.6)), 0), 18);
            const tendrilBand = smoothstep(0.46, 0.84, radius)
                .mul(float(1).sub(smoothstep(0.88, 1.18, radius)));
            const brokenCharShape = max(charShape, tendrilAngular.mul(tendrilBand).mul(0.24));
            const charCore = float(1).sub(smoothstep(0.0, 0.72, radius)).mul(0.22).add(0.78);
            material.colorNode = color.mul(charCore);
            material.opacityNode = brokenCharShape.mul(alpha);
            const mesh = new T3.Mesh(scorchGeometry, material);
            mesh.name = `weather_lightning_scorch_${slotIndex}`;
            mesh.visible = false;
            mesh.renderOrder = 3;
            mesh.userData.noSupportCheck = true;
            mesh.userData.noWet = true;
            mesh.userData.noPuddles = true;
            mesh.raycast = () => {};
            scene.add(mesh);
            impactObjects.push(mesh);
            return {
                active: false,
                birth: -Infinity,
                mesh,
                material,
                alpha,
                color,
                strikeColor: new T3.Color(LIGHTNING_STYLES.white.hex),
            };
        };
        const scorchSlots = Array.from(
            { length: SCORCH_POOL_SIZE }, (_, index) => makeScorchSlot(index),
        );

        const impactBasisAxis = V(1, 0, 0);
        const impactBasisTangent = V(1, 0, 0);
        const impactBasisBitangent = V(0, 0, 1);
        const impactScratchPosition = V(0, 0, 0);
        const impactScratchDirection = V(0, 1, 0);
        const impactScratchScale = V(1, 1, 1);
        const impactScratchQuaternion = new T3.Quaternion();
        const impactScratchMatrix = new T3.Matrix4();
        const impactLocalY = V(0, 1, 0);
        const impactLocalZ = V(0, 0, 1);
        const chooseOldestSlot = (slots) => slots.reduce(
            (oldest, candidate) => candidate.birth < oldest.birth ? candidate : oldest,
            slots[0],
        );
        const triggerImpact = (interval, time, point, normal, color) => {
            const slot = chooseOldestSlot(impactSlots);
            slot.active = true;
            slot.birth = time;
            slot.interval = interval;
            slot.origin.copy(point);
            slot.normal.copy(normal).normalize();
            slot.color.copy(color);
            slot.sparkColor.value.set(color.r, color.g, color.b);
            // Ash grey, not soot black: on a Dark Storm scene near-black smoke
            // vanished entirely ("nothing at all except some tiny sparks").
            slot.puffColor.value.set(
                0.16 + color.r * 0.10,
                0.17 + color.g * 0.10,
                0.185 + color.b * 0.11,
            );
            slot.puffGlowColor.value.set(color.r, color.g, color.b);
            impactBasisAxis.set(Math.abs(normal.x) > 0.8 ? 0 : 1, 0, Math.abs(normal.x) > 0.8 ? 1 : 0);
            impactBasisTangent.crossVectors(impactBasisAxis, normal).normalize();
            impactBasisBitangent.crossVectors(normal, impactBasisTangent).normalize();
            for (let index = 0; index < IMPACT_SPARK_COUNT; index++) {
                const angle = jsHash(interval * 37.1 + index * 11.7 + 3) * Math.PI * 2;
                const side = 1.5 + jsHash(interval * 41.3 + index * 7.9 + 5) * 7.0;
                const lift = 4.0 + jsHash(interval * 43.7 + index * 13.1 + 7) * 9.5;
                slot.sparkVelocity[index]
                    .copy(normal).multiplyScalar(lift)
                    .addScaledVector(impactBasisTangent, Math.cos(angle) * side)
                    .addScaledVector(impactBasisBitangent, Math.sin(angle) * side);
                slot.sparkLength[index] = 0.07 + jsHash(interval * 47.9 + index * 5.3 + 9) * 0.20;
            }
            for (let index = 0; index < IMPACT_PUFF_COUNT; index++) {
                const angle = jsHash(interval * 53.3 + index * 9.1 + 11) * Math.PI * 2;
                const radius = jsHash(interval * 59.9 + index * 4.7 + 13) * 1.2;
                slot.puffOffset[index]
                    .copy(impactBasisTangent).multiplyScalar(Math.cos(angle) * radius)
                    .addScaledVector(impactBasisBitangent, Math.sin(angle) * radius)
                    .addScaledVector(normal, 0.30 + jsHash(interval * 61.7 + index * 8.3 + 15) * 0.75);
                slot.puffDrift[index]
                    .copy(impactBasisTangent).multiplyScalar((jsHash(interval * 67.1 + index * 3.7 + 17) - 0.5) * 0.75)
                    .addScaledVector(impactBasisBitangent, (jsHash(interval * 71.3 + index * 6.1 + 19) - 0.5) * 0.75)
                    .addScaledVector(normal, 0.45 + jsHash(interval * 73.9 + index * 2.9 + 21) * 0.75);
                // Compact steam/dust bodies spread and rise after contact.
                slot.puffSize[index] = 0.65 + jsHash(interval * 79.7 + index * 10.7 + 23) * 1.15;
            }

            const scorch = chooseOldestSlot(scorchSlots);
            scorch.active = true;
            scorch.birth = time;
            scorch.strikeColor.copy(color);
            scorch.mesh.position.copy(point).addScaledVector(normal, 0.018);
            scorch.mesh.quaternion.setFromUnitVectors(impactLocalZ, normal);
            const scorchSize = 0.9 + jsHash(interval * 83.9 + 29) * 1.2;
            scorch.mesh.scale.set(scorchSize, scorchSize, scorchSize);
            scorch.mesh.visible = true;
            return slot;
        };

        const updateImpactPool = (time, camera) => {
            for (const slot of impactSlots) {
                if (!slot.active) continue;
                if (time < slot.birth) { slot.active = slot.sparks.visible = slot.puffs.visible = false; continue; }
                const age = time - slot.birth;
                const sparkLife = 0.82;
                if (age < sparkLife) {
                    slot.sparks.visible = true;
                    slot.sparkAlpha.value = Math.max(0, 1 - age / sparkLife);
                    for (let index = 0; index < IMPACT_SPARK_COUNT; index++) {
                        const velocity = slot.sparkVelocity[index];
                        impactScratchPosition.copy(slot.origin)
                            .addScaledVector(velocity, age)
                            .addScaledVector(slot.normal, -4.9 * age * age);
                        impactScratchDirection.copy(velocity)
                            .addScaledVector(slot.normal, -9.8 * age)
                            .normalize();
                        impactScratchQuaternion.setFromUnitVectors(impactLocalY, impactScratchDirection);
                        impactScratchScale.set(
                            0.038,
                            slot.sparkLength[index] * (1 - age / sparkLife * 0.65),
                            0.038,
                        );
                        impactScratchMatrix.compose(
                            impactScratchPosition, impactScratchQuaternion, impactScratchScale,
                        );
                        slot.sparks.setMatrixAt(index, impactScratchMatrix);
                    }
                    slot.sparks.instanceMatrix.needsUpdate = true;
                } else {
                    slot.sparks.visible = false;
                    slot.sparkAlpha.value = 0;
                }

                const puffLife = 4.5;
                if (age < puffLife && camera) {
                    slot.puffs.visible = true;
                    // Extinction and lifetime fade live in the shader; JS
                    // supplies the fast rise and particle motion.
                    const rise = Math.min(1, age / 0.15);
                    slot.puffAlpha.value = rise;
                    slot.puffAge.value = age;
                    slot.puffAge01.value = age / puffLife;
                    for (let index = 0; index < IMPACT_PUFF_COUNT; index++) {
                        impactScratchPosition.copy(slot.origin)
                            .add(slot.puffOffset[index])
                            .addScaledVector(slot.puffDrift[index], age)
                            // hot gas accelerates upward as it cools and slows
                            .addScaledVector(slot.normal, 0.14 * age * age);
                        // fast initial expansion easing off, like the shader's
                        // pow(t, .2) growth — a linear ramp read as inflation
                        const growth01 = Math.pow(age / puffLife, 0.25);
                        const growthJitter = 0.85
                            + jsHash(slot.interval * 97.7 + index * 6.7 + 31) * 0.5;
                        const size = slot.puffSize[index]
                            * (0.6 + growth01 * 1.5 * growthJitter);
                        impactScratchScale.set(size, size, size);
                        // slow per-instance roll in the view plane: identical
                        // billboard orientations made the cluster read as one
                        // rigid object instead of independent smoke bodies
                        const roll = jsHash(slot.interval * 91.3 + index * 12.7 + 27)
                            * Math.PI * 2
                            + (jsHash(slot.interval * 89.1 + index * 15.1 + 33) - 0.5)
                                * 0.45 * age;
                        impactScratchQuaternion.setFromAxisAngle(impactLocalZ, roll)
                            .premultiply(camera.quaternion);
                        impactScratchMatrix.compose(
                            impactScratchPosition, impactScratchQuaternion, impactScratchScale,
                        );
                        slot.puffs.setMatrixAt(index, impactScratchMatrix);
                    }
                    slot.puffs.instanceMatrix.needsUpdate = true;
                } else {
                    slot.puffs.visible = false;
                    slot.puffAlpha.value = 0;
                }
                if (age >= puffLife) slot.active = false;
            }
            for (const scorch of scorchSlots) {
                if (!scorch.active) continue;
                if (time < scorch.birth) { scorch.active = scorch.mesh.visible = false; continue; }
                const age = time - scorch.birth;
                if (age >= SCORCH_LIFETIME) {
                    scorch.active = false;
                    scorch.mesh.visible = false;
                    scorch.alpha.value = 0;
                    continue;
                }
                const hot = Math.max(0, 1 - age / 1.4);
                const fade = age <= 65 ? 1 : Math.max(0, 1 - (age - 65) / 25);
                // (snow does not burn black, and what falls covers the mark: left as it was, it lay on the white like a shadow of nothing)
                scorch.alpha.value = (0.62 - hot * 0.10) * fade * (1 - u.snowCover.value);
                scorch.color.value.set(
                    0.018 + scorch.strikeColor.r * 0.22 * hot,
                    0.011 + scorch.strikeColor.g * 0.18 * hot,
                    0.007 + scorch.strikeColor.b * 0.14 * hot,
                );
                scorch.mesh.visible = true;
            }
        };

        const strikeRaycaster = new T3.Raycaster();
        const strikeRayHits = [];
        const strikeRayOrigin = V(0, 0, 0);
        const strikeRayDirection = V(0, -1, 0);
        const strikeForward = V(0, 0, -1);
        const strikeNormal = V(0, 1, 0);
        const strikePoint = V(0, 0, 0);
        const strikeNormalMatrix = new T3.Matrix3();
        const strikeInstanceMatrix = new T3.Matrix4();
        const strikeWorldMatrix = new T3.Matrix4();
        const localStrikeHit = {
            point: strikePoint,
            normal: strikeNormal,
            kind: 'surface',
            object: null,
        };
        let lastLocalStrikeAt = -Infinity;
        let debugForcedStrikePending = false;
        const strikeRoots = () => {
            const value = typeof opts.strikeTargets === 'function'
                ? opts.strikeTargets()
                : opts.strikeTargets;
            if (!value) return [];
            return (Array.isArray(value) ? value : [value]).filter(Boolean);
        };
        const blockedStrikeReceiver = (object) => {
            let node = object;
            while (node) {
                if (node.visible === false || node.userData?.noLightningStrike) return true;
                if (/orb|emitter|beam|fastener|decal|foliage|vegetation|cactus|joshua/i.test(node.name ?? '')) return true;
                node = node.parent;
            }
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            const material = materials[0];
            return !material || material.visible === false || material.transparent === true
                || Number(material.opacity ?? 1) < 0.95 || material.depthWrite === false;
        };
        const worldHitNormal = (hit) => {
            if (!hit?.face?.normal || !hit.object) return null;
            strikeWorldMatrix.copy(hit.object.matrixWorld);
            if (hit.object.isInstancedMesh && Number.isInteger(hit.instanceId)) {
                hit.object.getMatrixAt(hit.instanceId, strikeInstanceMatrix);
                strikeWorldMatrix.multiplyMatrices(hit.object.matrixWorld, strikeInstanceMatrix);
            }
            strikeNormalMatrix.getNormalMatrix(strikeWorldMatrix);
            return strikeNormal.copy(hit.face.normal).applyNormalMatrix(strikeNormalMatrix).normalize();
        };
        const fallbackTerrainStrike = (x, z, camera) => {
            if (typeof opts.strikeHeightAt !== 'function') return null;
            const playerDistance = Math.hypot(x - camera.position.x, z - camera.position.z);
            if (playerDistance < LOCAL_STRIKE_PLAYER_GUARD) return null;
            const epsilon = 0.75;
            const y = Number(opts.strikeHeightAt(x, z));
            const xLo = Number(opts.strikeHeightAt(x - epsilon, z));
            const xHi = Number(opts.strikeHeightAt(x + epsilon, z));
            const zLo = Number(opts.strikeHeightAt(x, z - epsilon));
            const zHi = Number(opts.strikeHeightAt(x, z + epsilon));
            if (![y, xLo, xHi, zLo, zHi].every(Number.isFinite)) return null;
            strikeNormal.set(
                -(xHi - xLo) / (epsilon * 2),
                1,
                -(zHi - zLo) / (epsilon * 2),
            ).normalize();
            if (strikeNormal.y < 0.72) return null;
            strikePoint.set(x, y, z);
            localStrikeHit.kind = 'terrain_heightfield';
            localStrikeHit.object = null;
            return localStrikeHit;
        };
        const findLocalStrike = (interval, camera, { preferForward = false } = {}) => {
            const roots = strikeRoots();
            // A heightfield fallback is intentionally valid even when every
            // visual terrain chunk is culled or no raycast root is registered.
            // Returning here used to defeat that fallback completely.
            if (!camera) return null;
            for (const root of roots) root.updateWorldMatrix?.(true, true);
            camera.getWorldDirection?.(strikeForward);
            strikeForward.y = 0;
            if (strikeForward.lengthSq() < 1e-5) strikeForward.set(0, 0, -1);
            strikeForward.normalize();
            const cloudTop = sky
                ? Number(sky.uniforms.cloudStart.value) + Number(sky.uniforms.cloudHeight.value) + 100
                : 1200;
            for (let candidate = 0; candidate < 8; candidate++) {
                const angleSpan = preferForward ? 0.28 : 0.84;
                const angle = (jsHash(interval * 89.3 + candidate * 17.1 + 31) - 0.5) * Math.PI * angleSpan;
                const radius = preferForward
                    ? FORCED_LOCAL_STRIKE_MIN_RADIUS
                        + jsHash(interval * 97.7 + candidate * 13.7 + 37)
                            * (FORCED_LOCAL_STRIKE_MAX_RADIUS
                                - FORCED_LOCAL_STRIKE_MIN_RADIUS)
                    : 45 + jsHash(interval * 97.7 + candidate * 13.7 + 37) * 125;
                const ca = Math.cos(angle), sa = Math.sin(angle);
                const dx = strikeForward.x * ca - strikeForward.z * sa;
                const dz = strikeForward.x * sa + strikeForward.z * ca;
                const x = camera.position.x + dx * radius;
                const z = camera.position.z + dz * radius;
                strikeRayOrigin.set(x, Math.max(cloudTop, camera.position.y + 700), z);
                strikeRaycaster.set(strikeRayOrigin, strikeRayDirection);
                strikeRaycaster.near = 0;
                strikeRaycaster.far = Math.max(2400, strikeRayOrigin.y + 1200);
                strikeRayHits.length = 0;
                strikeRaycaster.intersectObjects(roots, true, strikeRayHits);
                for (const hit of strikeRayHits) {
                    if (blockedStrikeReceiver(hit.object)) continue;
                    const normal = worldHitNormal(hit);
                    if (!normal || normal.y < 0.72) continue;
                    const playerDistance = Math.hypot(
                        hit.point.x - camera.position.x,
                        hit.point.z - camera.position.z,
                    );
                    if (playerDistance < LOCAL_STRIKE_PLAYER_GUARD) continue;
                    strikePoint.copy(hit.point);
                    localStrikeHit.kind = hit.object.name || 'upward_surface';
                    localStrikeHit.object = hit.object;
                    return localStrikeHit;
                }
                const terrainHit = fallbackTerrainStrike(x, z, camera);
                if (terrainHit) return terrainHit;
            }
            return null;
        };

        // ---------------- wetness material response ----------------
        // Hoskins-style hash: fract-product hashes correlate along the
        // lattice at large world coordinates — puddle shapes turned into
        // grid-aligned blocks that read as low-res (same fix as the waves)
        const wrapped = new Set();
        const wrappedRoots = new Map();
        const receiverMeshes = new WeakSet();       // (weak: land that a host streams in must be let go when it leaves)
        const receiverNames = [];
        const wetnessStats = {
            projection: 'per-fragment-world-position-and-world-normal',
            supportsArbitraryUpwardGeometry: true,
            wrappedMaterials: 0,
            receiverMeshes: 0,
            receiverNames,
            wetness: 0,
            puddleStrength: Number(u.puddleK.value),
        };
        const registerReceiver = (receiver) => {
            if (!receiver?.isMesh || receiverMeshes.has(receiver)) return;
            receiverMeshes.add(receiver);
            if (receiverNames.length < 96) receiverNames.push(receiver.name || receiver.uuid || '(unnamed mesh)');
            wetnessStats.receiverMeshes++;
        };
        const wrapMaterial = (mat, receiver = null) => {
            if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial
                || mat.isMeshStandardNodeMaterial || mat.isMeshPhysicalNodeMaterial)) return false;
            registerReceiver(receiver);
            if (wrapped.has(mat)) return false;
            wrapped.add(mat);
            const before = {
                colorNode: mat.colorNode,
                roughnessNode: mat.roughnessNode,
                metalnessNode: mat.metalnessNode,
                normalNode: mat.normalNode,
                aoNode: mat.aoNode,
                positionNode: mat.positionNode,
                setupVariants: mat.setupVariants,
                setupLightingModel: mat.setupLightingModel,
            };
            // A shared material may be used on a roof, a sheltered floor, and
            // foliage. Receiver flags must follow the draw, not the first mesh.
            // (Marks like these hardly ever change. Where draws are recorded, a few things in turn are asked for them: `inTurn`, vendor/three/EANPA_PATCHES.md.)
            const seldom = (node) => Object.assign(node, { inTurn: true });
            const wetGate = seldom(uniform(1).onObjectUpdate(({ object }) =>
                object.userData.noWet || mat.userData?.noWet ? 0
                    : Math.max(0, Math.min(1, object.userData.wetnessFactor ?? 1))));
            // Leaves hold no pools: a material that says so gets a shader without them, half as long.
            const pools = !mat.userData?.noPuddles;
            const puddleGate = seldom(uniform(1).onObjectUpdate(({ object }) =>
                object.userData.noPuddles || mat.userData?.noPuddles ? 0 : 1));
            // No snow on what is marked so, or on anything it belongs to: hands, a car that drives. A material that says so
            // gets a shader without any.
            const snows = !(mat.userData?.noSnow || mat.userData?.noWet);
            const spared = (object) => { for (let o = object; o; o = o.parent) if (o.userData.noSnow) return true; return object.userData.noWet === true; };
            // (snowPaint: the leaves of a dressed plant take their snow from it)
            const snowGate = seldom(uniform(1).onObjectUpdate(({ object }) => mat.userData?.noSnow || mat.userData?.noWet || spared(object) ? 0 : Math.max(0, Math.min(1, object.userData.wetnessFactor ?? 1)) * (mat.userData?.snowPaint ?? 1))), snowCapped = seldom(uniform(0).onObjectUpdate(({ object }) => (object.userData.snowCapped ? 1 : 0)));
            // Exposure and pooling use the mesh slope, before its mapped/wet
            // normal. Using normalWorld here recursively asks normalNode for
            // the same puddle mask and leaves dry receivers with a zero normal.
            // (Functions: rain and snow ask in branches of their own, and a shared
            // node would be computed in the first of them only.)
            const incidence = () => clamp(dot(normalWorldGeometry, surfaceField.uniforms.sourceDirection), 0, 1);
            const exposure = () => surfaceField.visibilityAt(positionWorld,
                float(0.06).add(float(1).sub(incidence()).mul(0.28)));
            const viewDistance = () => length(positionWorld.sub(cameraPosition));
            // Metres of ground that one pixel covers, longer where it is seen at a low angle.
            const footprint = () => {
                const away = positionWorld.sub(cameraPosition), far = length(away);
                return far.mul(u.pixelWorldScale).div(sqrt(clamp(abs(dot(away, normalWorldGeometry)).div(max(far, 0.01)), 0.02, 1)));
            };
            // A pattern of `size` metres is drawn while a pixel is clearly smaller than it.
            const seen = (size, foot) => smoothstep(size * 0.16, size * 0.5, foot).oneMinus();
            // Normalize color roots to RGBA once. TSL supplies alpha=1 for a
            // vec3 root and retains atlas alpha for a vec4 root, so every wet
            // color operation can remain RGB without accidentally promoting a
            // puddle's vec3 color to opaque vec4.
            const baseColor4 = vec4(mat.colorNode ?? materialColor);
            const baseRgb = baseColor4.rgb;
            const baseRough = mat.roughnessNode ?? materialRoughness;
            const baseMetal = mat.metalnessNode ?? materialMetalness;
            const baseNormal = mat.normalNode ?? T3.materialNormal;
            // x how wet, y standing water, z how thick the film is on wet ground, w how deep the water
            const wetMasks = Fn(() => {
                // Keep shared geometric-normal evaluation outside the dry
                // branch, including derivative normals on flat-shaded meshes.
                normalWorldGeometry.toVar();
                const masks = vec4(0).toVar();
                T3.If(u.wetness.greaterThan(0.001).or(u.surfaceWater.greaterThan(0.06)), () => {
                    const moisture = accumulation.sample(positionWorld).toVar(), at = positionWorld.xz.toVar(), foot = footprint().toVar();
                    const open = wetGate.mul(exposure()).toVar();
                    // Ground takes water up and gives it off unevenly: halfway between dry and
                    // soaked its hollows are dark and the grains between them are pale.
                    const grain = mix(float(0.5), vnoise2(at.mul(0.83)), seen(1.2, foot)).mul(0.55)
                        .add(mix(float(0.5), vnoise2(at.mul(6.1)), seen(0.16, foot)).mul(0.45)).mul(0.5).toVar();
                    // (water runs down a trunk: it is wet on every side)
                    const damp = smoothstep(grain, grain.add(0.5), moisture.x).mul(max(incidence().pow(0.75), mat.userData?.wetAllRound ? 0.8 : 0)).toVar();
                    if (!pools) { masks.assign(vec4(damp.mul(open), 0, clamp(moisture.y.mul(0.45), 0, 1), 0)); return; }
                    // puddle mask: threshold value noise near its MIDDLE, never its
                    // max — near-max iso-contours of value noise are blobs centered
                    // on the lattice points in a grid arrangement (square puddles,
                    // regardless of hash quality). The coarse octave also WARPS the
                    // fine octave's domain so outlines meander instead of gridding.
                    const warp = vec2(
                        vnoise2(at.mul(0.045)),
                        vnoise2(at.mul(0.045).add(vec2(37.7, 11.3)))
                    ).sub(0.5).mul(2.2);   // gentle wobble only — strong warp smears puddles into stripes
                    // Authored cavity masks can replace the procedural fallback on
                    // arbitrary assets; 1 marks a depression that fills first.
                    const cavity = (mat.userData?.puddleMaskNode ?? clamp(vnoise2(at.mul(0.35).add(warp))
                        .add(vnoise2(at.mul(0.09)).mul(0.6)).div(1.6), 0, 1)
                        // the small unevenness of the ground frays the water's edge
                        .add(vnoise2(at.mul(2.3)).sub(0.5).mul(0.11).mul(seen(0.45, foot)))
                        .add(vnoise2(at.mul(8.9)).sub(0.5).mul(0.035).mul(seen(0.11, foot)))
                        // and grains stand out of the shallows
                        .add(vnoise2(at.mul(34)).sub(0.5).mul(0.05).mul(seen(0.03, foot)))).toVar();
                    // The water stands at a level: it falls as a puddle dries, so the
                    // puddle shrinks and leaves a dark rim instead of turning pale.
                    const level = mix(float(1.04), float(0.64), pow(max(moisture.y, 0.0001), 0.45)).toVar();
                    // distance-faded: procedural puddle detail aggregates at grazing
                    // distance into a merged swamp read (no mips on procedural
                    // noise) — far wet ground should read as uniform sheen instead
                    const holds = smoothstep(0.985, 0.998, normalWorldGeometry.y).mul(u.puddleK).mul(puddleGate).mul(open)
                        .mul(smoothstep(160, 450, viewDistance()).oneMinus()).mul(smoothstep(0.015, 0.09, moisture.y)).toVar();
                    const water = smoothstep(level, level.add(clamp(foot.mul(0.30), 0.02, 0.20)), cavity).mul(holds);
                    const shore = smoothstep(level.sub(0.16), level, cavity).mul(holds).toVar();
                    const wet = max(damp.mul(open), shore).toVar();
                    masks.assign(vec4(wet, water, clamp(shore.mul(0.85).add(moisture.y.mul(0.45)), 0, 1),
                        smoothstep(0, 0.16, cavity.sub(level))));
                });
                return masks;
            })();
            // What the rain's own field knows about snow here, for beyond the window of the snow's pictures. x: how much of the sky it
            // sees, y: metres above the ground that a steep face rises from, z w: how the land slopes, buried steps as one slope
            const lying = Fn(() => {
                const n = normalWorldGeometry.toVar();
                const known = vec4(1, 1000, 0, 0).toVar();
                T3.If(u.snowCover.greaterThan(0.002), () => {
                    known.assign(surfaceField.snowAt(positionWorld, n));
                    // (Farther out than that picture reaches, whoever built the thing may know what lies below a place: a stair its steps.)
                    const floor = mat.userData?.snowFloor?.(positionWorld);
                    if (floor) known.y.assign(T3.select(known.y.greaterThan(900), positionWorld.y.sub(floor), known.y));
                });
                return known;
            })().toVar();
            // Between patches of snow the ground is wet from what melts.
            const thaw = smoothstep(0, 0.25, u.snowCover).mul(0.85).mul(wetGate).mul(incidence().pow(0.75)).mul(lying.x);
            const upMask = max(wetMasks.x, thaw).toVar(), puddle = pools ? wetMasks.y.mul(float(1).sub(baseMetal)) : float(0);
            // Porous dielectric surfaces darken when filled with water: light that
            // would have left the dry surface is thrown back into it by the film
            // (Angstrom's rule for an index of 1.33). Dark colours lose more than
            // pale ones, so wet ground is also richer in colour. Metal keeps its
            // authored conductor response; it does not turn black.
            // (A leaf takes no water up: it shines and stays as light as it is.)
            const cutOut = mat.alphaTest > 0 || !!mat.alphaTestNode || !!mat.alphaMap, leaf = !pools && (cutOut || mat.userData?.snowSoft === true);
            const porosity = Math.max(0, Math.min(1, mat.userData?.wetPorosity ?? (leaf ? 0.15 : 0.65)));
            const soaked = baseRgb.div(max(baseRgb.mul(-0.77).add(1.77), 0.5)).mul(0.90);
            const wetCol = mix(baseRgb, soaked, upMask.mul(Math.min(1, porosity * 1.45)).mul(float(1).sub(baseMetal)))
                .mul(mix(vec3(1, 1, 1), u.wetTint, upMask.mul(0.6)));
            // Puddles receive sky through Three's native cloud PMREM/IBL and
            // local geometry through SSR. The metalness/roughness TSL
            // registers carry the final mapped values into the shared scene
            // G-buffer without a per-material override. Water is a dielectric:
            // Schlick fresnel
            // (F0≈0.0204 for IOR 1.333) makes it a mirror toward grazing. Top-down, a
            // puddle is shallow water over the ground: albedo shows the
            // water-deepened wet ground (the "see-through" read), reflection
            // fades to a sheen. Distant ground is inherently grazing, so far
            // puddles go full mirror — the classic wet-road look.
            // Do not paint Fresnel into albedo or metalness. Three's native
            // dielectric BRDF already supplies angle-dependent PMREM/SSR.
            // The former near-white injection plus metalness=fresnel could
            // saturate broad wet terrain during a lightning flash.
            const waterFloor = wetCol.mul(mix(float(0.92), float(0.66), wetMasks.w));
            const finalWetRgb = mix(wetCol, waterFloor, puddle);
            // Weather color must not replace the alpha channel used by
            // foliage/decals for cutout silhouettes. Losing it turns distant
            // crossed cards into solid rectangular planes.
            // Snow lies on whatever the sky can see (see snow_paint.js). Like the water masks it
            // costs nothing while there is none.
            const thins = snows ? smoothstep(0.5, 1, snowDepth.near(positionWorld.xz)).oneMinus().toVar() : null;
            const snowLies = snows ? snowPaint.lies({ steps: mat.userData?.snowSteps ? { ...mat.userData.snowSteps, there: mat.userData.snowFloor?.(positionWorld).greaterThan(-9000) } : null, slopes: lying.zw, seen: (beyond, foot) => snowDepth.seen(positionWorld, normalWorldGeometry, beyond, foot), gate: snowGate, capped: snowCapped, beyond: lying.x, sheet: mat.side === T3.DoubleSide && !cutOut, card: mat.side === T3.DoubleSide && cutOut,
                // (the sheet buries by itself whatever is lower than it is deep; where it sinks toward its end the paint takes that over)
                above: lying.y.div(max(thins, 1e-3)).add(thins.lessThan(0.002).select(1000, 0)) }) : null;
            if (snows) snowPaint.fills(mat, snowLies);
            // Caps on smooth, rounded things far out. (Seen from above they are as high as they are without snow.)
            const caps = snows && !!mat.userData?.snowCaps, seenBare = caps && !mat.userData.rainCapturePositionNode;
            if (caps) {
                if (seenBare) mat.userData.rainCapturePositionNode = mat.positionNode ?? T3.positionLocal;
                mat.positionNode = snowPaint.capped(mat.positionNode, { near: (xz) => snowDepth.near(xz), gate: snowGate });
            }
            const snowed = (below, white) => snowLies ? mix(below, white, snowLies.w) : below;
            // (A shadow asks for the alpha alone. Without this its shader would hold all of the rest as well.)
            const seenColour = vec4(snowed(finalWetRgb, snowLies && snowPaint.colour(snowLies)), baseColor4.a);
            mat.colorNode = Fn((builder) => builder.material?.isShadowPassMaterial ? vec4(0, 0, 0, baseColor4.a) : seenColour)();
            // A film of water levels the grain of a surface; it never roughens a smooth one.
            const wetRough = min(baseRough, mix(baseRough.mul(0.76), max(float(0.13), baseRough.mul(0.36)), wetMasks.z));
            mat.roughnessNode = snowed(mix(mix(baseRough, wetRough, upMask),
                float(0.045).add(u.rainK.mul(smoothstep(4, 20, viewDistance()).mul(0.09).add(0.03))), puddle), snowPaint.roughness);
            // Water remains dielectric; low roughness provides its native
            // Fresnel reflection without a metallic or white-albedo shortcut.
            mat.metalnessNode = mix(baseMetal, float(0), snowLies ? max(puddle, snowLies.w) : puddle);
            // Expanding capillary rings perturb the water normal, so the
            // reflected scene breaks up naturally without white painted rings:
            // drops of three sizes, close together, each ring in another place
            // than the last. Fade subpixel ripples before they can shimmer at
            // distance; there the water is rougher instead.
            const rippleSlope = !pools ? vec2(0) : Fn(([worldXZ]) => {
                const result = vec2(0).toVar();
                T3.If(u.rainK.greaterThan(0.001).and(u.surfaceWater.greaterThan(0.06)), () => {
                    for (const [size, rate, offset] of [[0.62, 1.5, 0], [0.41, 2.1, 0.537], [0.27, 2.9, 0.271]]) {
                        const p = worldXZ.div(size).add(offset).toVar(), cell = floor(p).toVar();
                        const beat = u.time.mul(rate).add(hash2(cell.add(19.3))).toVar(), phase = fract(beat).toVar(), drop = floor(beat).toVar();
                        const center = vec2(hash2(cell.add(drop.mul(0.37))), hash2(cell.add(drop.mul(0.53)).add(47.1))).mul(0.4).add(0.3);
                        const delta = fract(p).sub(center).mul(size).toVar();
                        const radius = length(delta).add(0.0001).toVar();
                        const wave = radius.sub(phase.mul(size * 0.29).add(0.008)).toVar();
                        const envelope = exp(wave.mul(wave).mul(-2600)).mul(smoothstep(0.02, 0.10, phase)).mul(float(1).sub(phase).pow(2))
                            .mul(T3.step(hash2(cell.add(drop.mul(0.71)).add(7.7)), u.rainK.mul(1.1).add(0.05)));
                        result.addAssign(delta.div(radius).mul(cos(wave.mul(210))).mul(envelope).mul(0.09));
                    }
                    // Existing puddles can remain after a cloud passes, but new
                    // impacts stop with its rain supply, just like airborne drops. (It was worked out
                    // from the same decks and showers, and the material has it at hand: asking the sky
                    // again would cost another texture, and a browser gives a material sixteen.)
                    if (sky) result.mulAssign(accumulation.supply(positionWorld));
                });
                return result;
            })(positionWorld.xz).mul(float(1).sub(smoothstep(6, 20, viewDistance())));
            const waterWorldNormal = normalize(vec3(rippleSlope.x.negate(), 1, rippleSlope.y.negate()));
            const waterViewNormal = T3.cameraViewMatrix.mul(vec4(waterWorldNormal, 0)).xyz;
            mat.normalNode = normalize(snowed(mix(baseNormal, waterViewNormal, puddle), snowLies && snowPaint.normal(snowLies)));
            const snowShine = snowLies ? snowPaint.light(mat, snowLies) : null;
            const setupVariants = before.setupVariants
                ?? (mat.isMeshPhysicalMaterial ? T3.MeshPhysicalNodeMaterial : T3.MeshStandardNodeMaterial).prototype.setupVariants;
            // Pinned Three r184 keeps its direct-light F0 register internal.
            // Address the same named TSL property so direct and IBL water
            // share IOR 1.333 instead of leaving direct light at dry F0=.04.
            const blendedSpecular=T3.property('color','SpecularColorBlended');
            mat.setupVariants = function (builder) {
                setupVariants.call(this, builder);
                T3.specularColor.assign(mix(T3.specularColor, vec3(0.02037), puddle));
                blendedSpecular.assign(mix(blendedSpecular, vec3(0.02037), puddle));
            };
            const after = Object.fromEntries(Object.keys(before).map(key => [key, mat[key]]));
            wrappedRoots.set(mat, { before, after, snowShine, seenBare, response:{wetness:upMask,puddle,exposure:exposure(),rippleSlope} });
            mat.needsUpdate = true;
            wetnessStats.wrappedMaterials = wrapped.size;
            mat.addEventListener?.('dispose', letGo);
            return true;
        };
        /** Gives a material its own look back, as far as nobody else has changed it since. */
        const unwrap = (mat) => {
            const { before, after, snowShine, seenBare } = wrappedRoots.get(mat);
            if (seenBare) delete mat.userData.rainCapturePositionNode;
            for (const key of Object.keys(before)) {
                if (mat[key] !== after[key]) continue;
                if (before[key] === undefined) delete mat[key];
                else mat[key] = before[key];
            }
            snowShine?.off();
            mat.needsUpdate = true;
        };
        // (what a host throws away has to leave the memory, with its pictures)
        const letGo = ({ target: mat }) => { mat.removeEventListener?.('dispose', letGo); if (wrappedRoots.has(mat)) unwrap(mat); wrapped.delete(mat); wrappedRoots.delete(mat); };
        // Materials still waiting to be wrapped, drained a few per frame by update().
        let wetPending = null;
        let wetWrappedCount = 0;

        /**
         * Install wetness on every eligible material in the scene.
         *
         * BUDGETED ON PURPOSE. Wrapping rewrites colorNode/roughnessNode/
         * metalnessNode and sets needsUpdate, which on WebGPU invalidates that
         * material's WGSL and forces a pipeline rebuild. Doing the whole scene in
         * one call marks every material dirty in the same frame, so the NEXT frame
         * compiles every pipeline back to back — terrain, temple, vegetation, rocks
         * — and the app locks solid for tens of seconds with nothing on screen to
         * say it is still alive. The total work is identical either way; what
         * matters is that it is SPREAD, so the frame loop keeps running and wetness
         * simply arrives over about a second instead of after a freeze.
         *
         * @param opts2.budget materials per frame. Infinity restores the old
         *        all-at-once behaviour — appropriate when pre-warming behind a
         *        loading screen, where a stall is expected and there is no
         *        interactivity to protect.
         */
        const wrapScene = (opts2 = {}) => {
            const budget = opts2.budget ?? 4;
            const queue = [];
            scene.traverse((o) => {
                if (!o.isMesh || o.userData.noWet) return;
                if (sky && sky.domes && sky.domes.includes(o)) return;
                const mats = Array.isArray(o.material) ? o.material : [o.material];
                for (const m of mats) queue.push([m, o]);
            });
            // (first the sky, then the weather: they hook into the same light, always in this order)
            if (sky && sky.wrapCloudShadows) sky.wrapCloudShadows(scene);
            wetWrappedCount = 0;
            if (budget === Infinity || !(budget > 0)) {
                for (const [m, o] of queue) if (wrapMaterial(m, o)) wetWrappedCount++;
                wetPending = null;
                console.log(`[weather] wetness wrapped ${wetWrappedCount} materials (synchronous)`);
            } else {
                wetPending = queue;
                console.log(`[weather] wetness wrapping ${queue.length} materials at ${budget}/frame`);
            }
            return wetWrappedCount;
        };

        /** Drain a slice of the wrap queue. Called once per update(). */
        const drainWetWrap = (budget = 4) => {
            if (!wetPending) return;
            let done = 0;
            while (wetPending.length && done < budget) {
                const [m, o] = wetPending.shift();
                if (wrapMaterial(m, o)) { wetWrappedCount++; done++; }
            }
            if (!wetPending.length) {
                wetPending = null;
                console.log(`[weather] wetness wrapped ${wetWrappedCount} materials`);
            }
        };

        const state = { name: 'clear', k: 1, def: WEATHER.clear };
        const snowGlow = Object.assign(new T3.Color(), { addScaledColor(c, k) { this.r += c.r * k; this.g += c.g * k; this.b += c.b * k; return this; } });
        let disposed = false;
        let lastMotionT = null;
        let totalFallDistance = 0;
        const totalWindDistance = V(0, 0, 0);
        let blown = 0;                          // metres the wind has gone in all, whichever way
        const drawingBufferSize = new T3.Vector2();
        const diagnostics = {
            version: 'weather-acceptance-v3',
            transition: {
                active: false,
                from: 'clear',
                target: 'clear',
                durationSeconds: 0,
                elapsedSeconds: 0,
                rawProgress: 1,
                easedProgress: 1,
            },
            motion: {
                integration: 'positive-delta-time-velocity',
                verticalDirection: 'downward-only',
                fallVelocity: 0,
                lastDeltaSeconds: 0,
                totalFallDistance: 0,
                totalWindDistance: [0, 0],
                fallPhase: 0,
                windOffset: [0, 0],
            },
            precipitation: {
                fieldShape: 'camera-centred-circular-feather',
                darkstormCoverage: 'sealed-canopy-independent',
                volumetricCurtains: true,
                featherInnerRadius: RAD * 0.70,
                featherOuterRadius: RAD,
                opacityBaseRange: [0.46, 0.84],
                sceneLightResponsive: true,
                rainPopulation: N_RAIN,
                splashPopulation: N_SPLASH,
                rainVisible: false,
                intensity: 0,
                sceneLight: 1,
                sceneColor: [0.72, 0.78, 0.86],
            },
            lightning: {
                schedule: 'deterministic-separated-events-bounded-return-strokes',
                palette: 'standard',
                paletteWeights: LIGHTNING_PALETTES,
                cadence: LIGHTNING_CADENCE,
                eventCount: 0,
                activeEvent: false,
                activeStrokeCount: 0,
                eventElapsedSeconds: 0,
                nextEventAtSeconds: null,
                lastEventGapSeconds: null,
                activeStyle: 'white',
                flash: 0,
                lastStrike: null,
                sceneLight: {
                    peakIntensity: LIGHTNING_LIGHT_PEAK,
                    distance: LIGHTNING_LIGHT_RANGE,
                    decay: 2,
                    shadows: false,
                },
                localImpact: {
                    cooldownSeconds: LOCAL_STRIKE_COOLDOWN,
                    playerGuardMeters: LOCAL_STRIKE_PLAYER_GUARD,
                    upwardNormalMinimum: 0.72,
                    effectSlots: IMPACT_POOL_SIZE,
                    sparkInstancesPerSlot: IMPACT_SPARK_COUNT,
                    puffInstancesPerSlot: IMPACT_PUFF_COUNT,
                    scorchSlots: SCORCH_POOL_SIZE,
                    scorchLifetimeSeconds: SCORCH_LIFETIME,
                    strikes: 0,
                    candidateAttempts: 0,
                    forcedCandidates: 0,
                    firstCandidateWithinEvents: LIGHTNING_CADENCE.darkstorm.firstLocalCandidateWithinEvents,
                    maxRemoteEvents: LIGHTNING_CADENCE.darkstorm.maxRemoteEventsBetweenLocalCandidates,
                    remoteEventsSinceStrike: 0,
                    raycastMisses: 0,
                    lastSurfaceDamage: null,
                },
            },
            wetness: wetnessStats,
            surfaceCapture: surfaceField.stats,
            accumulation:accumulation.stats,
            listener:listener.stats,
        };
        // ---- smooth weather transitions: lerp every uniform setWeather touches
        // plus a BLENDED live state.def, so per-frame readers (palette greying,
        // lightning probability, ring-cloud coverage) ease instead of popping
        const _transScalars = () => {
            const s = [u.rainK, u.wetTarget, u.denseA, u.streakLen, u.fallMul, u.dashK, u.cellLo, u.cellHi, u.snowK, u.sandK];
            if (sky) s.push(sky.uniforms.cloudDim, sky.uniforms.cloudRadiance, sky.uniforms.sunDiscI, sky.uniforms.precipK, sky.uniforms.precipLo, sky.uniforms.precipHi,
                sky.uniforms.largeT, sky.uniforms.largeA, sky.uniforms.weatherT, sky.uniforms.finalMul,
                sky.uniforms.wScale, sky.uniforms.dScale, sky.uniforms.cloudStart, sky.uniforms.cloudHeight, sky.uniforms.lightK,
                sky.uniforms.wispOn, sky.uniforms.wispStrength, sky.uniforms.wispOpacity, sky.uniforms.wispFilament, sky.uniforms.stormCanopy,
                sky.uniforms.celestialVisibility,sky.uniforms.cloudWeatherGrey,
                sky.uniforms.cellK, sky.uniforms.cellScale, sky.uniforms.lumpK, sky.uniforms.fineK, sky.uniforms.edge,
                sky.uniforms.foldK, sky.uniforms.scudK, sky.uniforms.rollK, sky.uniforms.relief, sky.uniforms.cloudSunK, sky.uniforms.virgaK);
            return s;
        };
        const _transVecs = () => {
            const v = [u.windVec];
            if (sky) {
                v.push(sky.uniforms.skyWind, sky.uniforms.stretch);
            }
            return v;
        };
        const _capture = () => ({
            s: _transScalars().map((x) => x.value),
            v: _transVecs().map((x) => x.value.clone()),
        });
        const _apply = (a, b, k) => {
            _transScalars().forEach((x, i) => { x.value = a.s[i] + (b.s[i] - a.s[i]) * k; });
            _transVecs().forEach((x, i) => { x.value.lerpVectors(a.v[i], b.v[i], k); });
        };
        const DEF_DEFAULTS = { horMul: 1, under: 1, lens: 0.7, dense: 1, distant: 0, localStrikeChance: 0, cellLo: 0.9, cellHi: 1.45, tornado: 0, front: 0, cloudSun: 1, visibility: Infinity, mistTop: 400, hazeDist: 38000,
            snow: 0, sand: 0, mistBanks: 0, mistLift: 0.25, mistTint: [1, 1, 1], mistShade: 0, mistShadeLight: 1, farFall: 0 };
        // how much of the sky's light the land gets, and how bright land fades into the distance beside a clear day
        const skylight = (d) => d.hemiDim ?? 0.5 + (d.sunDim ?? 1) * 0.5, farLight = (d) => d.far ?? skylight(d);
        // Colour, height and banks of the haze go by what each weather puts into the air: a dust storm that thins out stays brown to the
        // end, for all that still hangs there is dust. (Mixed half and half with a clear day's air, which hides nothing, it passed through grey fog.)
        const HAZE = new Set(['mistTop', 'mistBanks', 'mistLift', 'mistTint']);
        const _lerpDef = (a, b, share) => {
            const out = {}, brings = share / (b.visibility ?? Infinity), hides = (1 - share) / (a.visibility ?? Infinity) + brings, hazy = hides > 1e-9 ? brings / hides : share;
            // Use the union: target presets often omit optional storm fields.
            // Iterating only target keys made distant lightning, horizon
            // darkening, and density snap off at the beginning of a transition.
            for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
                const av = a[key], bv = b[key], k = HAZE.has(key) ? hazy : share;
                if (typeof av === 'number' || typeof bv === 'number') {
                    const fallback = DEF_DEFAULTS[key];
                    const other = (d) => key === 'far' ? farLight(d) : key === 'hemiDim' ? skylight(d) : null;
                    const aa = typeof av === 'number' ? av : (other(a) ?? fallback ?? bv);
                    const bb = typeof bv === 'number' ? bv : (other(b) ?? fallback ?? av);
                    // visibility blends as haze does: by what each metre of air hides
                    if (key === 'visibility') out[key] = 1 / Math.max(1e-12, 1 / aa + (1 / bb - 1 / aa) * k);
                    else out[key] = aa + (bb - aa) * k;
                } else if (Array.isArray(av) || Array.isArray(bv)) {
                    const aa = Array.isArray(av) ? av : (DEF_DEFAULTS[key] ?? bv);
                    const bb = Array.isArray(bv) ? bv : (DEF_DEFAULTS[key] ?? av);
                    out[key] = bb.map((c, i) => aa[i] + (c - aa[i]) * k);
                } else {
                    out[key] = k < 0.5 ? (av ?? bv) : (bv ?? av);
                }
            }
            return out;
        };
        const mist = sky?.mist ?? sharedGroundMist(T3);
        const landAt = (x, z) => Number(opts.strikeHeightAt?.(x, z) ?? NaN), groundAt = (x, z) => landAt(x, z) || 0;          // (landAt: NaN where the host has no land)
        const tornado = sky ? makeTornadoPass(T3, { sky, mist }) : null;
        if (tornado) scene.add(tornado.mesh);
        const vortices = tornado ? makeTornadoKeeper(T3, { pass: tornado, sky, groundAt, dustColor: opts.groundColor ?? opts.dustColor }) : null;
        // Only where the host says that its land is of that kind (dry, flat, open), and then only once weather.dustDevils.enabled is set.
        const devil = sky && opts.dustDevils ? makeDustPass(T3, { sky, mist, funnel: makeFunnel(T3, {
            f: makeFunnelUniforms(T3), billows: T3.texture3D(sky.cloudVolume.shapes.billows), detail: T3.texture3D(sky.cloudVolume.shapes.detail),
        }) }) : null;
        if (devil) scene.add(devil.mesh);
        const dustDevils = devil ? makeDustDevils(T3, { pass: devil, sky, groundAt, clearAt: opts.dustDevils.clearAt }) : null;
        if (devil && opts.dustColor) devil.uniforms.dustColor.value.set(...opts.dustColor);
        const stormFront = sky ? makeStormFront(T3, { sky, along: opts.frontAlong ? V(...opts.frontAlong) : null }) : null;
        const dustFront = sky ? makeDustFront(T3, { sky, mist, name: 'weather_dust_front' }) : null;
        if (dustFront) scene.add(dustFront.mesh);
        if (dustFront && opts.dustColor) dustFront.uniforms.color.value.set(...opts.dustColor);
        const frontWay = V(1, 0, 0), sandWay = V(1, 0, 0), wind = makeWind({ unit: sky?.cloudUnit ?? 1, start: opts.windFrom ?? null });
        let lastCamera = null, cut = false;      // cut: set at once, not blended
        // A storm line lays its numbers over those of the weather below it. These are kept and
        // put back before anything else changes them, so the storm leaves without a trace.
        // `hold`: how far it does so. It grows during a change to the storm front; a change to
        // another weather starts from the numbers as they are and needs no layer any more.
        const laid = [u.rainK, u.wetTarget, u.streakLen, u.fallMul, u.denseA, u.cellLo, u.cellHi, u.snowK, u.sandK,
            ...(sky ? [sky.uniforms.cloudDim, sky.uniforms.celestialVisibility] : [])];
        const gustWind = V(0, 0, 0);
        let below = null, hold = 0, coming = null;      // coming: where the storm line is, as of the last update
        const liftStorm = () => {
            if (!below) return;
            laid.forEach((x, i) => { x.value = below.numbers[i]; });
            u.windVec.value.copy(below.wind);
            state.def = below.def;
            below = null;
        };
        const layStorm = () => {
            const storm = WEATHER.storm, def = state.def, k = state.k, s = coming.share * hold;
            below = { numbers: laid.map((x) => x.value), wind: u.windVec.value.clone(), def };
            const over = (node, value, share = s) => { node.value += (value - node.value) * share; };
            // (the lens opens as its deck covers the view, long before it stands overhead)
            state.def = { ..._lerpDef(def, storm, s), lens: (def.lens ?? 0.7) + (storm.lens - (def.lens ?? 0.7)) * Math.max(s, coming.covers * hold), front: def.front ?? 0, tornado: def.tornado ?? 0, lightning: Math.max(def.lightning ?? 0, storm.lightning * s),
                lightningPalette: def.lightningPalette, clouds: def.clouds, over: def.over };
            over(u.rainK, storm.rain * k, coming.rain * hold);
            over(u.wetTarget, storm.wet * k, coming.rain * hold);
            over(u.streakLen, storm.len); over(u.fallMul, storm.fall); over(u.denseA, storm.dense ?? 1);
            over(u.snowK, 0); over(u.sandK, 0);
            // everywhere, not only under the cells of the weather below
            over(u.cellLo, -0.2); over(u.cellHi, 0.1);
            over(sky.uniforms.cloudDim, Math.max(0.1, 1 - (1 - storm.sunDim) * k));
            over(sky.uniforms.celestialVisibility, 1 - (1 - storm.celestialVisibility) * k);
            u.windVec.value.lerp(gustWind.copy(stormFront.way).multiplyScalar(3.2 * storm.windK * 1.7), coming.gust * hold);
        };
        // The wall of a sandstorm on its way: metres before the viewer, how much of it stands,
        // the dust behind it, and the air and rain from before it, in which the viewer still is.
        // `ownAir`: how much of the weather's own mist shows. There is one mist only, so it
        // clears before the dust behind the wall can be drawn, and comes back once a wall that
        // was called off has sunk.
        let wall = null, ownAir = 1;
        // What the wall does to the light of the land while it passes: the sun behind it, and the dusk under its head. (Numbers of
        // the moment, worked out in update() below; 1 without a wall.)
        const passing = { sun: 1, sky: 1 }, ramp = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
        // The air inside a dust storm has the colour of the host's land, as its wall has. The light in it comes from a blue sky, so its
        // tint has to be stronger than the dust; how bright it is stays as the table says.
        const dustAir = !opts.dustColor ? null : (() => {
            const light = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722, blue = [0.82, 1, 1.31], usual = WEATHER.sandstorm.mistTint, share = light(usual.map((t, i) => t * blue[i])) / light(opts.dustColor);
            return usual.map((t, i) => t + (opts.dustColor[i] * share / blue[i] - t) * 0.7);
        })();
        const airOf = (def) => Object.fromEntries(['visibility', 'mistTop', 'mistBanks', 'mistLift', 'mistTint'].map((key) => [key, def[key] ?? DEF_DEFAULTS[key]]));
        const sys = {
            mist, tornado: vortices, stormFront, dustFront, dustDevils, wind,
            uniforms: u, state, rain: rainInst, splashes:splashInst, bolt, WEATHER, diagnostics,
            rainCellAt,
            getSurfaceNodes(material){return wrappedRoots.get(material)?.response??null;},
            lightningProfile: globalThis.EANPA_LIGHTNING_PROFILE,
            // Debug/inspection: the next lightning event becomes a forced
            // close forward strike (34-58 m ahead), bypassing chance and
            // cooldown, so the impact puff and scorch can be examined. The
            // event itself is pulled to ~0.6 s out — waiting the natural
            // 12-28 s gap made the trigger look dead. Returns whether the
            // active weather can produce lightning at all.
            debugForceLocalStrike() {
                const level = Math.max(0, Number(state.def.lightning) || 0)
                    * Math.max(0, Math.min(1, Number(state.k) || 0));
                if (level <= 0.0001) return false;
                debugForcedStrikePending = true;
                const now = Number.isFinite(lastMotionT) ? lastMotionT : 0;
                if (!Number.isFinite(nextLightningEventAt)
                    || nextLightningEventAt > now + 0.6) {
                    nextLightningEventAt = now + 0.6;
                }
                return true;
            },
            // smooth transition to another weather state over `dur` seconds.
            // Fully agent-tunable — pass 60-120 for a naturally rolling front;
            // the default is a films-scale slow build, NOT the demo-reel pace.
            transitionTo(name, k = 1, dur = 45) {
                const next = WEATHER[LEGACY_STATES[name] ?? name] ?? WEATHER.clear;
                // A storm line goes on laying its numbers over what comes below it; a change
                // to a weather without one takes them along.
                const held = next.front ? hold : 0;
                if (next.front) liftStorm();
                const standing = wall, air = ownAir;
                const fromDef = { ...state.def }, fromK = state.k, fromName = state.name;
                // Dust behind its wall has not changed the viewer's air yet. Once the wall has
                // passed it has changed all of it, however far the numbers have come.
                if (standing) Object.assign(fromDef, standing.ahead > 0 ? standing.air : standing.dust);
                const cloudDome = sky?.domes?.[1] ?? null;
                const fromPreset = sky?.state?.preset ?? null;
                const fromCloudVisible = cloudDome?.visible ?? false;
                const snap = _capture();
                // Writes the targets and swaps the state. This is no cut, but one that was made
                // in this same frame still counts: nobody has shown it yet.
                const pending = cut, line = coming;
                sys.setWeather(name, k, true);
                const bare = !(sky?.uniforms.finalMul.value > 1e-4);        // (a sky without low clouds draws no storm either)
                cut = pending; coming = line; hold = held;
                ownAir = standing && standing.ahead <= 0 ? 1 : air;
                if (next.sand > 0.5 && (standing ? standing.ahead > 0 : !(fromDef.sand > 0.5))) {
                    wall = { ahead: 5000, strength: 0, air: airOf(fromDef), ...standing, dust: airOf(state.def), coming: true };      // (setWeather above has just put the target there, with the host's own dust)
                    wall.from = wall.ahead;
                    if (!standing?.coming) wall.rain = snap.s[0] / Math.max(air, 0.05);
                } else if (standing) wall = { ...standing, coming: false, passed: !(standing.ahead > 0) };
                const target = _capture();
                const toDef = { ...state.def }, toName = state.name;
                const toPreset = sky?.state?.preset ?? toDef.clouds ?? null;
                const toCloudVisible = cloudDome?.visible ?? false;
                _apply(snap, snap, 0);              // restore current values
                if (standing?.coming && wall?.coming) snap.s[0] = standing.grains ?? snap.s[0];      // (the wall holds them back)
                // A target preset of `clear` normally hides the dome inside
                // setClouds(). Keep it alive until its density/wisps have faded
                // to zero. Mark the semantic preset as transitional so the
                // optimized light cache and reflection bake do not take the
                // clear-sky shortcut while clouds are still present.
                const transitionHasClouds = fromCloudVisible || toCloudVisible;
                if (cloudDome) cloudDome.visible = transitionHasClouds;
                if (sky?.state) sky.state.preset = transitionHasClouds ? 'transition' : toPreset;
                const safeDur = Math.max(0.001, Number.isFinite(dur) ? dur : 45);
                sys._trans = { fromDef, fromK, fromName, fromPreset, toDef, toK: k, toName, toPreset, toCloudVisible, snap, target, held, bare, t0: null, dur: safeDur };
                sys._transS = 0;
                state.def = fromDef; state.k = fromK;      // nothing has changed yet
                if (held > 0 && coming) layStorm();
                Object.assign(diagnostics.transition, {
                    active: true,
                    from: fromName,
                    target: toName,
                    durationSeconds: safeDur,
                    elapsedSeconds: 0,
                    rawProgress: 0,
                    easedProgress: 0,
                });
                // Keep precipitation geometry present for the whole fade in or
                // fade out; rainK supplies the actual smooth opacity/count ramp.
                const transitionHasRain = (fromDef.rain * fromK) > 0.001 || (toDef.rain * k) > 0.001;
                rainInst.visible = transitionHasRain;
                splashInst.visible = transitionHasRain && N_SPLASH > 0;
                diagnostics.precipitation.rainVisible = transitionHasRain;
            },
            // Retint the ACTIVE look without changing which look is active.
            // Each field is a per-channel multiplier; omit one to leave it be,
            // pass [1,1,1] to clear it back to the preset's authored colour.
            //   weather.setColors({ rain: [1.0, 0.55, 0.30] })   // ember rain
            setColors(c = {}) {
                if (c.rain)   COLOR.rain   = asRGB(c.rain,   COLOR.rain);
                if (c.cloud)  COLOR.cloud  = asRGB(c.cloud,  COLOR.cloud);
                if (c.sun)    COLOR.sun    = asRGB(c.sun,    COLOR.sun);
                if (c.shield) COLOR.shield = asRGB(c.shield, COLOR.shield);
                sky?.setColors?.({ cloud: COLOR.cloud, sun: COLOR.sun, shield: COLOR.shield });
                return { ...COLOR };
            },
            getColors() { return { ...COLOR }; },
            /** `blended`: for transitionTo, whose storm line fades by itself */
            setWeather(name, k = 1, blended = false) {
                name = LEGACY_STATES[name] ?? name;
                // An immediate state application supersedes any old morph.
                // Without this, a caller applying a settled/debug/initial
                // state mid-transition was silently overwritten on the next
                // frame, making weather changes appear to do nothing until a
                // full None/rebuild cycle.
                sys._trans = null;
                below = coming = null; hold = 0; cut = true; ownAir = 1;
                const standing = wall;
                wall = null;
                diagnostics.transition.active = false;
                if (!WEATHER[name]) console.warn(`[weather] unknown state "${name}" — falling back to clear (valid: ${Object.keys(WEATHER).join(', ')})`);
                const resolvedName = WEATHER[name] ? name : 'clear';
                const w = resolvedName === 'sandstorm' && dustAir ? { ...WEATHER.sandstorm, mistTint: dustAir } : WEATHER[resolvedName];
                if (!w.front) blended ? stormFront?.forget() : stormFront?.clear();
                Object.assign(diagnostics.transition, {
                    active: false,
                    from: resolvedName,
                    target: resolvedName,
                    durationSeconds: 0,
                    elapsedSeconds: 0,
                    rawProgress: 1,
                    easedProgress: 1,
                });
                state.name = resolvedName; state.k = k; state.def = w;
                if (sky) {
                    sky.setClouds(w.clouds, w.over);
                    // the dome of the clouds also draws the mist into the sky, under a clear one too
                    if (Number.isFinite(w.visibility) && k > 0 && sky.domes?.[1]) sky.domes[1].visible = true;
                    sky.uniforms.cloudDim.value = Math.max(0.1, 1 - (1 - w.sunDim) * k);
                    const authoredCloudRadiance = w.cloudRadiance ?? w.sunDim;
                    sky.uniforms.cloudRadiance.value = Math.max(0.1, 1 - (1 - authoredCloudRadiance) * k);
                    if(sky.uniforms.cloudWeatherGrey)sky.uniforms.cloudWeatherGrey.value=w.grey*k;
                    sky.uniforms.cloudSunK.value = 1 - (1 - (w.cloudSun ?? 1)) * k;
                    sky.uniforms.sunDiscI.value = 48 * Math.max(0.02, 1 - w.grey * k * 0.98);
                    sky.uniforms.celestialVisibility.value = 1 - (1 - (w.celestialVisibility ?? 1)) * k;
                    // world rain curtains under dense cells; virga is rain that dries up on the way down
                    // (what a sandstorm calls rain is its sand, and that comes from no cloud)
                    const falls = w.rain * (1 - (w.sand ?? 0)), virga = w.virga ?? 0;
                    sky.uniforms.precipK.value = (falls + virga) * k * (w.dense ?? 1);
                    sky.uniforms.virgaK.value = virga / Math.max(1e-6, falls + virga);
                }
                u.rainK.value = w.rain * k;
                u.wetTarget.value = w.wet * k;
                let way = wind.heading();
                // A sandstorm comes from where the viewer is looking, a little to
                // one side, so nobody misses the wall. (Or from where the wind is asked to come from.)
                if (w.sand && lastCamera) {
                    if (!standing) {
                        lastCamera.getWorldDirection(frontWay);
                        const from = wind.origin ?? Math.atan2(frontWay.z, frontWay.x) + 0.30;
                        sandWay.set(-Math.cos(from), 0, -Math.sin(from));
                        // on a ring it can only come along the land
                        if (opts.frontAlong) { const along = V(...opts.frontAlong); sandWay.copy(along).multiplyScalar(sandWay.dot(along) < 0 ? -1 : 1); }
                    }
                    way = [sandWay.x, sandWay.z];
                }
                const blows = w.windK * 3.2;
                u.windVec.value.set(way[0] * blows, 0, way[1] * blows);
                u.denseA.value = w.dense ?? 1;
                if (sky && sky.uniforms.skyWind) {
                    // ONE wind: clouds aloft move with the surface wind (faster),
                    // so rain shear, cell drift, and cloud motion agree
                    const [x, z] = wind.aloft(blows, way);
                    sky.uniforms.skyWind.value.set(x, 0, z);
                }
                u.streakLen.value = w.len;
                u.fallMul.value = w.fall;
                u.dashK.value = w.dash;
                u.snowK.value = w.snow ?? 0;
                u.sandK.value = w.sand ?? 0;
                u.cellLo.value = w.cellLo ?? 0.9;
                u.cellHi.value = w.cellHi ?? 1.45;
                if (sky && sky.uniforms.precipLo) { sky.uniforms.precipLo.value = (w.cellLo ?? 0.9) + 0.05; sky.uniforms.precipHi.value = (w.cellHi ?? 1.45) + 0.1; }
                rainInst.visible = (w.rain * k) > 0.001;
                splashInst.visible = rainInst.visible && N_SPLASH > 0;
                diagnostics.precipitation.rainVisible = rainInst.visible;
                diagnostics.precipitation.intensity = u.rainK.value;
                wetnessStats.wetness = u.wetness.value;
                if ((w.lightning * k) <= 0.0001) {
                    clearLightningSchedule();
                    boltMesh.visible = false;
                    boltK.value = 0;
                    boltChannelK.value = 0;
                    bolt.intensity = 0;
                    if (state.strike) state.strike.flash = 0;
                    if (sky?.uniforms?.lightningStrike?.value) {
                        sky.uniforms.lightningStrike.value.w = 0;
                    }
                }
                return w;
            },
            sunDim() {
                const target = Number.isFinite(state.def.sunDim)
                    ? Math.max(0, Math.min(1, state.def.sunDim))
                    : 1;
                const amount = Number.isFinite(state.k)
                    ? Math.max(0, Math.min(1, state.k))
                    : 0;
                // No intensity floor: a settled sealed cumulonimbus canopy
                // fully occludes the directional sun/moon key. Lightning owns
                // its separate bounded PointLight and remains visible.
                return Math.max(0, Math.min(1, 1 - (1 - target) * amount)) * passing.sun;
            },
            hemiDim() {
                return Math.max(0.08, 1 - (1 - skylight(state.def)) * state.k) * passing.sky;
            },
            /**
             * Snow on the ground throws the light of sky and sun back up, so walls and
             * undersides are bright. Call it once the lights of the frame are set.
             */
            snowLight({ sun, hemi } = {}) {
                const cover = u.snowCover.value;
                if (!hemi?.groundColor) return;
                if (!(cover > 0.002)) { sky?.landLit?.({ sun, hemi }); return; }
                snowGlow.copy(hemi.color).multiplyScalar(0.8);
                const high = Math.max(0, sky?.sunDir?.y ?? 0);
                if (sun && hemi.intensity > 1e-4) snowGlow.addScaledColor(sun.color, 0.4 * high * sun.intensity / hemi.intensity);
                hemi.groundColor.lerp(snowGlow, cover * 0.85);
                sky?.landLit?.({ sun, hemi, white: cover * 0.85 });
            },
            wrapMaterial, wrapScene,
            surfaceField,listener,accumulation,
            async prepareFrame(renderer, camera, captureOptions = {}) {
                if (disposed) return false;
                renderer.getDrawingBufferSize(drawingBufferSize);
                u.pixelWorldScale.value = camera.isPerspectiveCamera
                    ? 2 * Math.tan(camera.getEffectiveFOV() * Math.PI / 360) / Math.max(1, drawingBufferSize.y)
                    : (camera.top - camera.bottom) / Math.max(1, drawingBufferSize.y);
                mist.uniforms.pixel.value = u.pixelWorldScale.value;
                // Snow comes to lie behind a wall as well, there most of all: for snow, falling or lying, the land is seen from straight above.
                const white = u.snowCover.value > 0.002 && !(u.rainK.value > 0.001 && u.snowK.value < 0.5);
                const updated=await surfaceField.prepareFrame(renderer, camera, {
                    time: u.time.value,
                    active: u.rainK.value > 0.001 || u.wetness.value > 0.001 || u.surfaceWater.value > 0.06 || u.snowCover.value > 0.002,
                    wind: white ? null : u.windVec.value,
                    // Sand drifts almost level. Shelter is judged from at most 40 degrees off the vertical, or flat ground would
                    // hide itself.
                    fallSpeed: Math.max(u.fallSpeed.value * u.fallMul.value, u.windVec.value.length() * 1.2),
                    still: !(u.rainK.value > 0.001),          // (nothing falls: the ground only lies there wet or white)
                    snow: white ? snowDepth.depth : 0,
                    ...captureOptions,
                });
                await accumulation.prepare(renderer,camera,u.time.value,{
                    active:u.rainK.value>.001||u.wetness.value>.001||u.surfaceWater.value>.001,
                    force:!!captureOptions.force,
                });
                if(u.rainK.value>.001||captureOptions.force){
                    await listener.prepare(renderer,camera,u.time.value,!!captureOptions.force);
                }
                await snowDepth.prepare(renderer, camera);
                return updated;
            },
            /** Snow with thickness: depth, limit, set(), step(), roll(), depthAt() ... (see snow.js) */
            snow: snowDepth,
            // Every pooled weather mesh, for boot-time pipeline warmup. These
            // spawn invisible, and compileAsync skips invisible objects — so
            // their pipelines compiled mid-switch (a multi-second stall) or
            // mid-strike instead. The caller flashes them visible, compiles,
            // and restores.
            pipelineWarmupObjects() {
                return [
                    rainInst, drift, splashInst, boltMesh, ...(tornado ? [tornado.mesh, dustFront.mesh] : []), ...(devil ? [devil.mesh] : []),
                    ...impactObjects,
                    ...scorchSlots.map((slot) => slot.mesh), ...snowDepth.meshes(),
                ];
            },
            update(t, camera) {
                // Registry replacement removes GPU objects, but callers may
                // still retain the old facade for a frame (or indefinitely).
                // A disposed/non-owning system must never keep advancing its
                // scheduler or writing flash values into the shared sky.
                if (disposed || weatherRegistry.get(scene) !== sys) return false;
                if (camera) lastCamera = camera;
                // Pay off a slice of the wetness wrap, if any is outstanding. Doing
                // it here rather than all inside wrapScene() is what keeps the first
                // weather activation from stalling the app while every wrapped
                // material's pipeline rebuilds in a single frame.
                drainWetWrap();
                u.time.value = t;
                liftStorm();
                // drive an active weather transition
                if (sys._trans) {
                    const tr = sys._trans;
                    if (tr.t0 === null) tr.t0 = t;
                    else if (t < lastMotionT) tr.t0 += t - lastMotionT;     // a clock that jumps back does not undo it
                    const rawS = Math.max(0, Math.min(1, (t - tr.t0) / tr.dur));
                    let s = rawS;
                    s = s * s * (3 - 2 * s);                        // ease
                    diagnostics.transition.elapsedSeconds = Math.max(0, t - tr.t0);
                    diagnostics.transition.rawProgress = rawS;
                    diagnostics.transition.easedProgress = s;
                    _apply(tr.snap, tr.target, s);
                    state.def = _lerpDef(tr.fromDef, tr.toDef, s);
                    state.k = tr.fromK + (tr.toK - tr.fromK) * s;
                    sys._transS = s;
                    if (s >= 1) {
                        state.name = tr.toName; state.def = tr.toDef; state.k = tr.toK;
                        const cloudDome = sky?.domes?.[1] ?? null;
                        if (sky?.state) sky.state.preset = tr.toPreset;
                        if (cloudDome) cloudDome.visible = tr.toCloudVisible;
                        rainInst.visible = (state.def.rain * state.k) > 0.001;
                        splashInst.visible = rainInst.visible && N_SPLASH > 0;
                        sys._trans = null;
                        diagnostics.transition.active = false;
                    }
                }
                // Integrate the current velocity after applying the morph.
                // Both axes remain continuous even when wind/fall targets
                // decrease sharply between storm presets.
                const finiteT = Number.isFinite(t) ? t : 0;
                const motionDt = lastMotionT === null
                    ? 0
                    : Math.max(0, Math.min(finiteT - lastMotionT, 0.1));
                lastMotionT = finiteT;
                // (the wind of now, and the two that a change of weather leads from and to)
                const change = sys._trans, high = sky ? [sky.uniforms.skyWind.value, ...(change ? [change.snap.v[1], change.target.v[1]] : [])] : [];
                wind.aim(motionDt, [u.windVec.value, ...(change ? [change.snap.v[0], change.target.v[0]] : [])], high);
                if (stormFront) stormFront.origin = wind.origin;
                // A storm line brings its weather with it: as it passes, the numbers of the
                // storm take over from those of the air in front of it.
                const front = state.k > 0 ? state.def.front ?? 0 : 0;
                // (toward a sky without clouds a storm has to be gone before the change ends)
                coming = stormFront?.update(motionDt, camera, front, cut, sys._trans ? sys._trans.dur * (sys._trans.bare ? 0.62 : 1) : undefined) ?? null;
                hold = !coming ? 0 : sys._trans ? sys._trans.held + ((sys._trans.toDef.front ?? 0) - sys._trans.held) * sys._transS : front;
                if (hold > 0) layStorm();
                wind.note(u.windVec.value, motionDt);
                if (!sys._trans || u.rainK.value > 0.001) {
                    rainInst.visible = u.rainK.value > 0.001;
                    splashInst.visible = rainInst.visible && N_SPLASH > 0;
                }
                // The ribbons of a gale and the splashes are drawn only where there is something of them to see.
                const dry = Math.max(u.snowK.value, u.sandK.value);
                drift.visible = u.windVec.value.length() > 9 - 4 * dry;
                if (dry > 0.999) splashInst.visible = false;
                if (coming?.over && front > 0 && !sys._trans) sys.transitionTo('storm', state.k, 26);
                // A weather front changes the supply of water. Thin wetness
                // arrives first; puddles fill later and outlast the rain.
                const wetTau = u.wetTarget.value > u.wetness.value ? 7 : 70;
                u.wetness.value += (u.wetTarget.value - u.wetness.value) * -Math.expm1(-motionDt / wetTau);
                const waterTarget = Math.pow(Math.max(0, u.wetTarget.value), 1.8);
                const waterTau = waterTarget > u.surfaceWater.value ? 32 : 150;
                u.surfaceWater.value += (waterTarget - u.surfaceWater.value) * -Math.expm1(-motionDt / waterTau);
                // Snow gathers over about a minute of steady fall and melts more slowly.
                const snowing = Math.min(1, (state.def.snow ?? 0) * state.def.rain * state.k * 1.3);
                u.snowCover.value += (snowing - u.snowCover.value) * -Math.expm1(-motionDt / (snowing > u.snowCover.value ? 34 : 80)) * (snowing > u.snowCover.value ? 1 : Math.max(0, 1 - snowing * 4));
                // What has thickness lies longer than the paint at its border.
                snowDepth.update(motionDt, camera, { fall: (state.def.snow ?? 0) * state.def.rain * state.k, limit: state.def.snowLimit, wind: u.windVec.value, time: finiteT,
                    thaw: 1 + 3 * (1 - (state.def.snow ?? 0)) * (state.def.rain ?? 0) * state.k });        // rain eats it faster than air
                u.snowCover.value = Math.max(u.snowCover.value, snowDepth.cover);
                const fallVelocity = Math.max(
                    0.05,
                    Number(u.fallSpeed.value) * Math.max(0.05, Number(u.fallMul.value)),
                );
                totalFallDistance += fallVelocity * motionDt;
                totalWindDistance.x += u.windVec.value.x * motionDt;
                totalWindDistance.z += u.windVec.value.z * motionDt;
                blown = (blown + u.windVec.value.length() * motionDt) % 1e6;
                u.fallPhase.value = totalFallDistance % HGT;
                u.fallPhaseSmall.value = (totalFallDistance * 0.72) % HGT;
                u.windOffset.value.x = (
                    totalWindDistance.x % P + P
                ) % P;
                u.windOffset.value.z = (
                    totalWindDistance.z % P + P
                ) % P;
                Object.assign(diagnostics.motion, {
                    fallVelocity,
                    lastDeltaSeconds: motionDt,
                    totalFallDistance,
                    totalWindDistance: [totalWindDistance.x, totalWindDistance.z],
                    fallPhase: Number(u.fallPhase.value),
                    windOffset: [u.windOffset.value.x, u.windOffset.value.z],
                });
                if (camera) {
                    u.camPos.value.copy(camera.position);
                    const e = camera.matrixWorld.elements;
                    u.camRight.value.set(e[0], e[1], e[2]).normalize();
                    u.camUp.value.set(e[4], e[5], e[6]).normalize();
                }
                updateImpactPool(t, camera);
                // grey/darken the LIVE sky palette (tracks TOD changes) + flash
                if (sky) {
                    const w = state.def, k = state.k, pal = sky.state.palette;
                    let flash = 0, cloudGlow = 0;
                    const lightningLevel = Math.max(
                        0,
                        Math.min(1, (Number(w.lightning) || 0) * Math.max(0, Number(k) || 0)),
                    );
                    const transitionTargetName = sys._trans?.toName ?? null;
                    const cadenceKey = transitionTargetName === 'darkstorm'
                        || (transitionTargetName === null && w.lightningPalette === 'darkstorm')
                        ? 'darkstorm'
                        : 'standard';
                    let beganLightningEvent = false;
                    if (lightningLevel > 0.0001) {
                        const timeRewound = lastLightningScheduleT !== null
                            && finiteT + 0.001 < lastLightningScheduleT;
                        if (timeRewound || lightningCadenceKey !== cadenceKey
                            || !Number.isFinite(nextLightningEventAt)) {
                            if (lightningCadenceKey !== cadenceKey) {
                                darkstormEntryEventCount = 0;
                                remoteEventsSinceLocalStrike = 0;
                                darkstormHasLocalStrike = false;
                            }
                            lightningEventStart = -Infinity;
                            lightningEventSeed = -1;
                            lightningEventPlan = null;
                            lightningSheetScale = 0;
                            lightningCadenceKey = cadenceKey;
                            const firstGap = lightningInitialEventGapAt(
                                lightningEventIndex + 1, cadenceKey, lightningLevel,
                                lightningGapScale,
                            );
                            // (a strike asked for together with the weather does not wait for the weather's own first one)
                            nextLightningEventAt = finiteT + (debugForcedStrikePending ? Math.min(0.6, firstGap) : firstGap);
                            diagnostics.lightning.lastEventGapSeconds = firstGap;
                        }
                        lastLightningScheduleT = finiteT;

                        // At most one event can begin in one update. If a frame
                        // arrives late, schedule forward from *now* rather than
                        // replaying every missed event as a catch-up burst.
                        if (finiteT >= nextLightningEventAt) {
                            lightningEventIndex++;
                            lightningEventSeed = lightningEventIndex;
                            lightningEventStart = finiteT;
                            lightningEventPlan = lightningStrokePlanAt(
                                lightningEventSeed, cadenceKey,
                            );
                            const distantChance = Math.max(
                                0,
                                Math.min(1, (Number(w.distant) || 0) * Math.max(0, k)),
                            );
                            lightningSheetScale = jsHash(
                                lightningEventSeed * 83.71 + 29.3,
                            ) < distantChance
                                ? 0.10 + jsHash(lightningEventSeed * 89.17 + 37.1) * 0.12
                                : 0;
                            const nextGap = lightningEventGapAt(
                                lightningEventIndex + 1, cadenceKey, lightningLevel,
                                lightningGapScale,
                            );
                            nextLightningEventAt = finiteT + nextGap;
                            diagnostics.lightning.eventCount++;
                            diagnostics.lightning.lastEventGapSeconds = nextGap;
                            if (cadenceKey === 'darkstorm') {
                                darkstormEntryEventCount++;
                                remoteEventsSinceLocalStrike++;
                                diagnostics.lightning.localImpact.remoteEventsSinceStrike
                                    = remoteEventsSinceLocalStrike;
                            }
                            beganLightningEvent = true;
                        }

                        const eventElapsed = finiteT - lightningEventStart;
                        let channelGlow = 0; cloudGlow = 0;
                        if (lightningEventPlan
                            && eventElapsed <= lightningEventPlan.durationSeconds) {
                            flash = lightningFlashAt(eventElapsed, lightningEventPlan);
                            channelGlow = lightningChannelAt(eventElapsed, lightningEventPlan);
                            cloudGlow = lightningCloudAt(eventElapsed, lightningEventPlan);
                        } else {
                            lightningEventPlan = null;
                            lightningSheetScale = 0;
                        }

                        if (beganLightningEvent && camera) {
                            const I = lightningEventSeed;
                            activeStrikeKey = lightningStyleKeyAt(
                                I, w.lightningPalette ?? 'standard',
                            );
                            activeStrikeColor.setHex(
                                LIGHTNING_STYLES[activeStrikeKey].hex,
                            );
                            boltColor.value.set(
                                activeStrikeColor.r,
                                activeStrikeColor.g,
                                activeStrikeColor.b,
                            );
                            bolt.color.copy(activeStrikeColor);
                            // Strike a dense world cell. A rare local candidate
                            // atomically redirects this same bolt to its upward
                            // surface and creates its impact, scorch, and thunder.
                            const cx = opts.stormCenter?.[0] ?? 0;
                            const cz = opts.stormCenter?.[1] ?? 0;
                            const R = opts.stormRange ?? 700;
                            let sx = cx + (jsHash(I * 7 + 11) - 0.5) * 2 * R;
                            let sz = cz + (jsHash(I * 7 + 29) - 0.5) * 2 * R;
                            for (let q = 0; q < 12; q++) {
                                const qx = cx + (jsHash(I * 13 + q * 3 + 1) - 0.5) * 2 * R;
                                const qz = cz + (jsHash(I * 13 + q * 3 + 2) - 0.5) * 2 * R;
                                if (sky.weatherAt(qx, qz) > 1.3) {
                                    sx = qx;
                                    sz = qz;
                                    break;
                                }
                            }
                            // while a storm is coming, its lightning strikes inside it
                            const unit = sky.cloudUnit ?? 1, land = sky.cloudedLand;
                            if (stormFront?.active && stormFront.distance > 500 * unit) {
                                const from = stormFront.way, back = stormFront.distance + (300 + jsHash(I * 17 + 5) * 3200) * unit, side = (jsHash(I * 19 + 3) - 0.5) * Math.min(land ? land.x * 1.8 : 14000, 5000 + stormFront.distance);
                                sx = camera.position.x - from.x * back - from.z * side;
                                sz = camera.position.z - from.z * back + from.x * side;
                            }
                            // a ring has land and clouds only so far
                            if (land) { const end = land.z - jsHash(I * 23 + 9) * 700; sx = Math.max(-land.x, Math.min(land.x, sx)); sz = Math.max(-end, Math.min(end, sz)); }
                            let bottomY = groundAt(sx, sz) + 2;
                            let local = false;
                            let localHitObject = null;
                            let hitKind = 'distant_world_cell';
                            let hitNormal = [0, 1, 0];
                            const localChance = Math.max(0, w.localStrikeChance ?? 0) * k;
                            const forcedLocalCandidate = debugForcedStrikePending
                                || (cadenceKey === 'darkstorm'
                                && ((!darkstormHasLocalStrike
                                    && darkstormEntryEventCount
                                        >= LIGHTNING_CADENCE.darkstorm
                                            .firstLocalCandidateWithinEvents)
                                    || remoteEventsSinceLocalStrike
                                        >= LIGHTNING_CADENCE.darkstorm
                                            .maxRemoteEventsBetweenLocalCandidates));
                            const localCandidate = lightningLocalCandidateAt(
                                I,
                                localChance,
                                {
                                    paletteName: cadenceKey,
                                    entryEventCount: darkstormEntryEventCount,
                                    remoteEventsSinceLocal: remoteEventsSinceLocalStrike,
                                    hasLocalStrike: darkstormHasLocalStrike,
                                },
                            );
                            if (debugForcedStrikePending
                                || (finiteT - lastLocalStrikeAt >= LOCAL_STRIKE_COOLDOWN
                                && localCandidate)) {
                                diagnostics.lightning.localImpact.candidateAttempts++;
                                if (forcedLocalCandidate) {
                                    diagnostics.lightning.localImpact.forcedCandidates++;
                                }
                                const hit = findLocalStrike(I, camera, {
                                    preferForward: forcedLocalCandidate,
                                });
                                if (hit) {
                                    debugForcedStrikePending = false;
                                    local = true;
                                    sx = hit.point.x;
                                    sz = hit.point.z;
                                    bottomY = hit.point.y + 0.04;
                                    hitKind = hit.kind;
                                    localHitObject = hit.object ?? null;
                                    hitNormal = [hit.normal.x, hit.normal.y, hit.normal.z];
                                    lastLocalStrikeAt = finiteT;
                                    triggerImpact(
                                        I, finiteT, hit.point, hit.normal, activeStrikeColor,
                                    );
                                    diagnostics.lightning.localImpact.strikes++;
                                    if (cadenceKey === 'darkstorm') {
                                        darkstormHasLocalStrike = true;
                                        remoteEventsSinceLocalStrike = 0;
                                        diagnostics.lightning.localImpact
                                            .remoteEventsSinceStrike = 0;
                                    }
                                } else {
                                    diagnostics.lightning.localImpact.raycastMisses++;
                                }
                            }
                            const strikeId = Math.round(finiteT * 1000) * 1000 + I;
                            state.strike = {
                                id: strikeId,
                                interval: I,
                                time: finiteT,
                                x: sx,
                                y: bottomY,
                                z: sz,
                                cloudY: baseOver(sx, sz),
                                normal: hitNormal,
                                kind: hitKind,
                                colorKey: activeStrikeKey,
                                colorHex: LIGHTNING_STYLES[activeStrikeKey].hex,
                                local,
                                flash,
                            };
                            rebuildBolt(I, camera, sx, sz, bottomY);
                            if (local) {
                                // Persist a plain-data surface-damage record so
                                // world systems and tests can observe the same
                                // committed event as the bolt/VFX/scorch. The
                                // callback is notification only; an exception
                                // cannot roll back or suppress visible impact.
                                const surfaceDamage = {
                                    id: strikeId,
                                    interval: I,
                                    time: finiteT,
                                    point: [sx, bottomY, sz],
                                    normal: hitNormal.slice(),
                                    kind: hitKind,
                                    colorKey: activeStrikeKey,
                                    colorHex: LIGHTNING_STYLES[activeStrikeKey].hex,
                                    radiusMeters: LOCAL_STRIKE_SURFACE_DAMAGE_RADIUS,
                                    scorchLifetimeSeconds: SCORCH_LIFETIME,
                                };
                                state.lastImpact = surfaceDamage;
                                diagnostics.lightning.localImpact.lastSurfaceDamage
                                    = surfaceDamage;
                                if (localHitObject?.userData) {
                                    const receiverDamage = localHitObject.userData.lightningDamage
                                        ?? { strikes: 0, lastImpact: null };
                                    receiverDamage.strikes++;
                                    receiverDamage.lastImpact = surfaceDamage;
                                    localHitObject.userData.lightningDamage = receiverDamage;
                                }
                                try {
                                    opts.onLocalStrike?.(surfaceDamage);
                                } catch (error) {
                                    console.error('[weather] local-strike notification failed', error);
                                }
                            }
                            diagnostics.lightning.lastStrike = { ...state.strike };
                        }

                        const ownsActiveStrike = state.strike?.interval === lightningEventSeed;
                        boltMesh.visible = ownsActiveStrike && channelGlow > 0.02;
                        boltChannelK.value = ownsActiveStrike
                            ? Math.max(0, Math.min(1.15, channelGlow))
                            : 0;
                        if (ownsActiveStrike) {
                            state.strike.flash = flash;
                            const lightY = state.strike.local
                                ? state.strike.y + 22      // low enough for a pool of light round the foot, as a long channel gives it
                                : 120;
                            bolt.position.set(state.strike.x, lightY, state.strike.z);
                        }
                    } else {
                        clearLightningSchedule();
                        if (state.strike) state.strike.flash = 0;
                        boltMesh.visible = false;
                    }
                    // Protect every scene/terrain consumer from a non-finite or
                    // accidentally amplified flash value. Cadence controls
                    // *when* this occurs; this bound controls only radiance.
                    flash = Number.isFinite(flash)
                        ? Math.max(0, Math.min(1.15, flash))
                        : 0;
                    boltK.value = flash;
                    const impactAfterglow = w.lightning > 0 && state.strike?.local && finiteT >= state.strike.time
                        ? Math.exp(-(finiteT - state.strike.time) * 18) * 0.18
                        : 0;
                    const boundedSceneFlash = Math.max(
                        0, Math.min(1, flash + impactAfterglow),
                    );
                    bolt.intensity = boundedSceneFlash * LIGHTNING_LIGHT_PEAK * (state.strike?.local ? 0.32 : 1);
                    if (sky.uniforms.lightningFlashColor?.value) {
                        sky.uniforms.lightningFlashColor.value.set(
                            activeStrikeColor.r,
                            activeStrikeColor.g,
                            activeStrikeColor.b,
                        );
                    }
                    if (sky.uniforms.lightningStrike?.value) {
                        const strike = state.strike;
                        sky.uniforms.lightningStrike.value.set(
                            strike?.x ?? 0,
                            Number(sky.uniforms.cloudStart.value),
                            strike?.z ?? 0,
                            Math.max(flash, cloudGlow),
                        );
                    }
                    diagnostics.lightning.palette = w.lightningPalette ?? 'standard';
                    diagnostics.lightning.activeStyle = activeStrikeKey;
                    diagnostics.lightning.flash = flash;
                    diagnostics.lightning.activeEvent = lightningEventPlan !== null;
                    diagnostics.lightning.activeStrokeCount = lightningEventPlan?.count ?? 0;
                    diagnostics.lightning.eventElapsedSeconds = lightningEventPlan
                        ? Math.max(0, finiteT - lightningEventStart)
                        : 0;
                    diagnostics.lightning.nextEventAtSeconds = Number.isFinite(
                        nextLightningEventAt,
                    ) ? nextLightningEventAt : null;
                    if (state.strike
                        && state.strike.interval === lightningEventSeed) {
                        diagnostics.lightning.lastStrike = { ...state.strike };
                    }
                    // Sheet illumination may accompany the same storm event,
                    // but it never runs an independent rapid-fire scheduler.
                    const flashD = Math.max(
                        0,
                        Math.min(0.22, flash * lightningSheetScale),
                    );
                    const g = w.grey * k, d = 1 - (1 - w.dark) * k;
                    if(sky.uniforms.cloudWeatherGrey)sky.uniforms.cloudWeatherGrey.value=g;
                    // the grey target sits IN the tinted atmosphere: setColors'
                    // `sky` channel covers everything that reads the horizon
                    // (fog, haze), and the greyed sky under weather still does —
                    // an untinted grey target washed a scene's sky tint out of
                    // the distance fog as coverage rose. [1,1,1] tint = identity.
                    const _sc = sky.getColors?.().sky ?? [1, 1, 1];
                    const gt = [w.greyTint[0] * _sc[0], w.greyTint[1] * _sc[1], w.greyTint[2] * _sc[2]];
                    // horMul: storms need the horizon DARKER than its luminance,
                    // not just desaturated — the bright haze band reads sunny
                    const horMul = 1 - (1 - (w.horMul ?? 1)) * k;
                    const mixG = (rgb, s) => {
                        const l = (rgb[0] * 0.35 + rgb[1] * 0.5 + rgb[2] * 0.15) * s;
                        return [
                            (rgb[0] + (l * gt[0] - rgb[0]) * g) * d * s + flash * activeStrikeColor.r * 0.03,
                            (rgb[1] + (l * gt[1] - rgb[1]) * g) * d * s + flash * activeStrikeColor.g * 0.03,
                            (rgb[2] + (l * gt[2] - rgb[2]) * g) * d * s + flash * activeStrikeColor.b * 0.03,
                        ];
                    };
                    // the air under a closed deck gets the deck's own light, not that of the open horizon
                    const under = sky.uniforms.underK.value = 1 - (1 - (w.under ?? 1)) * k;
                    // Far land fades into the sky that stands behind it (the host dims its fog by hemiDim).
                    sky.farShare = (1 - (1 - farLight(w)) * k) / sys.hemiDim();
                    sky.lens = 0.7 + ((w.lens ?? 0.7) - 0.7) * k;
                    // (Snow in full sun is brighter than all else: a photographer closes the lens by two thirds of a stop, or it would be a blank sheet.)
                    sky.lens *= 1 - 0.37 * u.snowCover.value * Math.max(0, Math.min(1, (1 - (1 - (w.sunDim ?? 1)) * k - 0.55) / 0.4));
                    const zn = mixG(pal.zen, 1.0);
                    sky.uniforms.zenith.value.set(...zn);
                    const hz = mixG(pal.hor, horMul);
                    sky.uniforms.horizon.value.set(hz[0] + flashD * 0.55, hz[1] + flashD * 0.60, hz[2] + flashD * 0.78);
                    // The wall of a sandstorm: how far it is, and whose air the viewer stands in.
                    if (wall?.coming && sys._trans) {
                        // (it rises far off, where its way shows little, and comes the last 2600 m at an even pace)
                        const left = 1 - sys._transS / 0.82, near = Math.min(wall.from, 2600);
                        wall.ahead = near * left + (wall.from - near) * left ** 3;
                        wall.strength = Math.max(wall.strength, Math.min(1, sys._transS * 12));
                        ownAir = Math.min(ownAir, 1 - wall.strength);
                    } else if (wall?.coming) { wall = null; ownAir = 1; }       // it has passed: the dust is everywhere
                    else if (wall?.passed) { wall.ahead -= 90 * motionDt; if (wall.ahead < -600) wall = null; }      // (called off just after it passed: the dusk under its head goes on with it)
                    else if (wall) { wall.strength -= motionDt / 6; if (wall.strength <= 0) wall = null; }
                    if (!wall?.coming && (!wall || ownAir > 0)) ownAir = Math.min(1, ownAir + motionDt / 6);
                    const dusty = wall !== null && ownAir <= 0, air = dusty ? wall.dust : wall?.coming ? wall.air : w;
                    // Mist and rain haze scatter the sky they stand under, also while a ring hides the sun.
                    // (squared: thick fog thins out gently at the end, it does not snap open)
                    const seen = 1 / Math.max(1e-12, k * (dusty ? wall.strength : ownAir * ownAir) / (air.visibility ?? Infinity));
                    const day = sky.uniforms.solarSkyVisibility?.value ?? 1;
                    const light = sky.uniforms.cloudLightColor.value, sunK = 0.05 * sky.uniforms.celestialVisibility.value * day;
                    const sx = (state.strike?.x ?? 0) - (camera?.position.x ?? 0), sz = (state.strike?.z ?? 1) - (camera?.position.z ?? 0), away = Math.max(1, Math.hypot(sx, sz));
                    const halo = flash * 0.0055 * Math.sqrt(120 / Math.max(120, away)), heard = Math.exp(-away / 400);
                    // The dust before the wall is lit like the wall: brown, by the sky and by a sun that stands in front of it. In
                    // the air behind it the light comes from everywhere. The head of the storm is the darkest part of it.
                    const inAir = hz.map((c, i) => (c * 0.74 + zn[i] * 0.26) * (1 + ((air.mistTint?.[i] ?? 1) - 1) * k) * day * under);
                    let glows = 1;
                    passing.sun = passing.sky = 1;
                    if (wall && dustFront) {
                        const to = sky.uniforms.cloudLightDir.value, facing = to.x * sandWay.x + to.z * sandWay.z, flat = Math.max(1e-3, Math.hypot(to.x, to.z)), from = wall.ahead;
                        const head = ramp(380, 10, from) * (1 - ramp(-80, -540, from)) * wall.strength, inside = ramp(260, -300, from), tone = dustFront.uniforms.color.value.toArray();
                        // how high its crest stands before the sun, for the viewer and for the land at its foot
                        const crest = (metres) => { const c = -facing / flat; return c > 0 ? ramp(0, 0.2, c) * ramp(0.10, -0.16, Math.atan2(to.y, flat) - Math.atan2(810 * wall.strength, Math.max(60, metres + 450) / c)) : 0; };
                        const shade = crest(180) * wall.strength, sunlit = [light.x, light.y, light.z].map((c) => c * sunK * (0.10 + 0.52 * Math.max(0, 0.5 + 0.5 * facing)) * (1 - 0.8 * shade));
                        if (dusty || wall.passed) inAir.forEach((c, i) => { const driven = tone[i] * ((hz[i] * 0.6 + zn[i] * 0.4) * [1.045, 0.893, 0.722][i] * 0.46 * day + sunlit[i] + hz[i] * 0.05 * day); inAir[i] = (driven + (c - driven) * inside) * (1 - 0.34 * head); });
                        if (dusty || wall.passed) glows = (1 - 0.85 * shade * (1 - inside)) * (1 - 0.4 * head);
                        passing.sun = 1 - 0.8 * crest(Math.max(0, from)) * wall.strength * (1 - ramp(-120, -540, from)); passing.sky = 1 - 0.30 * head;
                    }
                    mist.set({
                        gloom: coming ? [-stormFront.way.x, -stormFront.way.z, coming.gloom] : [1, 0, 0],
                        fall: (w.farFall ?? 0) * k, shade: w.mistShade ?? 0, shadeLight: 1 + ((w.mistShadeLight ?? 1) - 1) * k,
                        flash: [activeStrikeColor.r * halo, activeStrikeColor.g * halo, activeStrikeColor.b * halo], flashWay: [sx / away, sz / away],
                        visibility: seen > 1e6 ? Infinity : seen, top: air.mistTop ?? 400,
                        color: inAir,
                        lift: air.mistLift ?? 0.25, banks: air.mistBanks ?? 0, drift: [totalWindDistance.x % 1e5, totalWindDistance.z % 1e5],
                        glow: [light.x * sunK * glows, light.y * sunK * glows, light.z * sunK * glows], direction: sky.uniforms.cloudLightDir.value, disc: sky._celestialModule?.angularRadius ?? 0,
                    });
                    sky.uniforms.hazeDist.value = 38000 + ((w.hazeDist ?? 38000) - 38000) * k;
                    // The rain below a storm on its way, for the sky and all land.
                    const rainy = mist.uniforms, grey = hz[0] * 0.2126 + hz[1] * 0.7152 + hz[2] * 0.0722;
                    rainy.curtain.value.copy(sky.uniforms.front.value);
                    rainy.curtainLight.value.set(...hz); rainy.curtainAir.value.set(...hz.map((c) => (c * 0.55 + grey * 0.45) * 0.34));
                    rainy.curtainHaze.value = sky.uniforms.hazeDist.value; rainy.curtainUnit.value = sky.cloudUnit ?? 1; rainy.curtainTime.value = finiteT;
                    // Rain is water, not paint: it carries that same light, plus
                    // whatever lightning adds. The colour override multiplies last.
                    const sand = Number(u.sandK.value), grain = [1.05, 0.74, 0.46], rc = COLOR.rain;
                    const drop = hz.map((c, i) => (c * 0.62 + zn[i] * 0.38) * (1 + (grain[i] - 1) * sand));
                    const lum = Math.max(1e-3, drop[0] * 0.2126 + drop[1] * 0.7152 + drop[2] * 0.0722);
                    // (drops and flakes have the colour of the air they hang in, and its flash; only sand brings its own)
                    const litRain = drop.map((c) => 1 + (c / lum - 1) * 0.7 * sand);
                    u.rainLight.value = Math.min(2.4, lum * day * under * 1.18 + flash * 1.1 * heard + flashD * 0.6);
                    u.rainColor.value.set(litRain[0] * rc[0], litRain[1] * rc[1], litRain[2] * rc[2]);
                    diagnostics.precipitation.sceneLight = Number(u.rainLight.value);
                    diagnostics.precipitation.sceneColor = [...litRain];
                    // A sandstorm arrives as a wall: while it blows up, the dust is
                    // already thick, but only behind a front that crosses the viewer.
                    if (dustFront && camera && wall) {
                        const way = sandWay, foot = groundAt(camera.position.x, camera.position.z);
                        mist.uniforms.front.value.set(way.x, camera.position.x * way.x + camera.position.z * way.z - wall.ahead, way.z, dusty ? 1 : 0);
                        dustFront.uniforms.strength.value = wall.strength;
                        // Dust runs ahead of its foot, low over the land, and the haze there loses its blue. It goes in surges, which the wall overtakes.
                        const m = mist.uniforms, on = wall.strength * (wall.runs = Math.min(1, (wall.runs ?? 0) + (dusty ? motionDt / 4 : 0))) * (1 - ramp(-250, -540, wall.ahead));
                        wall.fallen = (wall.fallen ?? 0) + Math.max(0, (wall.was ?? wall.ahead) - wall.ahead) * 0.4 + motionDt * 4; wall.was = wall.ahead;
                        m.driven.value.set(3.912 / (wall.dust.visibility ?? 190) * 0.42 * on, 560, 14, 60);
                        m.surge.value = wall.fallen / 112; m.head.value = 1.2 * on; m.dusk.value.set(0.92 * on, dustFront.uniforms.height.value * (0.35 + 0.65 * wall.strength));
                        dustFront.uniforms.roll.value = blown * 0.8 % 1e5;
                        dustFront.place(camera, way, wall.ahead, foot);
                        dustFront.feel(landAt, camera);
                        dustFront.mesh.visible = wall.ahead > -20;
                        // Rain from before leaves with the old air. Grains reach the viewer
                        // with the wall, not before it.
                        if (wall.coming) {
                            wall.grains = u.rainK.value;
                            u.rainK.value = wall.rain * ownAir + wall.grains * Math.max(0, Math.min(1, 1 - wall.ahead / 260));
                        }
                    } else if (dustFront) {
                        dustFront.mesh.visible = false;
                        mist.uniforms.front.value.w = mist.uniforms.driven.value.x = mist.uniforms.head.value = mist.uniforms.dusk.value.x = 0;
                    }
                    // Dust devils ask for a high sun on bare, dry ground and hardly any wind.
                    dustDevils?.update(motionDt, camera, u.windVec.value, !(sky.sunDir.y > 0.42) ? 'sun' : u.snowCover.value > 0.02 ? 'snow'
                        : u.rainK.value * (1 - u.sandK.value) > 0.01 || u.wetness.value > 0.05 ? 'dry' : (w.windK ?? 0) >= 1 || coming || wall ? 'calm' : w.grey * k >= 0.3 ? 'clear' : null);
                    vortices?.update(motionDt, camera, (w.tornado ?? 0) * k, cut, { toward: wind.origin === null ? null : wind.origin + Math.PI,
                        ...(sys._trans && { wished: (sys._trans.toDef.tornado ?? 0) * sys._trans.toK, seconds: sys._trans.dur }) });
                    cut = false;
                    sky.fitLayer?.();
                }
                diagnostics.precipitation.rainVisible = rainInst.visible;
                diagnostics.precipitation.intensity = Number(u.rainK.value);
                wetnessStats.wetness = Number(u.wetness.value);
                wetnessStats.surfaceWater = Number(u.surfaceWater.value);
                wetnessStats.targetWetness = Number(u.wetTarget.value);
                return true;
            },
            dispose() {
                if (disposed) return;
                disposed = true;
                if (weatherRegistry.get(scene) === sys) weatherRegistry.delete(scene);
                sys._trans = null;
                // Terrain and the reflection probe survive skybox rebuilds;
                // restore their original roots so wrappers cannot stack.
                // Twice: the snow on a leaf may lie over this colour or under it.
                for (const mat of wrappedRoots.keys()) { mat.removeEventListener?.('dispose', letGo); unwrap(mat); }
                snowDepth.dispose();
                for (const mat of wrappedRoots.keys()) unwrap(mat);
                surfaceField.dispose();
                listener.dispose();
                accumulation.dispose();
                wrapped.clear();
                // drop any outstanding wrap queue too, so a disposed system
                // stops holding references to the scene's materials
                wetPending = null;
                wrappedRoots.clear();
                receiverNames.length = 0;
                bolt.intensity = 0;
                boltK.value = 0;
                boltChannelK.value = 0;
                boltMesh.visible = false;
                if (sky?.uniforms?.lightningStrike?.value) {
                    sky.uniforms.lightningStrike.value.w = 0;
                }
                mist.reset();
                vortices?.dispose();
                tornado?.dispose();
                dustFront?.dispose();
                stormFront?.dispose();
                dustDevils?.dispose();
                devil?.dispose();
                scene.remove(rainInst, splashInst, bolt, boltMesh, ...impactObjects);
                rainInst.dispose?.();
                splashInst.dispose?.();
                for (const slot of impactSlots) {
                    slot.sparks.dispose?.();
                    slot.puffs.dispose?.();
                    slot.sparkMaterial.dispose();
                    slot.puffMaterial.dispose();
                }
                for (const scorch of scorchSlots) scorch.material.dispose();
                rainGeo.dispose();
                drift.geometry.dispose();
                drift.material.dispose();
                splashGeo.dispose();
                boltGeo.dispose();
                impactSparkGeometry.dispose();
                impactPuffGeometry.dispose();
                scorchGeometry.dispose();
                rainMat.dispose();
                splashMat.dispose();
                boltMat.dispose();
            },
        };
        weatherRegistry.set(scene, sys);
        return sys;
    };
    console.log('[weather_system] makeWeatherSystem v2 — world-tiled deterministic rain, water-look streaks, live palette greying, hash-scheduled lightning, wetness/puddles');
})();
