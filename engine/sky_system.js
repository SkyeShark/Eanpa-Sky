// sky_system.js — WORLD-SPACE volumetric sky for eidoverse.
//
// Replaces the old screenspace cloud pipeline's weak spots:
//   · clouds live on a camera-centered DOME rendered in the scene pass —
//     depth-tests against geometry natively (no depth-keying), rays are
//     world-anchored (no off-frame-sun striping), edges get real MSAA
//   · a proper SUN: HDR disc + corona on the celestial layer, and a
//     time-of-day palette that drives cloud lighting AND scene lights
//   · night: NASA moon (real face from the LROC color map, real phases from
//     sun-relative lighting) + Tycho star map, slow sky rotation
//   · cloud TYPES: cumulus / stratus / cirrus / clear as uniform presets
//   · distance fade into horizon haze (kills the hard horizon clamp band)
//   · optional pure-sky HDRI backdrop blended under the procedural layers
//
// The low clouds are a volume (cloud_volume.js): cumulus cells or broad decks
// walked along each view ray, lit by the sun, the sky and the ground. High ice
// clouds are one filtered sheet above them.
//
//   const sky = await makeSkySystem({ scene, textures: { stars, moon, hdri? } });
//   sky.setTime(18.6);            // hours 0-24 (drives sun+moon arcs)
//   sky.setClouds('cumulus');     // cumulus | stratus | cirrus | clear
//   sky.applyToLights({ sun, hemi, fog: scene.fog });
//   // per frame: sky.update(t, camera)
import { makeCloudShadowMap } from './cloud_shadow_map.js';
import { createCloudMotion, createPatternDrift } from './cloud_motion.js';
import { makeCloudUniformSnapshot } from './cloud_uniform_snapshot.js';
import { makeCloudVolume } from './cloud_volume.js';
import { bakeDeckPattern } from './deck_pattern.js';
import { sharedGroundMist } from './ground_mist.js';
import { panoramaDirection, panoramaPixel } from './cloud_panorama_map.js';
import { airAt, goldAt, makeAir } from './sky_air.js';

// Tileable 1/f weather map. Thresholding white noise gives fuzz and not cloud masses
// (equal power at all scales); masses need the large scales to rule. r: where clouds
// stand, g: a field of its own on the scale of puffs, b: the broad regions, a: rolls and
// cells of a deck. It depends on nothing but these numbers, so it is made once and every
// sky of the page reads the same values.
const WSZ = 512;
let weatherValues = null;
function weatherMapValues() {
    if (weatherValues) return weatherValues;
    const wpix = new Float32Array(WSZ * WSZ * 4);     // 0..1
    const wHash = (i, j, s) => {
        let n = (i * 374761393 + j * 668265263 + s * 2246822519) >>> 0;
        n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
        return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
    const fbmAt = (uu, vv, seedBase, baseCells = 8, octaves = 5) => {
        let val = 0, amp = 0.5, cells = baseCells, norm = 0;
        for (let o = 0; o < octaves; o++) {
            const x = uu * cells, y = vv * cells;
            const xi = Math.floor(x), yi = Math.floor(y);
            const xf = x - xi, yf = y - yi;
            const sx = xf * xf * xf * (xf * (xf * 6 - 15) + 10), sy = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
            const w = (a, b) => wHash(((a % cells) + cells) % cells, ((b % cells) + cells) % cells, seedBase + o);
            const n0 = w(xi, yi) + (w(xi + 1, yi) - w(xi, yi)) * sx;
            const n1 = w(xi, yi + 1) + (w(xi + 1, yi + 1) - w(xi, yi + 1)) * sx;
            val += amp * (n0 + (n1 - n0) * sy);
            norm += amp; amp *= 0.55; cells *= 2;
        }
        return Math.min(1, Math.max(0, ((val / norm) - 0.5) * 1.9 + 0.5));
    };
    const REGIONS = { mean: 0.635, spread: 0.30 }, waves = [];
    for (let i = 0; waves.length < 18; i++) {
        const kx = Math.round((wHash(i, 1, 71) * 2 - 1) * 4), ky = Math.round((wHash(i, 2, 71) * 2 - 1) * 4), size = Math.hypot(kx, ky);
        if (size > 1.3 && size < 3.4) waves.push([kx, ky, wHash(i, 3, 71), size ** -1.6]);
    }
    const power = Math.sqrt(waves.reduce((all, wave) => all + wave[3] * wave[3] / 2, 0));
    for (const wave of waves) wave[3] /= power;
    for (let wy = 0; wy < WSZ; wy++) for (let wx = 0; wx < WSZ; wx++) {
        const k = (wy * WSZ + wx) * 4;
        wpix[k] = fbmAt(wx / WSZ, wy / WSZ, 11);
        // .g starts 4 octaves up (cells 32..512): same puff feature sizes as
        // before but the tile is the full 20 km — the old 5 km repeat put ~5
        // copies of the same puff layout across the visible deck (read as
        // seams/pinches where the pattern met itself)
        wpix[k + 1] = fbmAt(wx / WSZ, wy / WSZ, 137, 32);
        // .b: only the broad regions. Cumulus shrink and grow by it, so gently
        // that the stored distances to their surfaces stay true. (A few waves that
        // fit the tile: noise of so few cells would show its squares as square gaps.)
        let sum = 0;
        for (const [kx, ky, phase, height] of waves) sum += height * Math.cos(2 * Math.PI * (kx * wx / WSZ + ky * wy / WSZ + phase));
        wpix[k + 2] = Math.min(1, Math.max(0, REGIONS.mean + REGIONS.spread * sum));
    }
    // .a: the rolls and cells of a broad deck, baked half as fine
    const PSZ = WSZ / 2, rolls = bakeDeckPattern(fbmAt, wHash, PSZ);
    for (let wy = 0; wy < WSZ; wy++) for (let wx = 0; wx < WSZ; wx++) {
        const x = wx >> 1, y = wy >> 1, x1 = (x + (wx & 1)) % PSZ, y1 = (y + (wy & 1)) % PSZ;
        wpix[(wy * WSZ + wx) * 4 + 3] = (rolls[y * PSZ + x] + rolls[y * PSZ + x1] + rolls[y1 * PSZ + x] + rolls[y1 * PSZ + x1]) / 4;
    }
    return weatherValues = wpix;
}

(function () {
    const T3 = globalThis.THREE;
    const {
        uniform, Fn, vec2, vec3, vec4, float, Loop, Break, If,
        sin, cos, fract, floor, mix, clamp, smoothstep, step, dot, length,
        normalize, max, min, abs, exp, pow, sqrt, acos, asin,
        positionWorld, cameraPosition, screenCoordinate,
    } = T3;
    const atan2f = T3.atan2 || T3.atan;
    const V = (x, y, z) => new T3.Vector3(x, y, z);

    // ---------------- time-of-day palette (sun-elevation keyed, degrees) ----------------
    // The colours of a high sun, which every weather is tuned to. Below 26 degrees they
    // pass over into those of the computed air (sky_air.js), and after dusk into night.
    const TOD = [
        { el: 30,  zen: [0.060, 0.185, 0.500], hor: [0.400, 0.550, 0.72], sun: [1.00, 0.94, 0.86], int: 2.60, star: 0 },
        { el: 70,  zen: [0.045, 0.160, 0.470], hor: [0.380, 0.530, 0.70], sun: [1.00, 1.00, 1.00], int: 3.00, star: 0 },
    ];
    // The clear sky by day, as shares of what the computed air shows at its foot and overhead:
    // a camera set for sunlit clouds shows the blue behind them deep.
    const DEEP = { zen: [0.57, 0.66, 0.62], hor: [0.18, 0.247, 0.365] };
    const NIGHT = { zen: [0.0075, 0.0125, 0.031], hor: [0.021, 0.031, 0.060] };
    const ramp = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
    /** height of the sun (degrees) below which the moon is the light, and how much of it has come through */
    const MOONRISE = -5.5, moonShare = (el) => ramp(MOONRISE, -13, el);
    /** 1 by day, 0 while the light of a low sun is that of the computed air */
    const highSun = (el) => ramp(8, 26, el);
    const lerpA = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
    const dayAt = (elDeg) => {
        if (elDeg <= TOD[0].el) return TOD[0];
        if (elDeg >= TOD[TOD.length - 1].el) return TOD[TOD.length - 1];
        for (let i = 0; i < TOD.length - 1; i++) {
            const a = TOD[i], b = TOD[i + 1];
            if (elDeg >= a.el && elDeg <= b.el) {
                const k = (elDeg - a.el) / (b.el - a.el);
                return { el: elDeg, zen: lerpA(a.zen, b.zen, k), hor: lerpA(a.hor, b.hor, k), sun: lerpA(a.sun, b.sun, k), int: a.int + (b.int - a.int) * k, star: a.star + (b.star - a.star) * k };
            }
        }
        return TOD[TOD.length - 1];
    };
    const todAt = (elDeg) => {
        const day = dayAt(elDeg), high = highSun(elDeg);
        if (high === 1) return day;
        const air = airAt(elDeg), dark = ramp(-4, -16, elDeg), most = Math.max(...air.sun, 1e-6);
        const add = (c, night) => c.map((v, i) => v + night[i] * dark);
        return {
            el: elDeg, star: ramp(-6.5, -15, elDeg),
            zen: lerpA(add(air.zenith, NIGHT.zen), day.zen, high), hor: lerpA(add(air.horizon, NIGHT.hor), day.hor, high),
            sun: lerpA(air.sun.map((v) => v / most), day.sun, high), int: most / 7 * (1 - high) + day.int * high,
        };
    };

    // ---- finite-angular-size source (opts.sourceAngularRadiusDeg) ----------
    // The TOD table above is authored for a ~0.25 deg-radius sun, so every
    // knot near the horizon encodes a POINT source: fully up above el 0, gone
    // below it, whole twilight compressed into roughly 8 deg of elevation.
    // A red giant seen from close orbit has an angular RADIUS of ~16 deg, and
    // the geometry is not a detail: its lower limb touches the horizon while
    // the centre is still at +16, half the disc is still pouring light at
    // el 0, and the upper limb does not set until -16. Driving that star with
    // the point-source curve is what makes its sunset read narrow and abrupt,
    // like a small sun, instead of the long wide burn a giant actually gives.
    //
    // Rather than hand-authoring a second table, integrate the authored one
    // over the source's own solid angle: sample the point-source response
    // across the disc and weight each slice by that slice's chord width
    // (sqrt(1 - t^2) for a uniform disc). That is a convolution of the palette
    // with the source profile — the textbook way to turn a point response
    // into an extended-source response — so it stretches sunset over the full
    // angular diameter and softens the terminator without inventing colours.
    // Rdeg = 0 short-circuits to todAt, so existing worlds are bit-identical.
    // The spread must also TAPER OFF as the disc sets, and this is physics
    // rather than taste: a slice of the disc that is below the horizon is
    // occluded by the world and contributes no light at all, so it must not
    // be averaged in. Without the taper the convolution keeps reaching up
    // into twilight entries long after the star is down and perturbs the
    // night palette — measured: at 01:00 it removed the copper highlight
    // from the metal spheres. Scaling the radius by the fraction of the disc
    // still above the horizon makes R_eff reach exactly 0 the moment the
    // upper limb sets, so from there down todDisc IS todAt by construction
    // and night is untouched, not merely argued to be.
    const DISC_TAPS = 11;
    const todDisc = (elDeg, Rdeg) => {
        if (!(Rdeg > 0.05)) return todAt(elDeg);
        const Reff = Rdeg * Math.max(0, Math.min(1, (elDeg + Rdeg) / Rdeg));
        if (!(Reff > 0.05)) return todAt(elDeg);
        const zen = [0, 0, 0], hor = [0, 0, 0], sun = [0, 0, 0];
        let int = 0, star = 0, wsum = 0;
        for (let i = 0; i < DISC_TAPS; i++) {
            const t = ((i + 0.5) / DISC_TAPS) * 2 - 1;        // -1..1 across the disc
            const w = Math.sqrt(Math.max(0, 1 - t * t));      // chord width at t
            const p = todAt(elDeg + t * Reff);
            for (let c = 0; c < 3; c++) {
                zen[c] += p.zen[c] * w; hor[c] += p.hor[c] * w; sun[c] += p.sun[c] * w;
            }
            int += p.int * w; star += p.star * w; wsum += w;
        }
        const n = 1 / wsum;
        return {
            el: elDeg,
            zen: zen.map((v) => v * n), hor: hor.map((v) => v * n), sun: sun.map((v) => v * n),
            int: int * n, star: star * n,
        };
    };

    // ---------------- cloud presets ----------------
    // Where:   largeT / largeA   threshold and gain on the weather map (coverage)
    //          weatherT          thins broad masses; cellK 1 = separate cumulus
    //                            cells, 0 = one broad mass; cellScale > 1 = smaller
    // Layer:   start / height    base and depth in metres; relief = metres between
    //                            the highest and the lowest part of the underside
    // Surface: lumpK / fineK     how far large and fine lumps stand out, 1 = as in nature
    //          edge              metres from clear air to solid cloud
    //          foldK             1 = long soft folds (decks) instead of round lumps
    //          scudK             1 = the base hangs in shreds
    //          rollK             1 = a deck breaks into rolls and cells with thin seams
    // Density: finalMul          0.24 is a fair-weather cumulus
    // Ice trails high above: wispOn (0 without them), wispStrength and wispOpacity how much light they stop
    const PRESETS = {
        cumulus: { largeT: 0.45, largeA: 3.0, weatherT: 0.30, finalMul: 0.24, wScale: 1.0, dScale: 1.0, start: 1150, height: 820, stretch: [1, 1, 1], lightK: 1.0,
            cellK: 1, cellScale: 1, lumpK: 1, fineK: 1.25, edge: 14, foldK: 0, scudK: 0, relief: 30 },
        stratus: { largeT: 0.12, largeA: 2.0, weatherT: 0.08, finalMul: 0.16, wScale: 0.55, dScale: 0.7, start: 750, height: 260, stretch: [1, 0.7, 1], lightK: 0.7,
            cellK: 0, cellScale: 1, lumpK: 1, fineK: 1, edge: 34, foldK: 0.75, scudK: 0.35, rollK: 0.8, relief: 150 },
        // Cirrus is a sparse ice veil led by the filament layer.
        cirrus:  { largeT: 0.48, largeA: 2.0, weatherT: 0.34, finalMul: 0.0, wScale: 1.2, dScale: 1.0, start: 3400, height: 230, stretch: [0.55, 1.1, 1.8], lightK: 0.16,
            cellK: 1, cellScale: 1, lumpK: 1, fineK: 1, edge: 28, foldK: 0, scudK: 0, relief: 30,
            wispOn: 1.0, wispStrength: 1.08 },
        clear:   { largeT: 0.95, largeA: 1.0, weatherT: 0.95, finalMul: 0.00, wScale: 1.0, dScale: 1.0, start: 1150, height: 820, stretch: [1, 1, 1], lightK: 0.0,
            cellK: 1, cellScale: 1, lumpK: 1, fineK: 1, edge: 28, foldK: 0, scudK: 0, relief: 30 },
    };

    globalThis.makeSkySystem = async function makeSkySystem({ scene, textures = {}, opts = {} } = {}) {
        const R_EARTH = opts.earthRadius ?? 6371000;
        const DOME_R = opts.domeRadius ?? 3200;
        // Steps a view ray may take through the low clouds. Most end far sooner:
        // clear air is crossed in long strides and opaque cloud stops the walk.
        const N_MARCH = Math.max(24, Math.round(opts.skySamples ?? 96));
        // Samples of the shared shadow field along the light. A low sun crosses the
        // layer for kilometres, so this must not be thinned out to save time; the
        // field is small and refreshed ten times a second.
        const N_CLOUD_SHADOW = Math.max(32, Math.min(96, Math.round(opts.cloudShadowSamples ?? 64)));
        // The old animated interleaved-gradient output dither becomes visible
        // as diagonal line grain after the optimized pass is downsampled and
        // enlarged. These domes render in HDR (including the offscreen cloud
        // target), so quantization dither belongs after tone mapping, not in
        // cloud radiance. Keep an explicit lookdev opt-in, but ship it off.
        const OUTPUT_DITHER = Math.max(0, opts.outputDither ?? 0);

        // ---------------- uniforms (JS-driven state) ----------------
        const u = {
            time: uniform(0),
            sunDir: uniform(V(0, 0.3, 1).normalize()),        // true sun (disc, palette)
            cloudLightDir: uniform(V(0, 0.3, 1).normalize()), // sun by day, moon by night
            cloudLightColor: uniform(V(1, 0.9, 0.8)),
            cloudAmbSky: uniform(V(0.2, 0.5, 1.0)),
            cloudAmbGround: uniform(V(0.8, 0.8, 0.8)),
            zenith: uniform(V(0.15, 0.38, 0.82)),
            horizon: uniform(V(0.62, 0.78, 0.92)),
            sunColor: uniform(V(1, 0.95, 0.9)),
            airPlace: uniform(0.5),    // where in the volume of clear skies the sun stands
            airDay: uniform(1),        // 1 under a high sun, 0 under a low one
            nightAir: uniform(0),      // 1 once the sky holds only the light of the night
            moonPlace: uniform(0.5), moonAir: uniform(V(0, 0, 0)),   // the same air lit by the moon: a faint day
            // the computed sky's own zenith and horizon: palette and weather change it by the difference
            clearZenith: uniform(V(0.15, 0.38, 0.82)), clearHorizon: uniform(V(0.62, 0.78, 0.92)),
            iceLightColor: uniform(V(1, 0.9, 0.8)),        // light at the height of the ice clouds: it lasts longest
            cloudLightHigh: uniform(V(1, 0.9, 0.8)),       // light on the tops of deep clouds
            cloudGlow: uniform(V(0, 0, 0)),                // the glow around a low sun, seen through thin edges of cloud
            coverOpen: uniform(1),                         // a camera set for a clear sunset is opened again under a closed cover
            coverTint: uniform(V(1, 1, 1)),                // colour of all light that falls on a closed deck, strongest channel 1
            sunDiscI: uniform(48),
            solarVisibility: uniform(1),
            solarSkyVisibility: uniform(1),
            sunGlowI: uniform(1),      // forward-scatter glow lobes gate — scenes with a custom celestial body AS the sun zero this (the disc obeys sunDiscI; these lobes previously bled a bright white core through any body riding sunDir)
            starFade: uniform(0),
            // additive night skyglow (light pollution): a scene with a glowing
            // shield/city lifts the sky background and drowns faint stars.
            // Default black = zero change anywhere it isn't driven.
            skyGlow: uniform(new T3.Color(0, 0, 0)),
            moonDir: uniform(V(0, -1, 0)),
            moonRight: uniform(V(1, 0, 0)),
            moonUp: uniform(V(0, 1, 0)),
            moonCos: uniform(Math.cos((opts.moonAngularDeg ?? 1.6) * Math.PI / 360 * 2)),
            // the axes of the star map in the world: its middle, its north pole, a quarter turn west of the middle
            starX: uniform(V(1, 0, 0)), starY: uniform(V(0, 1, 0)), starZ: uniform(V(0, 0, 1)),
            starAir: uniform(V(0.092, 0.147, 0.258)),     // what one more air above takes from starlight, for each colour
            moonLightK: uniform(0),
            hdriMix: uniform(textures.hdri ? (opts.hdriMix ?? 0.55) : 0),
            hdriDim: uniform(1),
            // cloud preset uniforms
            largeT: uniform(0.18), largeA: uniform(3.0), weatherT: uniform(0.28), finalMul: uniform(0.40),
            wScale: uniform(1.0), dScale: uniform(1.0),
            cloudStart: uniform(700), cloudHeight: uniform(520), heapTall: uniform(1),       // (heapTall: how much taller than drawn the single cumulus are)
            stretch: uniform(V(1, 1, 1)),
            lightK: uniform(1.0),
            cloudTint: uniform(V(1, 1, 1)),
            cloudDim: uniform(1),      // weather-system hook for rain, shafts, and Ringworld reflection response
            cloudRadiance: uniform(1), // cloud-form readability; severe weather may lift this without brightening rain/shafts/ring
            cloudWeatherGrey: uniform(0),
            // The light that the land sends up (radiance), for the light map; w: 1 once somebody has said it.
            landGlow: uniform(new T3.Vector4(0, 0, 0, 0)),
            // WORLD-level cloud exposure, multiplied on top of cloudRadiance.
            // The weather system owns cloudRadiance (it rewrites it per state),
            // so a scene that needs a permanent exposure offset — an alien
            // star whose cloud radiance would otherwise tone-map to white —
            // sets this instead and weather can never clobber it.
            cloudRadianceScale: uniform(1),
            wispOn: uniform(0),
            wispStrength: uniform(1),
            wispOpacity: uniform(1),
            wispFilament: uniform(1),
            clearWay: uniform(0),      // 1 while a picture of the clear way is handed in
            iceInDome: uniform(1),     // 0 when the host lays the ice sheet behind the clouds itself
            // Dark Thunderstorm renders only the lowest part of its semantic
            // ~19.3 km cumulonimbus system: a bounded 1.1-1.45 km core/scud
            // volume. Settled storms keep the ordinary volumetric march as a
            // foreground underlayer, while Beer
            // extinction supplies the sealed backing behind it.
            stormCanopy: uniform(0),
            celestialVisibility: uniform(1),
            lightningFlashColor: uniform(V(1, 1, 1)),
            // xyz = world strike origin; w = instantaneous flash strength.
            lightningStrike: uniform(new T3.Vector4(0, 500, 0, 0)),
            shaftK: uniform(opts.shafts ?? 0),
            shaftDen: uniform(opts.shaftDensity ?? 3e-5),
            precipK: uniform(0),   // world rain: curtain density under dense weather cells (weather-system hook)
            precipLo: uniform(0.95), precipHi: uniform(1.55),
            virgaK: uniform(0),    // the part of it that never reaches the ground
            underK: uniform(1),    // light in the air under a closed deck, as a share of the horizon's
            cloudDisplacement: uniform(V(0, 0, 0)),
            // how far each pattern is ahead of that drift times its scale of now (cloud_motion.js)
            mapShift: uniform(new T3.Vector2(0, 0)), cellShift: uniform(new T3.Vector2(0.37, 0.11)), lumpShift: uniform(V(0, 0, 0)), iceShift: uniform(new T3.Vector2(0, 0)),
            iceWay: uniform(new T3.Vector2(0, 1)),             // along the trails of the high ice; they keep it while they can be seen, whatever way the wind turns below
            skyWind: uniform(V(0, 0, 10.3)), // ONE wind drives cloud drift, weather-cell motion, and (via weather system) rain shear
            // A storm line: (x, position, z, strength). It moves along (x, z); position
            // is where it stands along that way. frontBase/frontTop: metres.
            front: uniform(new T3.Vector4(1, -30000, 0, 0)), frontBase: uniform(720), frontTop: uniform(8200),
            frontCalm: uniform(0),     // 1: the air in front of the line clears of small clouds
            frontDepth: uniform(10500),        // how far behind its line the storm ends (metres on Earth)
            frontGrown: uniform(0),    // 0..1: how tall this storm has grown at the most
            fadeDist: uniform(opts.cloudFadeDist ?? 42000),   // farthest low cloud drawn (m)
            hazeDist: uniform(opts.cloudHazeDist ?? 38000),   // distance at which clear air has mostly swallowed a cloud (m)
            cloudFloor: uniform(700), cloudTop: uniform(2000), // lowest and highest point any low cloud reaches (m), derived
            rainTop: uniform(700),     // where the far rain ends, high up (m), derived
            tanHalfFov: uniform(0.6),
            // shape of the low layer, see PRESETS
            cellK: uniform(1), cellScale: uniform(1), lumpK: uniform(1), fineK: uniform(1),
            edge: uniform(28), foldK: uniform(0), scudK: uniform(0), rollK: uniform(0), relief: uniform(30), cloudSunK: uniform(1),
            cloudShadowStrength: uniform(1),
            projInv: uniform(new T3.Matrix4()),
            camWorld: uniform(new T3.Matrix4()),
        };
        // Shared atmospheric state is identical for every material in a frame.
        // Camera matrices remain render-scoped because sky captures change view.
        if (T3.frameGroup) for (const [name, node] of Object.entries(u)) {
            if (name !== 'projInv' && name !== 'camWorld') node.setGroup(T3.frameGroup);
        }

        // ---------------- shared noise (donor pattern: data-texture value noise) ----------------
        const NSZ = 256;
        const pix = new Uint8Array(NSZ * NSZ * 4);
        let seed = 987654321 >>> 0;
        const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
        for (let i = 0; i < pix.length; i++) pix[i] = (rnd() * 256) | 0;
        const noiseTex = new T3.DataTexture(pix, NSZ, NSZ, T3.RGBAFormat);
        noiseTex.wrapS = noiseTex.wrapT = T3.RepeatWrapping;
        noiseTex.minFilter = noiseTex.magFilter = T3.LinearFilter;
        noiseTex.needsUpdate = true;
        const noiseNode = T3.texture(noiseTex);

        const noise2 = (p) => {
            const i = floor(p), f = fract(p);
            const sm = f.mul(f).mul(float(3).sub(f.mul(2)));
            return noiseNode.sample(i.add(sm).add(0.5).div(NSZ)).level(0).r;   // EANPA: explicit LOD — Chrome/Tint forbids implicit-derivative sampling in divergent flow
        };
        const wpix = weatherMapValues();      // 0..1, read by weatherAt() too
        // half floats: with bytes, a deck kilometres deep would show their steps
        const weatherTex = new T3.DataTexture(Uint16Array.from(wpix, T3.DataUtils.toHalfFloat), WSZ, WSZ, T3.RGBAFormat, T3.HalfFloatType);
        weatherTex.wrapS = weatherTex.wrapT = T3.RepeatWrapping;
        weatherTex.minFilter = weatherTex.magFilter = T3.LinearFilter;
        weatherTex.needsUpdate = true;
        const weatherNode = T3.texture(weatherTex);

        // A periodic optical-depth atlas of sheared ice trails. Hosts may
        // supply their own linear coverage texture; the built-in asset is
        // owned and released with this sky. One mip-filtered read replaces
        // many analytic plumes in both the visible layer and shadow field.
        const ownsCirrusTexture = !textures.cirrus;
        const cirrusTex = textures.cirrus ?? await new T3.TextureLoader().loadAsync(
            new URL('../assets/weather/cirrus_ice_trails.png', import.meta.url).href,
        );
        if (ownsCirrusTexture) {
            cirrusTex.name = 'eanpa_cirrus_ice_trails';
            cirrusTex.colorSpace = T3.NoColorSpace;
            cirrusTex.wrapS = cirrusTex.wrapT = T3.RepeatWrapping;
            cirrusTex.minFilter = T3.LinearMipmapLinearFilter;
            cirrusTex.magFilter = T3.LinearFilter;
            // seen at a slant a pixel covers a long thin piece of the sheet
            cirrusTex.anisotropy = 16;
        }
        const cirrusNode = T3.texture(cirrusTex);

        // Pixel jitter needs a genuine 2D decorrelating hash. Feeding screen
        // XY plus a constant Z through hash3 leaves one factor constant and
        // exposes product-hash ridges as intermittent diagonal/line grain in
        // low-resolution Ringworld and storm passes. Hoskins' bounded 2D→1D
        // hash is stable frame-to-frame but has no directional ramp lattice.
        const hashScreen = (pIn) => {
            const a = fract(vec3(pIn.x, pIn.y, pIn.x).mul(vec3(0.1031, 0.1030, 0.0973)));
            const d = dot(a, vec3(a.y, a.z, a.x).add(33.33));
            const b = a.add(d);
            return fract(b.x.add(b.y).mul(b.z));
        };
        // ---------------- weather map lookups shared by clouds, rain and lightning ----------------
        // One .r tile spans 20 km / wScale. Fragments pick an explicit level:
        // Chrome forbids implicit derivatives in branching code.
        const wSampleL = (uvNode) => weatherNode.sample(uvNode).level(0).r;
        const wSampleS = (uvNode) => weatherNode.sample(uvNode).level(0).g;
        // The weather map has no height, so on the ring deck's steep climb one
        // value would paint a streak up the whole slope. Leaning the lookup by
        // the height in the layer breaks it into stacked cells; flat decks are
        // unchanged.
        const RING_SHEAR_K = Number(opts.ringShear ?? 2.0);
        const ringZShear = (pIn, ch) => RING_R
            ? ringSlopeAt(pIn).mul(ch).mul(RING_THICK * RING_SHEAR_K)
            : float(0);
        // SCREEN-RAY direction: from camera matrices + screen UV, NOT from
        // interpolated mesh position. Along shared dome-triangle edges, MSAA
        // shades the pixel from both triangles at slightly different
        // interpolation positions; the nonlinear march amplifies that into
        // faint parallel seam lines along the whole 7.5-degree triangle
        // grid. Uniform-matrix math is bit-identical per pixel -> seams
        // impossible by construction.
        const screenRayDir = () => {
            // The previous offscreen workaround fell back to an interpolated
            // sphere position in optimized modes. That made the ray differ
            // across dome triangles, and dense Ringworld/Dark Storm clouds
            // exposed the triangle grid as intermittent line grain. Three's
            // WebGPU getViewPosition already applies the framebuffer-origin
            // conversion for both canvas and render targets; a second manual
            // target flip points the upper half of the pass below the horizon.
            // Reconstruct the same orientation-true ray per pixel everywhere.
            if (T3.getViewPosition && T3.screenUV) {
                const vp = T3.getViewPosition(T3.screenUV, float(0.5), u.projInv);
                return normalize(u.camWorld.mul(vec4(normalize(vp), 0)).xyz);
            }
            return normalize(positionWorld.sub(cameraPosition));
        };

        // far-root shell intersection, numerically STABLE at planet scale.
        // The textbook (−b+√D)/2 cancels catastrophically in fp32: b² sits at
        // ~1.6e14 where one ulp ≈ 1.7e7, quantizing t into ~12 m stair-bands —
        // iso-distance arcs that render as SEAMS in thin cloud layers. Same for
        // |oc|²−rad² (two ~4e13 operands). Fixes: c expanded so small quantities
        // stay small (s = shell height above ground, NOT planet radius), and
        // t₊ = −2c/(b+√D) instead of the cancelling numerator.
        const shellFar = (org, dir, s) => {
            const ocy = org.y.add(R_EARTH);
            const b = dot(dir, vec3(org.x, ocy, org.z)).mul(2);
            const c = org.x.mul(org.x).add(org.z.mul(org.z))
                .add(org.y.sub(s).mul(org.y.add(s).add(2 * R_EARTH)));
            const D = max(b.mul(b).sub(c.mul(4)), 0);
            return c.mul(-2).div(b.add(sqrt(D)));
        };
        // altitude above ground without |p−earthC|−R cancellation (0.5 m ulp
        // steps → horizontal micro-bands in the density height profile).
        // opts.ringCurve (= ring radius): RINGWORLD mode — the atmosphere is
        // RING-NATIVE: cloud "altitude" = radial distance INWARD from the
        // band's surface, h = R − dist(p, ring axis). The deck hugs the
        // ring's interior all the way around BY CONSTRUCTION — no rise hack,
        // no follow clamp. (Every flat-ground correction we stacked — capped
        // parabola, true-circle rise, tangent extension — still read as "an
        // earth sky bolted over a ring" the moment an exterior lookdev
        // camera saw the shape from outside.) Near the bottom this equals
        // the old y-height, so the ground-level look is unchanged; the
        // march window (sTop shell) bounds how far up the arc the volumetric
        // lining renders, and the band's 2D sheet carries the rest.
        const RING_R = opts.ringCurve ?? 0;
        const RING_RISE_MAX = RING_R ? RING_R * 0.60 : 0;   // march-ceiling allowance up the arc
        const RING_BASE = opts.ringCloudBase ?? 450;        // deck base over the local scene (m)
        const RING_THICK = opts.ringCloudThick ?? 280;      // deck thickness (m)
        // THE PROFILE IS A ROUNDED-CORNER CHORD (a square with beveled
        // edges): dead-flat across the local scene, then a TRUE CIRCULAR
        // ARC lifting the far deck, then a clean density fade-out.
        // BAND-MATCHING IS DELIBERATELY ABSENT: the ring band renders at
        // renderOrder −99 with no depth write and the cloud dome composites
        // over it at −98, so clouds ALWAYS draw in front of the halo — any
        // geometric "hug/kiss the band" is unobservable by construction.
        // The profile is a pure LOOK: flat local ceiling + a far upward
        // sweep.
        // The arc is a circular fillet (a smoothstep ramp is near-linear
        // mid-window — it read as "a flat plane that angled"): radius from
        // window W and rise D in closed form, r = (W² + D²) / 2D. The arc
        // top's slope is W/(r−D) — keep it ≤ ~1.7 (W ≳ 1.7·D) or cloud
        // forms smear along the climb.
        // HARDCODED — recovered wide profile (tuned at R=5000, expressed
        // R-relative so the shape scales with the ring): flat 4200, crest
        // 4900, rise 350, end 4975. Both sides use abs(z), so the 8.4 km
        // middle is centered and the circular turns begin at ±4.2 km.
        // Deliberately NOT config/opts: this is the ringworld sky's
        // authored shape, not a user knob.
        const RING_ZFLAT  = RING_R * 0.84;   // flat chord half-span (m)
        const RING_ZCREST = RING_R * 0.98;   // arc crest z — the climb ends here
        const RING_RISE   = RING_R * 0.07;   // crest height above the base (m)
        const RING_ZEND   = RING_R * 0.995;  // density fade-out completes (m)
        const RING_ARC_W  = Math.max(RING_ZCREST - RING_ZFLAT, 1);
        const RING_ARC_RAD = (RING_ARC_W * RING_ARC_W + RING_RISE * RING_RISE) / (2 * Math.max(RING_RISE, 1));
        // Density must finish on the actual crest, even though the recovered
        // profile keeps a farther terminal domain bound. Otherwise the clamped
        // deck creates a faint flat shelf after the circular turn. Keep most
        // of the authored rise fully visible, feathering only its final 20%.
        const RING_VISIBLE_END = Math.min(RING_ZEND, RING_ZCREST);
        const RING_END_FADE = Math.max(RING_ARC_W * 0.20, 1);
        // JS mirror of the profile (slab precompute + external probes)
        const _deckY = (z) => {
            const uz = Math.min(Math.max(Math.abs(z) - RING_ZFLAT, 0), RING_ARC_W * 0.999);
            return RING_BASE + RING_ARC_RAD - Math.sqrt(Math.max(RING_ARC_RAD * RING_ARC_RAD - uz * uz, 1));
        };
        // the whole deck lives in a thin horizontal SLAB the march clips
        // to — without the clip the samples stretch over ~10 km for a
        // ~300 m layer and the deck dissolves into slicing noise
        let RING_SLAB_LO = 0, RING_SLAB_HI = 0;
        if (RING_R) {
            RING_SLAB_LO = RING_BASE - 20;
            RING_SLAB_HI = RING_BASE + RING_THICK * 1.35 + 20;      // (the tallest cumulus reach 1.3)
            for (let z = 0; z <= Math.min(RING_ZEND, RING_R); z += 25) {
                // draped layer: vertical extent = thick·√(1+slope²)
                const sl = (_deckY(z + 50) - _deckY(z - 50)) / 100;
                RING_SLAB_HI = Math.max(RING_SLAB_HI, _deckY(z) + RING_THICK * 1.35 * Math.sqrt(1 + sl * sl) + 20);
            }
        }
        // TSL mirror of the deck profile — used by atmoHeight AND by the
        // density functions' slope-aware weather decorrelation below
        const ringDeckY = (zq) => {
            const uz = clamp(zq.abs().sub(float(RING_ZFLAT)), float(0), float(RING_ARC_W * 0.999));
            return float(RING_BASE + RING_ARC_RAD)
                .sub(sqrt(max(float(RING_ARC_RAD * RING_ARC_RAD).sub(uz.mul(uz)), float(1))));
        };
        const ringSlopeAt = (pIn) => RING_R
            ? ringDeckY(pIn.z.add(60)).sub(ringDeckY(pIn.z.sub(60))).div(120)
            : float(0);
        // (sqrt(R^2 + 2Rh) - R as a series, h = y + |p|^2 / 2R: good to a centimetre up to
        // ten kilometres. Every look at a cloud asks for this.)
        const atmoHeight = (pIn) => {
            if (!RING_R) { const h = pIn.y.add(dot(pIn, pIn).mul(0.5 / R_EARTH)); return h.sub(h.mul(h).mul(0.5 / R_EARTH)); }
            const bigY = ringDeckY(pIn.z);
            // DRAPE the layer on the slope: layer height is measured NORMAL
            // to the envelope, not vertically — with vertical h, every
            // coverage cell on the arc's climb becomes a tall leaning
            // wafer (the streak-column artifact); normal h lays cells along
            // the slope like orographic cloth. Slope by finite difference
            // (the profile is pure arithmetic, no texture taps).
            const slope = ringSlopeAt(pIn);
            const cosT = float(1).div(sqrt(slope.mul(slope).add(1)));
            return u.cloudStart.add(pIn.y.sub(bigY).mul(cosT).mul(u.cloudHeight).div(float(RING_THICK)));
        };
        // RINGWORLD cloud containment: clouds live in the band's atmosphere —
        // but the air BULGES above the edge walls (real containment spills),
        // so the strip is wider than the walls with a soft shoulder, and the
        // local volumetric deck FADES OUT with distance along the ring: a
        // hard-edged narrow corridor converges by perspective into a wedge
        // ("triangular cloud" artifact); beyond a few km the far side's cloud
        // sheet carries the fiction instead. Scattering still fills the dome.
        // Local cloud air deliberately extends far through the Ringworld's
        // open sides across the complete flat run. Only the rising ends taper
        // inward, so their curvature does not read as an outward flare.
        // Even the tapered end remains much wider than the physical band.
        const uLocalHalf = uniform(opts.ringLocalHalf ?? 4000);
        const uBandHalf = uniform(opts.ringBandHalf ?? 483), uSlabLo = uniform(RING_SLAB_LO), uSlabHi = uniform(RING_SLAB_HI);
        // PROPORTIONAL soft shoulder: a hard cut folds perspective into the
        // wedge artifact. Width-only masks are valid at ANY distance (the
        // ring curves in Y-Z, so x is the width axis globally).
        const ringWidth = (pIn) => RING_R
            ? float(1).sub(smoothstep(
                uLocalHalf.mul(0.66), uLocalHalf.mul(1.3), pIn.x.abs(),
            ))
            : float(1);
        const ringStrip = (pIn) => {
            if (!RING_R) return float(1);
            // WIDTH is an authored bound in ALL weather states — never
            // weather-widened. (A grey-driven flood toward a 26 km full-sky
            // ceiling reads as infinite outward clouds over the empty
            // horizon perpendicular to the ring.)
            const wMask = float(1).sub(smoothstep(
                uLocalHalf.mul(0.66), uLocalHalf.mul(1.3), pIn.x.abs(),
            ));
            // along-ring terminal fade — the deck just ENDS cleanly (clouds
            // composite in front of the ring regardless, so no band contact
            // is needed). Density dies across the final fifth of the curve,
            // leaving most of the authored rise visible, and
            // the end NEVER exceeds the arc crest — past the crest the
            // profile holds crest height, so any density there reads as an
            // extra flat shelf hanging off the curve's tip. Weather never
            // overrides this bound either.
            return wMask.mul(float(1).sub(smoothstep(
                float(RING_VISIBLE_END - RING_END_FADE),
                float(RING_VISIBLE_END),
                pIn.z.abs(),
            )));
        };

        /** metres inside the strip where clouds can be at all; negative beyond it */
        const ringInside = RING_R ? (pIn) => min(uLocalHalf.mul(1.3).sub(pIn.x.abs()), float(RING_VISIBLE_END).sub(pIn.z.abs())) : null;

        const UNIT = RING_R ? RING_THICK / 620 : 1;      // the ring's clouds are as much smaller as they hang lower
        /** How far a ray can run through the rain of a coming storm: up to its base. On a ring also only to where the land has
         *  risen before it (a chord of its circle), and to the edge of the band: past that there is nothing to rain on. */
        const rainEnd = (org, dir) => RING_R
            ? min(u.frontBase.sub(u.cloudStart).add(150).mul(UNIT).add(RING_BASE).sub(org.y).div(max(dir.y, 1e-4)),
                min(dir.y.mul(2 * RING_R).div(max(dir.x.mul(dir.x).oneMinus(), 0.02)), max(uBandHalf.sub(org.x.mul(dir.x.sign())), 0).div(max(dir.x.abs(), 1e-3))))
            : min(shellFar(org, dir, u.frontBase.add(150)), float(26000));
        const cloudVolume = makeCloudVolume(T3, {
            u, weatherMap: weatherNode, altitude: atmoHeight,
            thickness: RING_R ? RING_THICK : u.cloudHeight,
            shear: ringZShear, containment: ringStrip, within: ringInside, unit: UNIT,
            // a star many degrees wide lights a cloud from all over its disc
            soften: opts.cloudPhaseSoften ?? 0,
        });
        // angle of one pixel of the current render target
        const screenPixel = () => u.tanHalfFov.mul(2).div(T3.screenSize.y);

        // ---------------- CLOUD DOME material ----------------
        // body parameterized on (dir, org) so the env bake below can evaluate
        // the SAME sky from equirect directions (dome pass uses screen rays)
        // opts.cloudDebug=true: lookdev build that strips every under-the-deck camera
        // assumption — no upward-ray gate, march from the camera over the
        // full range, no distance/horizon fades. Coarse (N_MARCH over the
        // whole fadeDist) but it SHOWS THE SHAPE from any vantage, which is
        // the entire point of a debug view — never cull the subject of a
        // debug. Proper any-vantage rendering is future work.
        const CLOUD_DBG = opts.cloudDebug === true;
        const SHAFTS = (opts.shafts ?? 0) > 0;
        // Ice: the texture holds how much of the light the trails (r) and the thin
        // veil between them (g) stop, looking straight up; it is read as optical depth.
        const iceUV = (pC) => {
            const at = pC.xz.sub(u.cloudDisplacement.xz), shear = u.iceWay;
            return vec2(dot(at, shear).add(u.iceShift.x).negate(), dot(at, vec2(shear.y.negate(), shear.x)).add(u.iceShift.y)).div(18000).add(vec2(.24, .47));
        };
        const iceDepth = (texel) => T3.log(min(texel.rg, 0.985).oneMinus()).negate().mul(vec2(0.17, 0.24));
        /** How much of the sun's light the ice trails take on their way down (0..1). */
        const iceShade = (org) => {
            const far = shellFar(org, u.cloudLightDir, u.cloudStart.add(u.cloudHeight).add(1000));
            const depth = iceDepth(cirrusNode.sample(iceUV(org.add(u.cloudLightDir.mul(far)))).level(0));
            return exp(depth.x.add(depth.y).negate()).oneMinus().mul(smoothstep(0.55, 0.85, u.wispFilament))
                .mul(u.wispOn.mul(u.wispStrength).mul(u.wispOpacity)).min(0.88).mul(mix(0.22, 0.42, u.wispFilament.oneMinus()));
        };
        const clearAir = makeAir(T3, { wide: opts.celestial ? 16 : 0 });
        // The clear sky behind the clouds, without sun disc, moon or stars. Far
        // clouds take this colour as air fills the space in front of them.
        // `glow`: how much of the light around the sun belongs to it.
        const skyGradient = (dir, glow = 1) => {
            const upK = pow(clamp(dir.y.mul(1.35).add(0.02), 0, 1), 0.55);
            // under a closed cover all sides are alike; in between, weather tints and dims the clear sky
            const even = mix(u.horizon, u.zenith, upK);
            if (!glow) return even;
            const changed = mix(u.horizon.div(u.clearHorizon), u.zenith.div(u.clearZenith), upK);
            const clear = clearAir.light(dir, u.sunDir, u.airPlace).add(mix(vec3(...NIGHT.hor), vec3(...NIGHT.zen), upK).mul(u.nightAir)).toVar();
            If(u.moonAir.y.greaterThan(1e-5), () => { clear.addAssign(clearAir.light(dir, u.moonDir, u.moonPlace).mul(u.moonAir)); });
            // Haze lies in thin uneven sheets: without them the foot of the sky is too clean.
            const sheet = (size) => cloudVolume.drift(dir.x.mul(size), dir.y.mul(21 * size), dir.z.mul(size)), sheets = sheet(0.55).mul(1.5).add(sheet(1.4).mul(0.75));
            clear.mulAssign(sheets.mul(exp(abs(dir.y).mul(-13))).mul(0.17).add(1).mul(clearAir.foot(dir.y, u.airDay)));
            return mix(clear.mul(changed), even, u.cloudWeatherGrey);
        };

        const DEGREES = 180 / Math.PI;
        const bandAt = (deg, centre, width) => { const x = deg.sub(centre).div(width); return exp(x.mul(x).negate()); };
        // Rainbow: light leaves a drop bent back by 42 degrees (red outside) and, after one
        // more bounce, by 51 (red inside), a sixth as bright. Each colour piles up at its own
        // edge and trails off on the far side of it, so the sky is pale within the bow and
        // dark between the two. Numbers: rays through water spheres in sunlight, summed over
        // the spectrum and the sun's disc; 1 = the brightest place.
        const rainbow = (dir) => {
            const deg = acos(clamp(dot(dir, u.sunDir).negate(), -1, 1)).mul(DEGREES).toVar();
            const bow = (side, peak, at, width, tail, edge, reach, rest) => {
                const x = deg.sub(vec3(...at)).div(vec3(...width)), beyond = vec3(...edge).sub(deg).mul(side);
                return exp(x.mul(x).negate()).mul(vec3(...peak))
                    .add(smoothstep(-0.35, 0.35, beyond).mul(exp(max(beyond, 0).div(vec3(...reach)).negate()).mul(vec3(...tail)).add(vec3(...rest))));
            };
            return bow(1, [1.232, 1.158, 1.061], [41.96, 41.57, 40.96], [0.326, 0.371, 0.352], [0.393, 0.414, 0.546], [41.94, 41.30, 40.72], [5.52, 2.05, 1.46], [0.05, 0.10, 0.12])
                .add(bow(-1, [0.230, 0.166, 0.131], [51.10, 51.71, 52.73], [0.448, 0.505, 0.446], [0.056, 0.078, 0.102], [51.38, 52.08, 53.01], [7.10, 2.49, 1.86], [0, 0.015, 0.021]));
        };
        // Ice halo: hexagonal plates bend sunlight by 22 degrees at the least, so a
        // ring stands there, sharp and reddish inside. Plates that float level
        // gather it into a sun dog on either side of a low sun.
        const iceHalo = (dir, opacity, even) => {
            const deg = acos(clamp(dot(dir, u.sunDir), -1, 1)).mul(DEGREES).toVar();
            const ring = (edge) => smoothstep(edge - 0.5, edge + 0.25, deg).mul(exp(max(deg.sub(edge + 0.25), 0).mul(-0.42)));
            const level = max(length(u.sunDir.xz), 0.05), low = float(1).sub(smoothstep(0.45, 0.70, u.sunDir.y));
            const side = clamp(dot(dir.xz, u.sunDir.xz).div(max(length(dir.xz), 0.05).mul(level)), -1, 1);
            // Prism of 60 degrees, light `h` above the horizon: a dog stands farther out the higher the sun.
            const around = acos(side).mul(DEGREES), above = asin(clamp(dir.y, -1, 1)).sub(asin(clamp(u.sunDir.y, -1, 1))).mul(DEGREES);
            const bent = sqrt(float(1.7161).sub(u.sunDir.y.mul(u.sunDir.y))).div(level).mul(0.5);
            const inner = asin(clamp(bent, 0, 0.9999)).mul(2 * DEGREES).sub(60);
            const dog = (o) => smoothstep(inner.add(o - 0.6), inner.add(o + 0.2), around).mul(exp(max(around.sub(inner).sub(o + 0.2), 0).mul(-0.33))).mul(bandAt(above, 0, 0.8));
            // Both ride on the light the ice sends anyway: an even veil shows them, thick streaks hardly.
            return vec3(ring(21.6), ring(21.9), ring(22.2)).mul(even.mul(0.65).add(0.35)).mul(0.45)
                .add(vec3(dog(0), dog(0.35), dog(0.7)).mul(low).mul(smoothstep(0.10, 0.40, opacity)).mul(1.3));
        };
        /** Light an ice cloud sends to the viewer, per unit of opacity. Crystals throw most of it forward. */
        const iceLight = (dir, opacity, even) => {
            const high = u.iceLightColor;
            const mu = dot(dir, u.cloudLightDir);
            const phase = float(0.22 * 0.36 / (4 * Math.PI)).div(pow(float(1.64).sub(mu.mul(1.6)), 1.5)).add(0.0055);   // per steradian
            return high.mul(phase).mul(iceHalo(dir, opacity, even).add(1)).mul(clamp(u.celestialVisibility, 0, 1))
                .add(u.cloudAmbSky.mul(0.8)).add(u.cloudAmbGround.mul(1.5));
        };
        /** The ice sheet alone along a ray, premultiplied. One texture look: cheap enough for every pixel. */
        const iceLayer = Fn(([dir, org]) => {
            const away = shellFar(org, dir, u.cloudStart.add(u.cloudHeight).add(1000)).toVar(), far = max(away, 0).toVar(), uvIce = iceUV(org.add(dir.mul(far))).toVar();
            const out = vec4(0).toVar();
            // (from above the sheet an upward ray does not meet it)
            const share = smoothstep(0.55, 0.85, u.wispFilament).mul(T3.step(0, away)).toVar();
            If(share.mul(u.wispOn).greaterThan(0.001), () => {      // a setting only, so the sampler still knows its footprint
                const depth = iceDepth(cirrusNode.sample(uvIce)).mul(u.wispOn.mul(u.wispStrength).mul(u.wispOpacity)).div(max(dir.y, 0.075)).toVar();
                const thick = depth.x.add(depth.y).toVar(), opacity = exp(thick.negate()).oneMinus().mul(smoothstep(0.002, 0.05, dir.y)).toVar();
                const clear = exp(pow(far.div(u.hazeDist.mul(1.8)), 1.5).negate());
                // Two thirds of the blue lies in front of the ice, so a thin veil must not take it away.
                const light = skyGradient(dir).mul(clear.mul(-0.35).add(1)).add(iceLight(dir, opacity, depth.y.div(max(thick, 1e-4))).mul(clear).mul(0.80));
                const a = opacity.mul(share).mul(smoothstep(0.002, 0.018, dir.y));
                out.assign(vec4(light.mul(u.cloudTint).mul(a), a));
            });
            return out;
        });

        /** ... for whoever lays it behind finished clouds: those hold a ring's eclipse already */
        const iceAlone = (dir, org) => { const ice = iceLayer(dir, org).toVar(); return vec4(ice.rgb.mul(u.solarSkyVisibility), ice.a); };

        /** where a ray enters and leaves the layer that can hold low clouds */
        const layerSpan = (dir, org) => {
            let t0, t1;
            if (RING_R) {
                // The ring's deck climbs with the band: from the camera to the
                // ray's exit from the ring cylinder, clipped to the deck's slab.
                const oy = org.y, oz = org.z;
                const aQ = dir.y.mul(dir.y).add(dir.z.mul(dir.z)).add(1e-6);
                const bQ = dir.y.mul(oy).add(dir.z.mul(oz));
                const cQ = oy.mul(oy).add(oz.mul(oz)).sub(RING_R * RING_R * 0.99);
                const tFar = bQ.negate().add(sqrt(max(bQ.mul(bQ).sub(aQ.mul(cQ)), float(0)))).div(aQ);
                const dyS = dir.y.div(max(abs(dir.y), float(1e-6)));
                const dySafe = dyS.mul(max(abs(dir.y), float(1e-4)));
                const tA = uSlabLo.sub(org.y).div(dySafe);
                const tB = uSlabHi.sub(org.y).div(dySafe);
                t0 = max(min(tA, tB), float(0));
                t1 = min(min(max(tA, tB), tFar), u.fadeDist);
            } else {
                // (a camera above the lowest cloud starts where it stands, not behind itself)
                t0 = CLOUD_DBG ? float(0) : max(shellFar(org, dir, u.cloudFloor), 0);
                t1 = CLOUD_DBG ? u.fadeDist : min(shellFar(org, dir, u.cloudTop), u.fadeDist);
            }
            return [t0, t1];
        };

        // A small picture of how far the air is clear, one texel for a block of pixels.
        // Whoever draws the clouds may render it first and hand it in (`clearWay` below).
        const noClearWay = new T3.DataTexture(new Uint8Array(4), 1, 1);
        noClearWay.needsUpdate = true;
        const clearWayMap = T3.texture(noClearWay);

        // The wind carries falling rain along, so a column leans: the place under the clouds
        // that the rain at `at` comes from. `drop`: metres below their base.
        const rainBase = RING_R ? float(RING_SLAB_LO + 20) : u.cloudStart;
        const RAIN_LEAN = 0.036;
        const rainSource = (at, drop) => at.xz.sub(u.skyWind.xz.mul(max(drop, 0)).mul(RAIN_LEAN));

        // Clouds along a ray, premultiplied. `pixel` is the angle of one pixel of
        // the target (it decides how fine the detail may be); `flash` scales
        // lightning (0 for captures that outlive a flash); `captureDistance`
        // receives the clouds' distance for the Performance panorama; `screen`: the ray
        // belongs to this pixel, so the picture of the clear way holds for it.
        const cloudBody = (dir, org, { pixel = screenPixel(), flash = float(1), captureDistance = null, steps = N_MARCH, part = 'sky', withIce = float(1), screen = false } = {}) => {
            let [t0, t1] = layerSpan(dir, org);
            // a capture holds the whole tornado: it starts below the clouds
            if (part === 'all' && !RING_R) t0 = cloudVolume.funnel.uniforms.strength.greaterThan(0.001).select(min(t0, cloudVolume.funnel.span(org, dir).x), t0);
            const enter = t0.toVar(), leave = t1.toVar();
            const start = enter.toVar();
            if (screen) If(u.clearWay.greaterThan(0.5), () => { start.assign(max(enter, clearWayMap.sample(T3.screenUV).level(0).r)); });
            const mu = dot(u.cloudLightDir, dir).toVar();
            const behind = skyGradient(dir).toVar();
            const col = vec3(0).toVar(), Tr = float(1).toVar(), stormy = float(0).toVar();
            const ordinaryDistance = captureDistance ? float(0).toVar() : null;
            const marchVisible = CLOUD_DBG ? float(1).greaterThan(0) : dir.y.greaterThan(0.002).and(enter.lessThan(u.fadeDist));
            // finalMul is 0 for skies without low clouds: nothing below runs then.
            If(marchVisible.and(u.finalMul.greaterThan(0.0001)), () => {
                const low = cloudVolume.march({ dir, org, t0: enter, t1: leave, start, pixel, steps, mu, flash, part });
                const cover = float(1).sub(low.transmittance).toVar();
                const distance = low.distance.div(cover.max(1e-4)).toVar();
                // air takes contrast from the first metre on, and blue light first
                const clear = exp(vec3(0.62, 0.86, 1.40).mul(distance.div(u.hazeDist)).negate())
                    .mul(float(1).sub(smoothstep(u.fadeDist.mul(0.72), u.fadeDist, distance))).toVar();
                // the air in front of a storm lies in its shade: slate, not blue
                // (but not in the far distance, where a storm ends in the common haze)
                const shade = low.gloom.div(cover.max(1e-4)).mul(smoothstep(u.fadeDist.mul(0.35), u.fadeDist.mul(0.92), distance).oneMinus()).toVar(), colourless = (c) => vec3(dot(c, vec3(0.2126, 0.7152, 0.0722)));
                const quiet = skyGradient(dir, 0).toVar();      // (no sun shines into the air below a storm)
                // (and under a closed deck it gets its light from the cloud: grey, and less of it)
                const between = mix(mix(behind, colourless(behind).mul(u.underK), u.rollK.mul(u.cloudWeatherGrey.mul(1.4).min(1))), mix(quiet, colourless(quiet), 0.45).mul(0.34), shade);
                stormy.assign(low.gloom);
                col.assign(low.radiance.mul(u.cloudTint).mul(clear).add(between.mul(cover).mul(clear.oneMinus())));
                Tr.assign(low.transmittance);
                if (captureDistance) ordinaryDistance.assign(low.distance);
            });
            // Above a broad grey deck lies more cloud: its gaps show an even, pale veil and not the
            // dark blue of a clear sky. (Near the horizon they stay open, as a bright band.)
            const upper = u.rollK.mul(u.cloudWeatherGrey.mul(1.6).min(1)).mul(smoothstep(0.05, 0.20, dir.y)).mul(0.9).toVar();
            If(upper.mul(Tr).greaterThan(0.004), () => {
                const share = upper.mul(Tr).toVar();
                const light = u.cloudLightColor.mul(cloudVolume.scattered(float(2), mu)).mul(u.cloudSunK).mul(clamp(u.celestialVisibility, 0, 1)).add(u.cloudAmbSky.mul(1.2));
                col.addAssign(light.mul(u.cloudRadiance).mul(u.cloudRadianceScale).mul(mix(float(1), u.coverOpen, u.cloudWeatherGrey)).mul(share));
                Tr.subAssign(share);
                if (captureDistance) ordinaryDistance.addAssign(shellFar(org, dir, u.cloudStart.add(u.cloudHeight).add(1500)).mul(share));
            });
            const ice = iceLayer(dir, org).mul(withIce).toVar();
            // (ice has a distance too, or a panorama takes it for near and lets it drift too fast)
            if (captureDistance) ordinaryDistance.addAssign(max(shellFar(org, dir, u.cloudStart.add(u.cloudHeight).add(1000)), 0).min(u.fadeDist).mul(ice.a).mul(Tr));
            col.addAssign(ice.rgb.mul(Tr));
            Tr.mulAssign(ice.a.oneMinus());
            // clouds end softly at the horizon; a coming storm stands dark right down to it
            const horizon = CLOUD_DBG ? float(1) : mix(smoothstep(0.002, 0.018, dir.y), smoothstep(0.0, 0.004, dir.y), u.front.w);
            const cloudA = Tr.oneMinus().mul(horizon);
            const cloudRgb = col.mul(horizon);
            // Kilometres in R16F: enough range/precision for the full sky, with
            // only one extra 16-bit channel per captured direction.
            if (captureDistance) captureDistance.assign(ordinaryDistance.div(Tr.oneMinus().max(.0001)).mul(.001));

            // BELOW THE CLOUDS: haze shafts and the WORLD's rain. Rain hangs under
            // dense weather cells (the same map as the clouds), so it is seen from
            // any distance under the cells that make it and drifts with them.
            const shaft = float(0).toVar(), trH = float(1).toVar(), lit = float(0).toVar(), wet = float(0).toVar(), wetFar = float(0).toVar();
            const coming = u.front.w;             // rain below a storm line
            // (the ring keeps its rain columns off: they hide the deck's curve)
            If((RING_R ? u.shaftK.greaterThan(0.0005) : u.shaftK.greaterThan(0.0005).or(u.precipK.greaterThan(0.0005))).and(dir.y.greaterThan(0.0)), () => {
                // (not where the layer begins: a storm line or a funnel moves that in one frame)
                const tEnd = min(RING_R || CLOUD_DBG ? enter : max(shellFar(org, dir, u.rainTop), 0), float(26000)).toVar(), sy = max(u.cloudLightDir.y, 0.08);
                // A ray that soon meets the clouds needs few steps. (Their number need not be whole: the
                // last one is cut short, so no line shows where it changes.)
                const RAIN_STEPS = 32, many = mix(float(9), float(RAIN_STEPS), smoothstep(1500, 15000, tEnd)).toVar(), tBefore = float(0).toVar();
                Loop({ start: 0, end: RAIN_STEPS, type: 'int' }, ({ i }) => {
                    // (no way below the clouds, as under a cyclone: nothing to count)
                    If(trH.lessThan(0.01).or(tEnd.lessThan(1)).or(float(i).greaterThanEqual(many)), () => { Break(); });
                    // short steps near the viewer, long ones far out
                    const tNext = tEnd.mul(pow(min(float(i).add(1).div(many), 1), 1.7)).toVar();
                    const stepH = tNext.sub(tBefore).toVar(), tMid = tNext.add(tBefore).mul(0.5);
                    const hp = org.add(dir.mul(tMid)).toVar();
                    const altPhys = (RING_R ? hp.y : atmoHeight(hp)).toVar();
                    const base = rainBase;
                    // how much cloud stands between this point and the sun
                    const mid = max(base.add((RING_R ? float(RING_THICK) : u.cloudHeight).mul(0.3)).sub(altPhys), 0).div(sy);
                    // (under a closed deck: next to nothing, and no need to look)
                    const vis = float(0.04).toVar();
                    // Shafts of light need the clouds themselves; without shafts their
                    // broad outline does, and the shader stays much smaller.
                    if (SHAFTS) If(u.shaftK.greaterThan(0.0005), () => {
                        vis.assign(exp(cloudVolume.roughDepth(hp.add(u.cloudLightDir.mul(mid)), float(1).div(sy)).negate()));
                    }).ElseIf(u.cellK.greaterThan(0.02), () => { vis.assign(cloudVolume.lightBelow(hp, mid)); });
                    else If(u.cellK.greaterThan(0.02), () => { vis.assign(cloudVolume.lightBelow(hp, mid)); });
                    const precip = float(0).toVar();
                    if (!RING_R) If(u.precipK.greaterThan(0.0005), () => {
                        // All its shapes are broader than a step, or the steps would show.
                        const under = rainSource(hp, base.sub(altPhys)).toVar();
                        const everywhere = float(0).toVar();
                        If(u.cellK.lessThan(1), () => {         // (separate cumulus have showers only)
                            const cz = under.y.sub(u.cloudDisplacement.z), cx = under.x.sub(u.cloudDisplacement.x);
                            const patches = cloudVolume.drift(cx.div(6400), float(0.4), cz.div(6400)).mul(2.2).toVar(), wide = stepH.div(4000).min(0.40);
                            // It falls in shafts with light between them. Under the thin parts of a
                            // deck they dry up on the way: they hang from the cloud and end in the air.
                            const shafts = smoothstep(float(-0.25).sub(wide), float(0.38).add(wide), patches);
                            const map = weatherNode.sample(vec2(cz, cx).mul(float(-0.00005).mul(u.wScale)).add(u.mapShift)).level(0).toVar();
                            const fallen = clamp(base.sub(altPhys).div(base), 0, 1), dry = exp(fallen.mul(fallen).mul(-9)), lasts = mix(float(1), mix(dry, float(1), smoothstep(0.35, 0.85, map.a).mul(u.virgaK.oneMinus())), u.rollK);
                            // the broad regions of the map: its small cells would show the steps
                            const cover = clamp(map.b.sub(u.largeT).mul(u.largeA), 0, 2);
                            everywhere.assign(mix(smoothstep(u.precipLo, u.precipHi, cover), float(0.85), clamp(u.stormCanopy, 0, 1)).mul(mix(patches.add(0.75).max(0.15), shafts.mul(shafts).mul(4.0).add(0.12), u.rollK)).mul(lasts).mul(2.2e-4));
                        });
                        precip.assign(u.precipK.mul(mix(everywhere, cloudVolume.rainUnder(under, stepH).mul(1.5e-3), u.cellK)));
                        const alone = cloudVolume.funnel.uniforms.storm.w;      // a tornado's storm has its own rain
                        If(alone.greaterThan(0.001), () => { precip.assign(mix(precip, cloudVolume.rainCore(under), alone)); });
                        precip.mulAssign(smoothstep(base.mul(0.8), base.mul(1.05), altPhys).oneMinus());
                    });
                    const rho = u.shaftDen.mul(u.shaftK).mul(exp(altPhys.div(-900))).add(precip);
                    const gain = trH.mul(float(1).sub(exp(rho.mul(stepH).negate()))).toVar();
                    shaft.addAssign(gain.mul(vis.mul(0.75).add(0.25)));
                    const drops = gain.mul(precip.div(rho.max(1e-7))).toVar();
                    lit.addAssign(drops.mul(vis));
                    wet.addAssign(drops);
                    wetFar.addAssign(drops.mul(tMid));
                    trH.subAssign(gain);
                    tBefore.assign(tNext);
                });
            });
            // Far rain falls in fine leaning strands. They only shade the finished
            // veil, so no step can cut them into slices. They show from the side and from some kilometres: rain
            // close by is an even veil, and overhead, where all their lines would run together in one point, it always is.
            const far = wetFar.div(max(wet, 1e-4)).toVar(), aside = smoothstep(900, 3200, far.mul(length(dir.xz))).toVar();
            If(wet.greaterThan(0.01).and(aside.greaterThan(0.001)), () => {
                const high = dir.y.mul(far);
                const side = vec2(dir.z.negate(), dir.x).div(max(length(dir.xz), 0.05));
                // They stand side by side around the viewer, 512 fine and 256 broad ones, so the
                // circle closes, and lean with the wind. (Metres of drift divided by a distance
                // that differs from pixel to pixel would hatch the veil after an hour.)
                const lean = atan2f(dir.z, dir.x).add(dot(u.skyWind.xz, side).mul(dir.y).mul(RAIN_LEAN)).div(Math.PI * 2);
                // They come in bunches with gaps between them, some narrow and some broad:
                // even bars would look like a curtain. (Read along a circle, so this closes too.)
                const around = dir.xz.div(max(length(dir.xz), 0.05)).toVar();
                const bunch = noise2(around.mul(8).add(vec2(high.div(2300).add(40), u.time.mul(0.012)))).sub(0.5).add(noise2(around.mul(21).add(vec2(9.4, high.div(1400)))).sub(0.5).mul(0.6)).toVar();
                const turn = lean.add(bunch.mul(0.007)).add(noise2(vec2(lean.mul(256).add(3.1), high.div(330).add(u.time.mul(0.05)))).sub(0.5).mul(0.0035));      // (no strand is straight)
                const strands = noise2(vec2(turn.mul(512).add(u.time.mul(0.04)), high.div(900))).sub(0.5).add(noise2(vec2(turn.mul(256).add(u.time.mul(0.015)).add(7.7), high.div(1500))).sub(0.5)).mul(smoothstep(-0.22, 0.34, bunch).mul(1.5));
                const more = strands.mul(u.rollK.mul(0.25).add(0.09)).mul(aside).mul(wet).mul(wet.oneMinus()).mul(4).toVar();
                trH.assign(clamp(trH.sub(more.mul(0.5)), 0, 1));
                shaft.mulAssign(more.mul(0.5).add(1));
            });
            const sunK = clamp(u.celestialVisibility, 0, 1);
            const skylight = mix(float(1), float(0.30), clamp(u.stormCanopy, 0, 1));
            // Haze glows like a thin cloud; rain is clear water and mostly dims what is
            // behind it. It takes the light of the open sky at its sides.
            const drops = wet.div(shaft.max(1e-4)).clamp(0, 1);
            const hazeLight = u.cloudLightColor.mul(cloudVolume.scattered(float(0), mu).mul(0.5)).mul(sunK).add(u.cloudAmbSky.mul(1.3).mul(skylight));
            const rainLight = u.cloudLightColor.mul(cloudVolume.dropPhase(mu)).mul(lit.div(wet.max(1e-4))).mul(sunK)
                .add(u.horizon.mul(0.13)).add(u.cloudAmbSky.mul(0.32)).add(u.cloudAmbGround.mul(0.15)).mul(mix(float(1), skylight, 0.6)).mul(float(1).sub(coming.mul(0.35)));
            // Under a broad deck a curtain is as bright as the cloud and the ground beside it, and as grey.
            // Little light gets into the heart of a dense shaft: it stands darker before the deck. Far off the air takes that away again.
            const heart = smoothstep(0.25, 0.90, wet).mul(exp(wetFar.div(wet.max(1e-4)).div(-14000))).mul(u.rollK).mul(0.36);
            const veil = mix(rainLight, vec3(dot(rainLight, vec3(0.2126, 0.7152, 0.0722))), u.cloudWeatherGrey.mul(u.rollK).mul(0.7)).mul(mix(float(1), mix(float(1), u.cloudDim.reciprocal(), 0.40), u.rollK)).mul(heart.oneMinus());
            const shaftCol = mix(hazeLight.mul(shaft), veil.mul(trH.oneMinus()), drops).mul(u.cloudDim).mul(horizon).toVar();
            // Sunlit rain opposite the sun shows a bow while the sun is lower than 42 degrees.
            If(lit.greaterThan(0.0005).and(u.sunDir.y.greaterThan(0.01)).and(u.sunDir.y.lessThan(0.75)), () => {
                shaftCol.addAssign(u.cloudLightColor.mul(rainbow(dir)).mul(lit).mul(sunK).mul(0.034).mul(horizon));
            });
            // The rain of a coming storm stands in its shade: a slate curtain, as dark as the base it falls from.
            const trail = float(0).toVar(), trailLight = vec3(0).toVar();
            If(coming.greaterThan(0.001).and(dir.y.greaterThan(0)), () => {
                // (the land asks the same formula, see ground_mist.js: so no hill stands out of the curtain it is in)
                const it = mist.rainBefore(org, dir, rainEnd(org, dir).toVar()), gain = trH.mul(it.cover).mul(horizon).toVar();
                // lightning inside the storm shows its shafts as well
                const spark = clamp(u.lightningStrike.w, 0, 1.15).mul(exp(length(it.place.xz.sub(u.lightningStrike.xz)).div(-1900 * UNIT))).mul(it.dense.mul(0.8).add(0.4));
                shaftCol.addAssign(it.color.add(u.lightningFlashColor.mul(spark.mul(flash).mul(0.40))).mul(gain));
                trH.subAssign(gain);
                // Behind its towers a storm trails a high grey deck: the light one sees under its base is no clear sky.
                trail.assign(smoothstep(2500, 11000, it.way).mul(0.7).mul(coming)); trailLight.assign(mix(u.horizon, vec3(dot(u.horizon, vec3(0.2126, 0.7152, 0.0722))), 0.4).mul(0.34));
            });
            const beyond = float(1).sub(cloudA).mul(trH).toVar(), coverT = float(1).sub(beyond.mul(trail.oneMinus()));
            // A premultiplied distance moment: filtering a straight depth against
            // empty texels pulls cloud edges toward zero and draws outlines.
            if (captureDistance) captureDistance.mulAssign(coverT);
            const dg2 = OUTPUT_DITHER > 0
                ? hashScreen(screenCoordinate.xy.add(vec2(17.3, 41.7))).sub(0.5).mul(OUTPUT_DITHER).mul(coverT)
                : float(0);
            return vec4(cloudRgb.mul(trH).add(shaftCol).add(trailLight.mul(beyond.mul(trail))).mul(u.solarSkyVisibility).add(vec3(dg2, dg2, dg2)), coverT);
        };
        // Mist lies between the viewer and everything above. It is laid over the
        // finished clouds, so a captured panorama never holds an old fog.
        // (one mist for the page, unless the host gives this sky its own: opts.mist)
        const mist = opts.mist ?? sharedGroundMist(T3);
        const underMist = (rgba, dir, org) => {
            const veil = mist.overSky(org, dir).toVar();
            return veil.add(vec4(rgba).mul(veil.a.oneMinus()));
        };
        const cloudOut = Fn(() => {
            const seen = vec4(0).toVar();
            // (less than nothing: land or a house covers this block of pixels and all around it, and nobody sees what is drawn here)
            If(u.clearWay.lessThan(0.5).or(clearWayMap.sample(T3.screenUV).level(0).r.greaterThanEqual(0)), () => {
                const dir = screenRayDir().toVar();
                seen.assign(underMist(cloudBody(dir, cameraPosition, { withIce: u.iceInDome, screen: true }), dir, cameraPosition));
            });
            return seen;
        });
        // analytic ringworld band along a ray — SHARED by the env bake and the
        // live reflection hook. The band mesh is depthless by design (local
        // clouds must render in front of it), so SSR can never return it: any
        // reflection path that wants the arc has to trace it analytically.
        // Ray from ~ground vs the ring cylinder (axis X through (0, centerY,
        // 0), radius R), inside → far root; terrain sampled with the authored
        // tiling; landmask-black = water (dark, glossy-ish).
        const ringEnvTrace = (dir, rw) => {
            const oy = float(2 - rw.centerY);
            const a = dir.y.mul(dir.y).add(dir.z.mul(dir.z)).max(1e-6);
            const b = oy.mul(dir.y).mul(2);
            const cq = oy.mul(oy).sub(rw.radius * rw.radius);
            const disc = b.mul(b).sub(a.mul(cq).mul(4)).max(0);
            const tHit = b.negate().add(sqrt(disc)).div(a.mul(2));
            const hx = dir.x.mul(tHit);
            const hy = oy.add(dir.y.mul(tHit)), hz = dir.z.mul(tHit);
            const inBand = float(1).sub(smoothstep(
                rw.halfWidth - 30, rw.halfWidth + 30, hx.abs(),
            ));
            const theta = atan2f(hz, hy.negate());          // 0 at the viewer's foot
            const uT = theta.div(Math.PI * 2).mul(rw.repeat ?? 8);
            const vT = hx.div(rw.halfWidth * 2).add(0.5);
            const land = T3.texture(rw.map, vec2(uT, vT)).rgb;   // T3-qualified: bare texture() is NOT in this scope — the bake's original inline trace used it and silently died for every ringworld bake (the long-standing 'MeshBasicNodeMaterial invalid pipeline' audit noise)
            const mraw = rw.mask ? T3.texture(rw.mask, vec2(uT, float(1).sub(vT))).r : float(1);
            const wk = float(1).sub(smoothstep(0.45, 0.55, mraw)); // mask BLACK = water
            const ringAlbedo = mix(land, vec3(0.03, 0.055, 0.07), wk);
            // its normal looks inward; skylight comes and goes with the day at that place, and its night side is dark
            const nrm = normalize(vec3(0, hy.negate(), hz.negate())), sunward = dot(nrm, u.sunDir).toVar();
            const lit = clamp(sunward, 0, 1).mul(0.75).add(smoothstep(-0.12, 0.27, sunward).mul(0.28)).add(0.02);
            const col = ringAlbedo.mul(lit).mul(u.cloudDim);
            // haze out where the band dives to the horizon (huge t)
            const hazeK = float(1).sub(smoothstep(
                1.2, 3.2, tHit.div(rw.radius),
            ));
            return { col, k: inBand.mul(hazeK) };
        };
        // keep sky surfaces OUT of the auto-enhance G-buffer (GTAO/SSR must not
        // treat dome normals as scene geometry)
        const noGBuffer = (m) => {
            if (T3.mrt && T3.vec4 && !globalThis.EANPA_NO_MRT) m.mrtNode = T3.mrt({ normal: T3.vec4(0), metalrough: T3.vec4(0) });   // EANPA: forward path — mrt stamps compile to empty structs in Chrome
            return m;
        };
        // cloudBody already returns premultiplied RGB. NodeMaterial's
        // premultipliedAlpha flag would multiply RGB by alpha a second time,
        // so select premultiplied blending explicitly without enabling that
        // shader transform.
        const cloudMat = noGBuffer(new T3.MeshBasicNodeMaterial({
            transparent: true, depthWrite: false, side: T3.BackSide, fog: false,
            premultipliedAlpha: false,
            blending: T3.CustomBlending,
            blendEquation: T3.AddEquation,
            blendSrc: T3.OneFactor,
            blendDst: T3.OneMinusSrcAlphaFactor,
            blendEquationAlpha: T3.AddEquation,
            blendSrcAlpha: T3.OneFactor,
            blendDstAlpha: T3.OneMinusSrcAlphaFactor,
        }));
        {
            const o = cloudOut();
            cloudMat.colorNode = o.rgb;
            cloudMat.opacityNode = o.a;
        }
        const cloudDome = new T3.Mesh(new T3.SphereGeometry(DOME_R * 0.96, 48, 24), cloudMat);
        cloudDome.renderOrder = -98; cloudDome.frustumCulled = false; cloudDome.userData.noSupportCheck = true;
        scene.add(cloudDome);

        // ---------------- BACKGROUND + CELESTIAL dome ----------------
        const starsNode = textures.stars ? T3.texture(textures.stars) : null;
        const moonNode = textures.moon ? T3.texture(textures.moon) : null;
        const hdriNode = textures.hdri ? T3.texture(textures.hdri) : null;
        // (as three itself reads such pictures, loaded by its own loaders: their upper edge is overhead)
        const equirectUV = (d) => vec2(
            atan2f(d.z, d.x).div(Math.PI * 2).add(0.5),
            asin(clamp(d.y, -1, 1)).div(Math.PI).add(0.5),
        );
        // What the air leaves of a star's light, against one overhead: low down less, and least of the blue.
        // (how many times as much air as overhead, after Kasten and Young)
        const throughAir = (dir) => {
            const up = max(dir.y, 0), airs = float(1).div(up.add(pow(up.mul(57.3).add(6.08), -1.6364).mul(0.50572)));
            return exp(u.starAir.mul(airs.sub(1).max(0)).negate());
        };
        // Moonlight falls from a disc: the smaller it is in the sky, the brighter it has to be. So a moon like
        // the Earth's outshines every cloud, and a world that fills a third of the sky does not.
        const moonDeg = opts.moonAngularDeg ?? 1.6, moonShine = Math.min(9, Math.max(1, 3.2 * (1.6 / moonDeg) ** 2)), dusty = moonDeg < 5;
        // A world of its own, close by: `x`, `y` across its disc (1 = its rim), `z` toward the viewer. Its light, with a thin
        // layer of air around it, to be added to the sky. The picture serves as its relief too: what is pale stands high,
        // cracks are dark. So its ranges and craters have light and shade near the line between day and night.
        const worldLight = (x, y, z, uv, disc) => {
            const s = vec3(dot(u.sunDir, u.moonRight), dot(u.sunDir, u.moonUp), dot(u.sunDir, u.moonDir).negate()).toVar(), facing = dot(vec3(x, y, z), s).toVar();
            // one step on the ground toward the sun, in the picture, and the size of a pixel there
            const way = normalize(s.sub(vec3(x, y, z).mul(facing)).add(vec3(1e-4, 0, 0))).toVar(), wide = max(y.mul(y).oneMinus(), 0.03).toVar();
            const ahead = vec2(x.mul(way.z).sub(z.mul(way.x)).div(wide.mul(2 * Math.PI)), way.y.div(sqrt(wide).mul(Math.PI))).mul(0.0045);
            const fine = max(T3.log2(screenPixel().div(u.moonCos.mul(u.moonCos).oneMinus().sqrt()).mul((textures.moon.image?.width ?? 2048) / (2 * Math.PI))), 0);
            const ground = moonNode.sample(uv).level(fine).rgb.toVar(), next = moonNode.sample(uv.add(ahead)).level(fine).rgb;
            const leans = facing.add(dot(ground.sub(next), vec3(0.39, 0.52, 0.39)).mul(sqrt(max(facing.mul(facing).oneMinus(), 0))).mul(smoothstep(-0.16, 0.10, facing))).toVar();
            const day = smoothstep(-0.05, 0.30, leans).mul(clamp(leans.mul(0.75).add(0.25), 0, 1)), colour = mix(vec3(1.0, 0.46, 0.20), vec3(1.0, 0.97, 0.93), smoothstep(0.0, 0.42, facing));
            // Its air: a veil that thickens toward the rim, and a line that glows just outside of it.
            const rim = z.oneMinus(), noon = smoothstep(-0.22, 0.45, facing), air = mix(vec3(1.0, 0.42, 0.20), vec3(0.34, 0.60, 1.0), smoothstep(-0.05, 0.30, facing)).mul(noon).toVar();
            const line = exp(max(length(vec2(x, y)).sub(1), 0).mul(-95)).mul(0.45);
            return pow(ground, vec3(1.32)).mul(colour).mul(day.mul(rim.mul(-0.30).add(1)).mul(3.0)).add(ground.mul(vec3(0.010, 0.013, 0.022)))
                .add(air.mul(rim.mul(rim).mul(rim).mul(0.50).add(rim.mul(0.04)))).mul(disc).add(air.mul(line).mul(disc.oneMinus()));
        };
        const bgBody = (dirIn) => {
            const dir = dirIn;
            // gradient
            const mu = dot(dir, u.sunDir);
            let col = skyGradient(dir).toVar();
            // optional HDRI base
            if (hdriNode) {
                const hdri = hdriNode.sample(equirectUV(dir)).level(0).rgb;   // EANPA: explicit LOD
                col.assign(mix(col, hdri.mul(u.hdriDim), u.hdriMix));
            }
            // moon disc mask FIRST — the planet/moon is an opaque body: stars
            // must not shine through it (they're additive layers otherwise)
            let moonDisc = null, lx, ly;
            const air = starsNode || moonNode ? throughAir(dir).toVar() : null;
            if (moonNode) {
                const sine = sqrt(float(1).sub(u.moonCos.mul(u.moonCos))).toVar();
                lx = dot(dir, u.moonRight).div(sine).toVar(); ly = dot(dir, u.moonUp).div(sine).toVar();
                // its rim is as sharp as the picture is
                const rim = max(screenPixel().div(sine), 0.004);
                moonDisc = smoothstep(rim.oneMinus(), rim.add(1), length(vec2(lx, ly))).oneMinus().mul(step(0, dot(dir, u.moonDir))).toVar();
            }
            // stars (they turn with the hour about the pole of the sky, fade with the sun, and the moon stands before them)
            if (starsNode) {
                const dR = vec3(dot(dir, u.starX), dot(dir, u.starY), dot(dir, u.starZ));
                const st = starsNode.sample(equirectUV(dR)).level(0).rgb;   // EANPA: explicit LOD
                let starTerm = st.mul(st).mul(air).mul(u.starFade).mul(1.6);   // st² boosts contrast
                if (moonDisc) starTerm = starTerm.mul(float(1).sub(moonDisc));
                col.addAssign(starTerm);
                col.addAssign(vec3(u.skyGlow));                        // pollution veil over the stars
            }
            // moon: orthographic disc → sphere normal → real texture + real phase
            if (moonNode) {
                const r2 = clamp(lx.mul(lx).add(ly.mul(ly)), 0, 1);
                const nz = sqrt(float(1).sub(r2));
                const lon = atan2f(nz, lx), lat = asin(clamp(ly, -1, 1));
                const muv = vec2(lon.div(Math.PI * 2).add(0.25), lat.div(Math.PI).add(0.5));
                if (dusty) {
                    const albedo = moonNode.sample(muv).level(0).rgb;   // EANPA: explicit LOD
                    const nWorld = u.moonRight.mul(lx).add(u.moonUp.mul(ly)).add(u.moonDir.mul(nz.negate()));
                    // Dust throws light back toward where it came from: a full moon is flat, as bright at its rim as in its middle.
                    // (A world of its own is a ball.)
                    const facing = dot(nWorld, u.sunDir).toVar(), shine = mix(float(1), moonShine, u.moonLightK);
                    const lit = max(dusty ? max(facing, 0).mul(1.6).div(max(facing, 0).add(nz).max(1e-3)).min(1) : facing, float(0.03).div(shine));
                    // day floor 0.5 (was 0.15): the moon/planet is a DAYTIME object
                    // too — a giant companion world must read against the blue sky
                    col.addAssign(albedo.mul(lit).mul(moonDisc).mul(air).mul(shine).mul(2.2).mul(u.moonLightK.mul(0.5).add(0.5)));
                } else If(length(vec2(lx, ly)).lessThan(1.12).and(dot(dir, u.moonDir).greaterThan(0)), () => {
                    col.addAssign(worldLight(lx, ly, nz, muv, moonDisc).mul(air).mul(u.moonLightK.mul(0.5).add(0.5)));
                });
            }
            // CUSTOM CELESTIAL hook: a scene-authored body (procedural star,
            // gas giant, megastructure…) composited after the moon/stars and
            // before the default sun disc. Receives (dir, col) and returns
            // the new column — opaque bodies replace, glows add. Evaluated
            // here so the body appears in the sky, in the reflection hook,
            // AND in the env bake with one function.
            // celestial hook rides the same weather-visibility gate as the
            // default sun disc — a giant filling a third of the sky otherwise
            // burns white through any dense cover (rain whiteout, lookdev)
            if (opts.celestial) col.assign(mix(col, opts.celestial(dir, col), clamp(u.celestialVisibility, 0, 1)));
            // HDR sun disc + corona
            const disc = smoothstep(0.99995, 0.999985, mu);
            col.addAssign(u.sunColor.mul(disc).mul(u.sunDiscI).mul(u.celestialVisibility).mul(u.solarVisibility));
            // Glare falls by a power of the angle, not like a ball: 13 beside the disc, 4 at two degrees, 0.3 at ten.
            const glare = float(16).div(pow(max(mu.oneMinus(), 0).mul(6566).add(1), 0.85));
            col.addAssign(u.sunColor.mul(glare).mul(u.sunGlowI).mul(u.celestialVisibility));
            // Optional stable lookdev dither. Production output is HDR here;
            // animated pre-tone-map dither produced visible crawling lines.
            const dg = OUTPUT_DITHER > 0
                ? hashScreen(screenCoordinate.xy.add(vec2(53.1, 9.7))).sub(0.5).mul(OUTPUT_DITHER)
                : float(0);
            col.addAssign(vec3(dg, dg, dg));
            return vec4(col.mul(u.solarSkyVisibility), 1);
        };
        const bgOut = Fn(() => bgBody(screenRayDir()));
        const bgMat = noGBuffer(new T3.MeshBasicNodeMaterial({ side: T3.BackSide, depthWrite: false, fog: false }));
        // CLOUDDBG: dim the background dome so cloud VOLUMES read against
        // dark — the below-horizon haze otherwise whites out exterior views
        bgMat.colorNode = CLOUD_DBG ? bgOut().rgb.mul(0.12) : bgOut().rgb;
        const bgDome = new T3.Mesh(new T3.SphereGeometry(DOME_R, 48, 24), bgMat);
        bgDome.renderOrder = -100; bgDome.frustumCulled = false; bgDome.userData.noSupportCheck = true;
        scene.add(bgDome);

        // ---------------- JS state + API ----------------
        // azSpanK: fraction of π the sun sweeps in azimuth over the day (0.9 ≈
        // 162°, realistic). A fixed camera can't hold that — compress to ~0.35
        // (63°) with elMax ~32 to keep the disc in one frame all day (timelapse).
        // opts.paletteTint = { zen:[r,g,b], hor:[...], sun:[...] } — per-band
        // multipliers over the TOD palette (alien-star color families: a red
        // giant's world reddens every hour of its day). Applied where the
        // palette is COMPUTED so lights, cloud radiance, and weather greying
        // all inherit it — and idempotent, unlike mutating the uniforms
        // per-frame (a compounding lerp on these collapsed a sky to black).
        // Angular RADIUS of the light source in degrees (Sol from Earth is
        // ~0.27). Non-zero stretches sunset/twilight over the source's real
        // angular extent — see todDisc. Default 0 keeps point-source timing.
        const SRC_R_DEG = Math.max(0, opts.sourceAngularRadiusDeg ?? 0);
        // ---- COLOUR OVERRIDES (multipliers over the chosen sky package) ----
        // The three world packages (earth / ringworld / shieldworld) are whole
        // look-dev units. These retint an active package; they do not compose
        // one. Each defaults to [1,1,1] and is applied AFTER the palette has
        // driven the value, because the palette rewrites both of these every
        // frame from sun elevation.
        const asRGB3 = (v, dflt) => (Array.isArray(v) && v.length === 3)
            ? [+v[0], +v[1], +v[2]] : dflt.slice();
        const SKY_COLOR = {
            cloud:  asRGB3(opts.cloudColor,  [1, 1, 1]),
            sun:    asRGB3(opts.sunColor,    [1, 1, 1]),
            sky:    asRGB3(opts.skyColor,    [1, 1, 1]),
            fog:    asRGB3(opts.fogColor,    [1, 1, 1]),
            shield: asRGB3(opts.shieldColor, [1, 1, 1]),
        };
        const PT = opts.paletteTint;
        const isOne = (c) => c[0] === 1 && c[1] === 1 && c[2] === 1;
        // SKY COLOUR is applied HERE, at the single choke point every palette
        // value passes through, and deliberately not at the individual consumers.
        // The zenith and horizon must stay consistent with each other and with
        // everything that reads them — the fog colour, the band's haze, the rain
        // curtain, the cloud ambient — all of which sample the weathered horizon.
        // Tinting them at their use sites is how you get a retinted sky with
        // untinted fog on the horizon line.
        const tintPal = (p) => {
            let q = p;
            if (PT) {
                q = {
                    ...q,
                    zen: PT.zen ? q.zen.map((v, i) => v * PT.zen[i]) : q.zen,
                    hor: PT.hor ? q.hor.map((v, i) => v * PT.hor[i]) : q.hor,
                    sun: PT.sun ? q.sun.map((v, i) => v * PT.sun[i]) : q.sun,
                };
            }
            if (!isOne(SKY_COLOR.sky)) {
                const S = SKY_COLOR.sky;
                q = {
                    ...q,
                    zen: q.zen.map((v, i) => v * S[i]),
                    hor: q.hor.map((v, i) => v * S[i]),
                };
            }
            return q;
        };
        // The maps of the clouds, read on the processor as the shader reads them.
        const ramp = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
        const mapAt = (data, size, channel, s, t) => {
            const wrap = (v) => ((v % size) + size) % size;
            const x = s * size - 0.5, y = t * size - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
            const at = (i, j) => data[(wrap(j) * size + wrap(i)) * 4 + channel];
            return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
        };
        const weatherUV = (x, z) => {
            const drift = u.cloudDisplacement.value, stretch = u.stretch.value, scale = -0.00005 * u.wScale.value, ahead = u.mapShift.value;
            return [(z * stretch.z - drift.z) * scale + ahead.x, (x * stretch.x - drift.x) * scale + ahead.y];
        };
        /** How much taller than drawn the single cumulus stand: with their layer, but never much more than they are wide. A deck may be any depth. */
        const heapTall = () => (RING_R ? RING_THICK / 620 : Math.min(u.cloudHeight.value / 620, 1.35 / Math.max(0.05, u.cellScale.value)));
        /** the cumulus over a place: how tall it stands there (m), how close to the core of a large one, and its age */
        const cumulusAt = (x, z) => {
            const { cells, cumulus } = cloudVolume.shapes, map = cells.image, uv = weatherUV(x, z), at = uv.map((v, i) => v * u.cellScale.value / UNIT + u.cellShift.value.getComponent(i));
            const { lift, gain } = cloudVolume.region, region = Math.max(0, Math.min(1, (mapAt(wpix, WSZ, 2, ...uv) - u.largeT.value + lift) * u.largeA.value * gain)), less = 1 - ramp(0, 0.8, region);
            const read = (channel) => mapAt(map.data, map.width, channel, ...at) / 255;
            return { tall: Math.max(0, read(0) * cumulus.ceiling - less * 280) * heapTall(), core: read(3) - less, age: read(2) };
        };

        const state = { hours: 12, azBase: opts.azimuth ?? 1.9, elMax: opts.maxElevationDeg ?? 62, azSpanK: opts.azSpanK ?? 0.9, preset: 'cumulus', palette: tintPal(todAt(40)), air: airAt(40), high: 1, el: 40, foot: [[1, 1, 1], [1, 1, 1], [1, 1, 1]] };
        // Cloud-type changes use the same persistent material graph as weather.
        // Capture every authored preset uniform so coverage, vertical profile,
        // lighting, and the 2D/high-cloud morphology all move continuously.
        const CLOUD_SCALAR_KEYS = [
            'largeT', 'largeA', 'weatherT', 'finalMul', 'wScale', 'dScale',
            'cloudStart', 'cloudHeight', 'lightK', 'wispOn', 'wispStrength', 'wispOpacity', 'wispFilament',
            'stormCanopy', 'cellK', 'cellScale', 'lumpK', 'fineK', 'edge', 'foldK', 'scudK', 'rollK', 'relief',
        ];
        const CLOUD_VECTOR_KEYS = ['stretch'];
        const cloudTransitionInfo = {
            active: false,
            from: 'cumulus',
            target: 'cumulus',
            durationSeconds: 0,
            elapsedSeconds: 0,
            rawProgress: 1,
            easedProgress: 1,
        };
        const captureCloudState = () => ({
            scalars: CLOUD_SCALAR_KEYS.map((key) => Number(u[key].value)),
            vectors: CLOUD_VECTOR_KEYS.map((key) => u[key].value.clone()),
        });
        const applyCloudState = (from, to, k) => {
            CLOUD_SCALAR_KEYS.forEach((key, i) => {
                u[key].value = from.scalars[i] + (to.scalars[i] - from.scalars[i]) * k;
            });
            CLOUD_VECTOR_KEYS.forEach((key, i) => {
                u[key].value.lerpVectors(from.vectors[i], to.vectors[i], k);
            });
        };
        // Material wrappers live on persistent local-scene materials while a
        // sky instance is replaceable. Track exact roots so repeated calls do
        // not stack TSL graphs and disposal can sever references to this sky's
        // uniforms/textures. Weather may restore an earlier root first, hence
        // the identity check during cleanup.
        /** Colour of the moonlight: from low down it has lost its blue on the long way through the air. (Its strength is set elsewhere.) */
        const moonlight = (high) => {
            if (opts.moonLightColor) return opts.moonLightColor;
            const up = Math.max(0, sys.moonDir.y), airs = Math.max(0, 1 / (up + 0.50572 * Math.pow(up * 57.3 + 6.08, -1.6364)) - 1.35);
            const left = [0.092, 0.147, 0.258].map((v) => Math.exp(-v * Math.min(airs, 8))), whole = left[0] * 0.2126 + left[1] * 0.7152 + left[2] * 0.0722;
            return high.map((v, i) => v * left[i] / whole);
        };
        const updateCloudKey = () => {
            const { palette: pal, air, high, el } = state;
            const moonUp = Math.max(0, Math.min(1, sys.moonDir.y / 0.12));
            const moonGain = 2.3 * moonShare(el) * moonUp * moonUp * (3 - 2 * moonUp);
            // (in the golden hour less of a richer light: at full strength a camera shows it white)
            const gold = goldAt(el), sunGain = pal.int * 7 * (opts.cloudLightScale ?? 1), lowGain = (1.05 + 0.4 * ramp(4, 26, el)) * (1 - 0.30 * gold) * (opts.cloudLightScale ?? 1);
            const moonTint = moonlight([0.45, 0.55, 0.85]);
            const tint = opts.cloudLightTint ?? [1, 1, 1], star = opts.paletteTint?.sun ?? [1, 1, 1];
            // The light of a low sun changes with height: deep red at the foot of a cloud, gold on a
            // high top, and it leaves the ice last. A high sun is the same for all.
            const key = pal.sun.map((v) => v * sunGain), most = Math.max(...key);
            // After sunset the glow on the horizon still lights one side of every cloud.
            const glow = 0.4 * ramp(6, 0, el) * ramp(MOONRISE + 0.1, MOONRISE + 2, el);
            const at = (low, noon) => low.map((v, i) => (((v * lowGain + air.toward[i] * glow) * star[i] * (1 - high) + noon[i] * high) * tint[i] + moonTint[i] * moonGain) * SKY_COLOR.cloud[i]);
            // (as the sun sets, the last of it is salmon a little higher up: it catches undersides and bellies)
            const last = [0.165, 0.135, 0.30].map((v) => v * ramp(4, 0.5, el) * ramp(-3.6, -1.2, el));
            u.cloudLightColor.value.set(...at(air.low.map((v, i) => v + air.high[i] * last[i]), key));
            u.cloudLightHigh.value.set(...at(air.high, key));
            // Thin edges in front of the glow around a low sun burn brighter than the glow itself.
            u.cloudGlow.value.set(...air.toward.map((v, i) => v * 3.6 * star[i] * tint[i] * SKY_COLOR.cloud[i] * ramp(13, 5, el) * ramp(-6, -2, el)));
            u.iceLightColor.value.set(...at(air.high, key.map((v) => (v + most) / 2)));
            u.moonPlace.value = clearAir.place(Math.asin(Math.max(-1, Math.min(1, sys.moonDir.y))) * 180 / Math.PI);
            u.moonAir.value.set(...moonTint).multiplyScalar(0.075 * moonGain / 2.3);
            // They change places while neither shines, so no light ever jumps across the sky.
            u.cloudLightDir.value.copy(el < MOONRISE ? sys.moonDir : sys.sunDir);
            // The last sunlight comes from below the horizon, the glow that follows it from just above.
            if (el >= MOONRISE && el < 0) { u.cloudLightDir.value.y += (0.035 - u.cloudLightDir.value.y) * ramp(-1.2, -3, el); u.cloudLightDir.value.normalize(); }
        };
        const cloudShadowRoots = new Map();
        /** Gives a material its own light back, also when its host throws it away: it has to leave the memory. */
        const letGo = ({ target: material }) => {
            const roots = cloudShadowRoots.get(material);
            cloudShadowRoots.delete(material); material.removeEventListener?.('dispose', letGo);
            if (!roots || material.setupLightingModel !== roots.wrapped) return;
            if (roots.original === undefined) delete material.setupLightingModel;
            else material.setupLightingModel = roots.original;
            material.needsUpdate = true;
        };
        // The star map shows right ascension 0 in its middle and grows to the left, north above.
        let ownStars = false;
        const turnStars = (pole, meridian, sidereal) => {
            const north = pole.normalize(), middle = meridian.addScaledVector(north, -meridian.dot(north)).normalize(), west = middle.clone().cross(north);
            const turned = sidereal / 12 * Math.PI, c = Math.cos(turned), s = Math.sin(turned);
            u.starX.value.set(0, 0, 0).addScaledVector(middle, c).addScaledVector(west, s);
            u.starY.value.copy(north);
            u.starZ.value.set(0, 0, 0).addScaledVector(middle, -s).addScaledVector(west, c);
        };
        const cloudMotion = createCloudMotion(), patternDrift = createPatternDrift(UNIT);
        const scales = () => ({ wScale: u.wScale.value, cellScale: u.cellScale.value, dScale: u.dScale.value, cellK: u.cellK.value });
        let laid = 0;
        /** The trails of high ice lie along the wind they formed in, and turn only while nobody sees them. (In its first frames a new sky does not know the wind yet.) */
        const layIce = () => {
            const { x, z } = u.skyWind.value, fast = Math.hypot(x, z);
            if (fast > 0.01 && (laid < 3 || u.wispOn.value * u.wispOpacity.value < 0.01)) { u.iceWay.value.set(x / fast, z / fast); laid++; }
            return u.iceWay.value;
        };
        let cloudShadowMap = null;
        let cloudShadowSun = null;
        let disposed = false;
        const sys = {
            uniforms: u, state, cloudTransitionInfo,
            cloudCaptureOptions: opts.cloudDisplayCapture ?? null,
            cachedCloudDisplay: null,
            setCachedCloudDisplay(display) {
                if(sys.cachedCloudDisplay === display)return;
                sys._envBake?.dispose();sys._envBake = null;
                sys.cachedCloudDisplay = display;
                sys.reflectionInfo.cloudSamplePhase = display
                    ? 'published-cloud-panorama' : 'quality-budgeted-multipass-bake';
            },
            mist,
            /** lays the mist over premultiplied cloud colour, for hosts that show their own copy of it */
            tslUnderMist: underMist,
            /** premultiplied clouds along any ray, exactly as the sky shows them (no mist) */
            tslClouds: cloudBody,
            /** the ice sheet alone, premultiplied, for a host that draws it for every pixel */
            tslIce: iceAlone,
            /** the clear sky's colour in a direction, which far things fade into */
            tslSkyGradient: skyGradient,
            /** a tornado or a storm line is near: too fast for a picture that is seconds old */
            get needsLiveClouds() { return u.front.value.w > 0.001 || cloudVolume.funnel.uniforms.wall.value > 0.001; },
            /**
             * What a camera would be set to now: a value for `renderer.toneMappingExposure` with ACES.
             * Sunlit clouds and clear days are bright, so it is closed by half a stop, as in the
             * photographs they were compared with. At a low sun, in storms and at night it is open.
             */
            /** how bright land fades into the distance beside a clear day; the weather sets it every frame */
            farShare: 1,
            /** the exposure a photographer would choose for this weather under a high sun: 0.7 on a fair day, more in rain and snowfall, less over snow in the sun */
            lens: 0.7,
            /** how much farther it is opened under a closed sky in this world, whose star may be dimmer than ours */
            lensUnderGrey: opts.lensUnderGrey ?? 1,
            // (a low sun and a night want 1, whatever the weather)
            get exposure() {
                const lens = this.lens * (1 + (this.lensUnderGrey - 1) * ramp(0.25, 0.7, u.cloudWeatherGrey.value));
                return 1 + (lens - 1) * (lens < 1 ? ramp(6, 20, state.el) : ramp(-8, 2, state.el)) * u.solarSkyVisibility.value;
            },
            /** size of the clouds against those of the Earth */
            cloudUnit: UNIT,
            /** half the width and half the length of the land that has clouds over it, on a ring (m); null: it has no end */
            get cloudedLand() { return RING_R ? { x: uBandHalf.value, z: RING_VISIBLE_END - RING_END_FADE } : null; },
            /** height of the clouds' mean base over a place (m): on the ring it climbs with the band */
            cloudBaseAt: (x, z) => RING_R ? _deckY(z) : u.cloudStart.value,
            /** shape and light of the low clouds, for passes that draw a part of them */
            cloudVolume,
            /**
             * For a pass that draws the cloud dome itself: render `material` into a target
             * with one texel per block of pixels, give its texture to `use`, draw the dome.
             * The picture is the same and takes a quarter fewer steps.
             * skyIn: a small picture over the whole screen whose green is above zero where any of the sky shows; blocks: how many
             * blocks the picture of the clear way has across and down. Where a block and all around it is covered by what stands in
             * front of the clouds, no ray is sent at all.
             */
            clearWay: {
                BLOCK: 8,
                use(texture) { clearWayMap.value = texture ?? noClearWay; u.clearWay.value = texture ? 1 : 0; },
                createMaterial(skyIn = null, blocks = null) {
                    const material = new T3.NodeMaterial();
                    material.name = 'Clear way to the clouds';
                    material.depthTest = material.depthWrite = material.toneMapped = false;
                    material.fragmentNode = Fn(() => {
                        const dir = screenRayDir().toVar(), org = u.camWorld.mul(vec4(0, 0, 0, 1)).xyz.toVar(), block = screenPixel().toVar(), way = float(0).toVar();
                        const free = float(skyIn ? 0 : 1).toVar();
                        if (skyIn) {
                            const size = vec2(T3.textureSize(skyIn, 0)).toVar(), here = screenCoordinate.xy.floor(), share = size.div(blocks);
                            const from = here.sub(1).mul(share).floor().max(0).toVar(), to = here.add(2).mul(share).ceil().min(size).toVar();
                            T3.Loop({ start: T3.int(from.y), end: T3.int(to.y), type: 'int', name: 'row' }, ({ row }) => {
                                T3.Loop({ start: T3.int(from.x), end: T3.int(to.x), type: 'int', name: 'column' }, ({ column }) => {
                                    If(T3.textureLoad(skyIn, T3.ivec2(column, row)).g.greaterThan(0), () => { free.assign(1); T3.Break(); });
                                });
                                If(free.greaterThan(0.5), () => { T3.Break(); });
                            });
                        }
                        // blocks on the horizon hold rays of every length: those start by themselves
                        If(free.lessThan(0.5), () => { way.assign(-1); }).ElseIf(dir.y.greaterThan(block.add(0.003)).and(u.finalMul.greaterThan(0.0001)), () => {
                            // the upper rays of the block reach the clouds first
                            const [first] = layerSpan(normalize(dir.add(vec3(0, block.mul(0.75), 0))), org), [, last] = layerSpan(dir, org);
                            way.assign(cloudVolume.clearWay({ dir, org, t0: max(first, 0), t1: last, spread: block.mul(0.7072), pixel: block.div(8), steps: 64 }));
                        });
                        return vec4(way, 0, 0, 1);
                    })();
                    return material;
                },
            },
            createCloudCaptureMaterial(origin, { width = 4096, height = 640 } = {}) {
                const snapshot = makeCloudUniformSnapshot(T3,u);
                const material = new T3.NodeMaterial();
                material.name = 'Frozen cloud panorama bands';
                material.depthTest = material.depthWrite = material.toneMapped = false;
                const distance = T3.property('float');
                const radiance = Fn(() => {
                    const dir = panoramaDirection(T3, T3.uv()).toVar();
                    return cloudBody(dir,origin,{pixel:float(panoramaPixel(width,height)),flash:float(0),captureDistance:distance,withIce:u.iceInDome});
                })().context({eanpaCloudSnapshot:true});
                material.fragmentNode = T3.outputStruct(radiance,distance);
                return {material,snapshot};
            },
            _solarOcclusion: null,
            domes: [bgDome, cloudDome],
            sunDir: V(0, 1, 0), moonDir: V(0, -1, 0),
            cacheInfo: { shapes: cloudVolume.shapes },
            cloudShadowInfo: {
                mode: 'cached-world-space-sun-column',
                samples: N_CLOUD_SHADOW,
                followsCloudWind: true,
                arbitraryGeometry: true,
                qualityAffectsBudgetOnly: true,
                densityField: 'same-extinction-as-visible-clouds',
            },
            reflectionInfo: {
                mode: 'native-equirectangular-pmrem',
                transientLightningInBake: false,
                cloudSamplePhase: 'quality-budgeted-multipass-bake',
                temporalHistory: false,
                highLayerHorizonFade: 'own-shell-distance',
                materialSource: 'three-native-resolved-material-brdf',
                materialWeighting: 'pmrem-environment-brdf',
                fresnelResponse: 'three-native-environment-fresnel',
                roughnessResponse: 'three-pmrem-angular-prefilter',
                receiverAoResponse: 'three-native-ibl-occlusion',
                screenSpaceCloudLayer: false,
            },
            celestialInfo: {
                earthMoonTexture: Boolean(textures.moon),
                earthMoonVisibility: textures.moon
                    ? 'tod-elevation-cloud-occlusion'
                    : 'texture-missing',
                earthMoonTone: 'neutral-cool-lunar-albedo',
            },
            setSun(azRad, elRad) {
                sys.sunDir.set(Math.cos(elRad) * Math.cos(azRad), Math.sin(elRad), Math.cos(elRad) * Math.sin(azRad)).normalize();
                u.sunDir.value.copy(sys.sunDir);
                const elDeg = elRad * 180 / Math.PI;
                const plain = todDisc(elDeg, SRC_R_DEG), pal = tintPal(plain), air = airAt(elDeg), high = highSun(elDeg);
                Object.assign(state, { palette: pal, air, high, el: elDeg });
                u.zenith.value.set(...pal.zen);
                u.horizon.value.set(...pal.hor);
                // What the volume holds overhead and all around, so that weather changes it by as much as
                // it changes the palette.
                const dark = u.nightAir.value = ramp(-4, -16, elDeg);
                u.clearZenith.value.set(...lerpA(air.zenith.map((v, i) => v + NIGHT.zen[i] * dark), plain.zen.map((v, i) => v / DEEP.zen[i]), high));
                u.clearHorizon.value.set(...lerpA(air.horizon.map((v, i) => v + NIGHT.hor[i] * dark), plain.hor.map((v, i) => v / DEEP.hor[i]), high));
                u.airPlace.value = clearAir.place(elDeg); u.airDay.value = high;
                // the foot of the sky toward the sun, beside it and opposite, as shares of its mean
                state.foot = [air.toward, air.beside, air.away].map((c) => c.map((v, i) => (v + NIGHT.hor[i] * dark) / u.clearHorizon.value.getComponent(i)));
                // Low down the sun is a dim red disc with little glare, high up it blinds.
                u.sunColor.value.set(...pal.sun.map((v, i) => (air.low[i] / 13 * (opts.paletteTint?.sun?.[i] ?? 1) * (1 - high) + v * high) * SKY_COLOR.sun[i]));
                u.starFade.value = pal.star;
                u.hdriDim.value = Math.max(0.04, Math.min(1, 0.1 + pal.int * 0.45));
                const nightK = Math.max(0, Math.min(1, (-elDeg - 2) / 8));
                u.moonLightK.value = nightK;
                updateCloudKey();
                // opts.cloudAmbScale — the cloud FILL term, i.e. what lights a
                // cloud face turned away from the star. It is derived from the
                // zenith colour, and under a red paletteTint the red tint
                // multiplied against the naturally BLUE zenith very nearly
                // cancels: luminance falls to about a quarter of Earth's, so
                // every unlit cloud face reads as dead grey no matter how the
                // key is exposed. Scaling the fill restores the shadow side.
                // Skylight on the clouds is the whole dome's average, so paler
                // than the zenith; the ground sends the sun back in its own warm
                // tone, which is what greys the undersides.
                const ambDay = V(...pal.zen).lerp(V(...pal.hor), 0.30).multiplyScalar(
                    0.50 * (0.25 + pal.int * 0.5) * (opts.cloudAmbScale ?? 1));
                // Under a low sun nearly all of the dome is still blue: that light keeps the shaded
                // sides of clouds slate while their lit sides burn.
                const PZ = opts.paletteTint?.zen ?? [1, 1, 1], PH = opts.paletteTint?.hor ?? [1, 1, 1];
                ambDay.lerp(V(...air.dome.map((v, i) => v * 0.5 * (PZ[i] * 0.55 + PH[i] * 0.45) * SKY_COLOR.sky[i] * (opts.cloudAmbScale ?? 1))), 1 - high);
                const ambNight = V(0.04, 0.055, 0.10).multiplyScalar(0.6);
                u.cloudAmbSky.value.copy(ambDay.lerp(ambNight, nightK));
                const bounce = pal.int * Math.max(0.12, Math.sin(Math.max(0, elRad))) * 0.066;
                u.cloudAmbGround.value.set(pal.sun[0] * 0.93, pal.sun[1] * 0.885, pal.sun[2] * 0.80)
                    .multiplyScalar(bounce * (1 - nightK)).addScalar(0.004);
                // the land sends back the light of the sky too: all it has once the sun is low
                u.cloudAmbGround.value.add(V(...air.dome.map((v, i) => v * (PZ[i] * 0.55 + PH[i] * 0.45) * SKY_COLOR.sky[i])).multiply(V(0.11, 0.095, 0.075)).multiplyScalar(1 - high));
                // A closed deck is lit from above: by day in the colour of the sun, at sunset by the
                // blue dome, though the last sunlight itself is red.
                const key = u.cloudLightColor.value, shine = key.clone().multiplyScalar(Math.max(0, u.cloudLightDir.value.y)).add(u.cloudAmbSky.value.clone().multiplyScalar(2 * Math.PI));
                const unit = (c) => c.multiplyScalar(1 / Math.max(c.x, c.y, c.z, 1e-6));
                u.coverOpen.value = 1 + 0.75 * ramp(24, 8, elDeg) * ramp(-14, -4, elDeg);
                u.coverTint.value.copy(unit(shine)).lerp(unit(key.clone()), high);
                // High ice/sheet layer: straight radiance, sun-tinted and
                // bright enough to scatter rather than read as charcoal.
                // Preset tint differentiates cool stratus from warm cumulus
                // and clean white cirrus.
            },
            setMoonDirection(direction) {
                sys.moonDir.copy(direction).normalize();
                u.moonDir.value.copy(sys.moonDir);
                u.moonRight.value.set(0, 1, 0).cross(sys.moonDir).normalize();
                u.moonUp.value.copy(sys.moonDir).cross(u.moonRight.value).normalize();
                updateCloudKey();
            },
            /**
             * The fixed stars, for a host that knows its place and date: `pole` points to the north pole of the
             * sky, `south` along the meridian (any direction above the southern horizon), `sidereal` is the local
             * sidereal time in hours. Without arguments they follow setTime() again.
             */
            setStars({ pole = null, south = null, sidereal = 0 } = {}) {
                ownStars = pole !== null;
                if (ownStars) turnStars(V(0, 0, 0).copy(pole), V(0, 0, 0).copy(south ?? { x: -pole.x, y: 0.5, z: -pole.z }), sidereal);
                else sys.setTime(state.hours);
            },
            setTime(hours) {
                state.hours = hours;
                const dayK = (hours - 6) / 12;                       // 6h sunrise → 18h sunset
                const el = Math.sin(dayK * Math.PI) * state.elMax * Math.PI / 180;
                // AZIMUTH HAS TO BE PERIODIC IN 24 h, and it was not. It was
                // (dayK - 0.5) * PI * azSpanK — linear in `hours` with no wrap — so
                // it advanced 2*PI*azSpanK across a day and then SNAPPED when the
                // caller's clock rolled 23:59 -> 00:00. Elevation never showed the
                // fault because sin(dayK*PI) shifts by exactly 2*PI across that
                // wrap and is unchanged.
                //
                // The visible casualty was the COMPANION BODY, not the star: the
                // star is below the horizon at midnight, but the planet's phase is
                // dot(surfaceNormal, sunDir), so half of it snapped from dark to
                // lit in one frame.
                //
                // This ramp preserves the authored daytime arc exactly — the star
                // still sweeps azSpanK*PI from sunrise to sunset, centred on azBase
                // at noon — and closes the remaining angle across the night, so a
                // full cycle returns to where it began and nothing jumps.
                const arcAz = (h, span) => {
                    const w = ((h % 24) + 24) % 24;
                    if (w >= 6 && w < 18) return (w - 12) / 12 * span * Math.PI;
                    const n = ((w - 18) + 24) % 24;          // 0..12 across the night
                    return span * Math.PI * 0.5 + n / 12 * (2 - span) * Math.PI;
                };
                let az = state.azBase + arcAz(hours, state.azSpanK);
                // Align this world's daytime transit with its ring. Ease the
                // correction to zero at dawn/dusk and leave the night arc and
                // companion trajectory exactly as authored.
                if(Number.isFinite(opts.noonAzimuth))az+=(opts.noonAzimuth-state.azBase)
                    *Math.max(0,Math.sin(dayK*Math.PI))**2;
                // moon: the opposite arc, and the same continuity requirement — its
                // own (hours + 6) % 24 term jumped at 18h, right at moonrise.
                const moonAt = (h) => {
                    const mel = Math.sin(((h + 12 - 6) / 12) * Math.PI) * 48 * Math.PI / 180, maz = state.azBase + Math.PI + arcAz(h + 12, 0.8);
                    return V(Math.cos(mel) * Math.cos(maz), Math.sin(mel), Math.cos(mel) * Math.sin(maz)).normalize();
                };
                sys.moonDir.copy(moonAt(hours));
                u.moonDir.value.copy(sys.moonDir);
                // The stars travel with the moon: its path says where the pole lies that they turn about. (With the
                // sidereal time of late December: toward midnight Orion and Sirius stand in the south.)
                if (!ownStars) turnStars(moonAt(1).cross(moonAt(-1)), moonAt(0), hours + 6.5);
                const mr = V(0, 1, 0).cross(sys.moonDir).normalize();
                u.moonRight.value.copy(mr);
                u.moonUp.value.copy(sys.moonDir.clone().cross(mr).normalize());
                sys.setSun(az, el);
            },
            // Retint the ACTIVE sky package without changing which package is
            // active. Per-channel multipliers over the authored look. EVERY field
            // is optional and independent: omit one and that channel keeps the
            // package's authored colour, pass [1,1,1] to clear an earlier tint,
            // and setColors({}) changes nothing.
            //   sky.setColors({ cloud: [1.0, 0.72, 0.55], star: [1, 0.8, 0.6] })
            //   star    the star's light and its disc
            //   cloud   tints every cloud layer together
            //   sky     the atmosphere: zenith + horizon, and so everything that
            //           reads them (fog, haze, the rain curtain)
            //   fog     a final multiplier on JUST the scene fog colour that
            //           applyToLights writes — grade the distance haze without
            //           moving the sky it melts into
            //   shield  only meaningful where the package HAS a shield (the red
            //           giant); forwarded to its celestial module, ignored here
            //           by packages without one
            setColors(c = {}) {
                // `star` and `sun` name the same channel — the star's light. A
                // package with its own disc shader (the red giant) also gets the
                // colour forwarded there, so a scene can say either word.
                const starC = c.star ?? c.sun;
                if (c.cloud)  SKY_COLOR.cloud  = asRGB3(c.cloud,  SKY_COLOR.cloud);
                if (starC)    SKY_COLOR.sun    = asRGB3(starC,    SKY_COLOR.sun);
                if (c.sky)    SKY_COLOR.sky    = asRGB3(c.sky,    SKY_COLOR.sky);
                if (c.fog)    SKY_COLOR.fog    = asRGB3(c.fog,    SKY_COLOR.fog);
                if (c.shield) SKY_COLOR.shield = asRGB3(c.shield, SKY_COLOR.shield);
                const cm = opts.celestialModule ?? sys._celestialModule;
                if (c.shield) cm?.setShieldColor?.(SKY_COLOR.shield);
                if (starC)    cm?.setStarColor?.(SKY_COLOR.sun);
                // re-drive the palette so cloud/star/sky take effect this frame
                // rather than waiting for the next setTime/cycle tick
                sys.setTime?.(state.hours);
                return { ...SKY_COLOR };
            },
            getColors() { return { ...SKY_COLOR }; },
            setClouds(name, over = {}) {
                // An immediate set supersedes a cloud-only morph. Weather's
                // transitionTo() deliberately uses this setter to capture its
                // target, then restores/interpolates the same uniform set.
                sys._cloudTransition = null;
                const resolvedName = PRESETS[name] ? name : 'cumulus';
                state.preset = resolvedName;
                Object.assign(cloudTransitionInfo, {
                    active: false,
                    from: resolvedName,
                    target: resolvedName,
                    durationSeconds: 0,
                    elapsedSeconds: 0,
                    rawProgress: 1,
                    easedProgress: 1,
                });
                const p = { ...PRESETS[resolvedName], ...over };
                u.largeT.value = p.largeT; u.largeA.value = p.largeA;
                u.weatherT.value = p.weatherT; u.finalMul.value = p.finalMul;
                u.wScale.value = p.wScale; u.dScale.value = p.dScale;
                u.cloudStart.value = p.start; u.cloudHeight.value = p.height;
                u.stretch.value.set(...p.stretch);
                for (const key of ['cellK', 'cellScale', 'lumpK', 'fineK', 'edge', 'foldK', 'scudK', 'rollK', 'relief']) {
                    u[key].value = p[key] ?? PRESETS.cumulus[key] ?? 0;
                }
                u.lightK.value = p.lightK;
                u.wispOn.value = p.wispOn ?? 0;
                u.wispStrength.value = p.wispStrength ?? 1;
                u.wispOpacity.value = p.wispOpacity ?? 1;
                u.wispFilament.value = p.wispFilament ?? 1;
                u.stormCanopy.value = p.stormCanopy ?? 0;
                // Skip the expensive transparent dome when the semantic
                // preset contributes neither volume nor ice trails. Weather
                // transitions call setClouds again and restore visibility.
                cloudDome.visible = p.finalMul > 0 || (p.wispOn ?? 0) > 0 || (p.stormCanopy ?? 0) > 0;
                return resolvedName;
            },
            transitionClouds(name, duration = 45, over = {}) {
                if (disposed) return false;
                const resolvedName = PRESETS[name] ? name : 'cumulus';
                const fromPreset = state.preset;
                const fromVisible = cloudDome.visible;
                const from = captureCloudState();

                // Apply once to obtain the exact authored target, including an
                // optional weather-style override, then restore the live frame.
                sys.setClouds(resolvedName, over);
                const to = captureCloudState();
                const toVisible = cloudDome.visible;
                applyCloudState(from, from, 0);

                const transitionHasClouds = fromVisible || toVisible;
                cloudDome.visible = transitionHasClouds;
                state.preset = transitionHasClouds ? 'transition' : resolvedName;
                const safeDuration = Math.max(0.001, Number.isFinite(duration) ? duration : 45);
                sys._cloudTransition = {
                    fromPreset,
                    toPreset: resolvedName,
                    from,
                    to,
                    toVisible,
                    t0: null,
                    duration: safeDuration,
                };
                Object.assign(cloudTransitionInfo, {
                    active: true,
                    from: fromPreset,
                    target: resolvedName,
                    durationSeconds: safeDuration,
                    elapsedSeconds: 0,
                    rawProgress: 0,
                    easedProgress: 0,
                });
                return true;
            },
            /** The land's own colour, linear, 0 to 1. Walls, undersides and mirrors have half of their light from it. */
            land: { color: opts.landColor ?? [0.20, 0.17, 0.11] },
            /** The light that the land sends up, out of what falls on it: the light map takes it for everything below the
             *  horizon. Weather dims the lights after applyToLights; weather.snowLight() then says it again.
             *  white: 0 to 1, how much of the land is snow. */
            landLit({ sun = null, hemi, white = 0 }) {
                const high = Math.max(0, (state.el < MOONRISE ? sys.moonDir : sys.sunDir).y);
                // (between broken clouds a share of the land lies in their shadows; a shadow in space darkens the sun where one stands)
                const open = Math.max(0.08, Math.min(1, 0.08 + 1.5 * (u.largeT.value - 0.05))) * (sys._solarOcclusion ? u.solarVisibility.value : 1);
                const lit = ['r', 'g', 'b'].map((c, i) => (sys.land.color[i] * (1 - white) + 0.8 * white)
                    * (hemi.color[c] * hemi.intensity + (sun ? sun.color[c] * sun.intensity * high * open : 0)) / Math.PI);
                u.landGlow.value.set(...lit, 1);
            },
            applyToLights({ sun, hemi, fog } = {}) {
                if (sun) cloudShadowSun = sun;
                const pal = state.palette;
                const nightK = u.moonLightK.value;
                if (sun) {
                    // At night this light BECOMES the moonlight: it tracks the
                    // moon and takes a cool blue-white, which is correct for
                    // Earth. A companion orbiting a tinted star instead
                    // reflects that star's warmer spectrum.
                    // opts.moonLightColor / moonLightIntensity let a world set
                    // its own; defaults are the Earth values.
                    const ml = moonlight([0.5, 0.6, 0.95]);
                    sun.color.setRGB(
                        ...(state.el < MOONRISE ? ml : pal.sun).map((v, i) => v * SKY_COLOR.sun[i]),
                    );
                    const moonUp = Math.max(0, Math.min(1, sys.moonDir.y / 0.12));
                    // A spatial occluder shadows each receiver in its material.
                    // Camera coverage still dims the sky, not every sunlit roof.
                    const solarGain = sys._solarOcclusion ? 1 : u.solarVisibility.value;
                    sun.intensity = pal.int * 1.15 * solarGain
                        + (opts.moonLightIntensity ?? 0.35) * moonShare(state.el) * moonUp * moonUp * (3 - 2 * moonUp);
                    const d = state.el < MOONRISE ? sys.moonDir : sys.sunDir;
                    sun.position.copy(d).multiplyScalar(120);
                }
                if (hemi) {
                    // Match the weathered sky used by the view and IBL bake.
                    // A clear blue fill under grey rain lit buildings with a
                    // different spectrum from the clouds and reflected sky.
                    const zen = u.zenith.value.toArray(), hor = u.horizon.value.toArray(), own = u.clearZenith.value.toArray();
                    const { air, high, el } = state, full = 0.25 + pal.int * 0.25 + nightK * 0.06;
                    // Under a low sun the land lives on the light of the whole dome, warm from the
                    // horizon and blue from above. A camera opens for it, so grass and roads stay
                    // visible until the sky itself is dark.
                    const open = Math.PI * (0.35 + 0.7 * ramp(20, 8, el) + 0.45 * ramp(8, 0, el) + 0.5 * ramp(1, -5, el) - 1.2 * ramp(-5, -16, el));
                    // By day too the land is lit by the whole sky, its pale foot and the clouds with
                    // it. The top alone, as bright, is several times as blue: roads in the shade turned navy.
                    const lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722, pale = 0.8 * lum(zen) / Math.max(lum(hor), 1e-6);
                    const sky = air.dome.map((v, i) => {
                        const low = ((v + NIGHT.zen[i] * u.nightAir.value) * zen[i] / own[i] * 0.7 + hor[i] * 0.3) * open * (1 - 0.7 * ramp(0.15, 0.7, u.cloudWeatherGrey.value));      // (a closed cover keeps most of it)
                        return low + ((zen[i] * 0.2 + hor[i] * pale) * 2.2 * full - low) * high;
                    });
                    const land = sky.map((v, i) => { const low = v * [0.24, 0.20, 0.13][i] + pal.sun[i] * pal.int * Math.max(0, sys.sunDir.y) * [0.2, 0.17, 0.11][i]; return low + (hor[i] * [0.25, 0.2, 0.18][i] * full - low) * high; });
                    hemi.color.setRGB(...sky.map((v) => v / full));
                    hemi.groundColor.setRGB(...land.map((v) => v / full));
                    hemi.intensity = full * u.solarSkyVisibility.value;
                    sys.landLit({ sun, hemi });
                }
                // FOG FOLLOWS THE WEATHERED SKY, not the clean TOD palette.
                // pal.hor is the authored time-of-day horizon; the weather
                // system greys/darkens the sky it should melt into and writes
                // the result to u.horizon (darkstorm drives it near-black).
                // Reading pal.hor here left distance fog at a BRIGHT DAYTIME
                // horizon under a black storm, so the ground's far edge lit up
                // as a hard bright strip along the horizon that matched
                // nothing else in frame. u.horizon already carries grey/dark/
                // horMul, so it needs no extra dimming beyond the exposure
                // term. Falls back to pal.hor when no weather is attached.
                if (fog && fog.color) {
                    // Far land fades into the sky that stands behind it: gold toward a setting
                    // sun, slate opposite. A closed cover is grey all around.
                    const grey = u.cloudWeatherGrey.value, flat = Math.max(Math.hypot(sys.sunDir.x, sys.sunDir.z), 1e-4);
                    mist.set({ around: { way: [sys.sunDir.x / flat, sys.sunDir.z / flat], shares: state.foot.map((c) => c.map((v) => v + (1 - v) * grey)) } });
                    const F = SKY_COLOR.fog;
                    const h = u.horizon?.value;
                    // Air between here and a far hill sends nearly as much light as the sky behind it.
                    const low = 0.52 + 0.26 * ramp(-9, -1, state.el), open = low + (0.5 + pal.int * 0.12 - low) * state.high;
                    // Under a closed cover the time of day counts for less, and the weather says how dark it is out there.
                    const much = (open + (0.85 - open) * ramp(0.3, 0.6, grey)) * sys.farShare;
                    if (h) fog.color.setRGB(h.x * F[0], h.y * F[1], h.z * F[2]).multiplyScalar(much);
                    else fog.color.setRGB(pal.hor[0] * F[0], pal.hor[1] * F[1], pal.hor[2] * F[2]).multiplyScalar(0.5 + pal.int * 0.12);
                }
                if(fog?.color)fog.color.multiplyScalar(u.solarSkyVisibility.value);
                return pal;
            },
            // world weather-field access — the SAME clouds that are drawn, so
            // consumers (rain, lightning, gameplay) agree with the sky.
            // How much cloud stands over a place, 0 none .. 2 a thick one. Decks come
            // from the weather map, separate cumulus from the map of their bodies.
            weatherAt(x, z) {
                const uv = weatherUV(x, z), broad = Math.max(ramp(900 * UNIT, 2600 * UNIT, RING_R ? RING_THICK : u.cloudHeight.value) * 0.6, u.rollK.value);
                const deck = Math.max(0, Math.min(2, (mapAt(wpix, WSZ, 0, ...uv) * (1 - broad) + mapAt(wpix, WSZ, 2, ...uv) * broad - u.largeT.value) * u.largeA.value));
                // (the map of heights reaches two texels past every cloud: that rim does not count)
                return Math.max(deck + (2 * ramp(80 * UNIT, 240 * UNIT, cumulusAt(x, z).tall) - deck) * u.cellK.value, 2 * sys.stormOver(x, z).share);
            },
            /** A storm that is coming, over a place: how much of it stands there (0..1) and how high its base hangs (m). */
            stormOver(x, z) {
                const f = u.front.value, across = x * f.z - z * f.x;
                const base = RING_R ? _deckY(z) + (u.frontBase.value - u.cloudStart.value) * UNIT : u.frontBase.value;
                if (!(f.w > 0.001)) return { share: 0, base };
                // (its line is bent as it is drawn: lineAhead in cloud_volume.js)
                const ahead = x * f.x + z * f.z - f.y + Math.sin(across / 5400) * 420 + Math.sin(across / 2300 + 1.7) * 190 + Math.sin(across / 11900 + 4.1) * 560;
                // (its shelf runs some 2300 m ahead of the line)
                return { share: f.w * (1 - ramp(1200 * UNIT, 2600 * UNIT, ahead)), base };
            },
            // Do the showers that the sky draws under its cumulus fall on this place? 0..1,
            // the same as tslShower. Decks answer 1: their rain is everywhere.
            showerAt(x, z, y = 0) {
                const lean = Math.max(0, sys.cloudBaseAt(x, z) - y) * RAIN_LEAN, wind = u.skyWind.value;
                const cell = cumulusAt(x - wind.x * lean, z - wind.z * lean);
                return 1 + (ramp(0.34, 0.70, cell.core) * ramp(0.30, 0.36, cell.age) - 1) * u.cellK.value;
            },
            // Transmittance toward the active celestial key, evaluated through
            // the same moving density field as the visible clouds. Apply this
            // to direct light, never to the material's albedo or ambient light.
            // This same-density reference is used by the cached shadow pass
            // and the numerical height/projection review. `pixel`: metres below
            // which the relief of the clouds fades to its mean.
            tslCloudTransmittance(pWorld, pixel = float(9)) {
                return Fn(() => {
                    const dy = max(u.cloudLightDir.y, 0.001);
                    // (on a ring from what hangs lowest to what stands highest now, a coming storm too)
                    const enter = RING_R ? max(ringDeckY(pWorld.z).sub(uSlabLo.negate().add(RING_BASE)).sub(pWorld.y), 0).div(dy)
                        : max(shellFar(pWorld, u.cloudLightDir, u.cloudFloor), 0);
                    const span = RING_R ? uSlabHi.sub(uSlabLo).div(dy)
                        : max(shellFar(pWorld, u.cloudLightDir, u.cloudTop).sub(enter), 0);
                    const depth = float(0).toVar();
                    // A settled dark storm has no sun or moon left to shade.
                    If(u.celestialVisibility.greaterThan(0.001).and(u.finalMul.greaterThan(0.0001)), () => {
                        depth.assign(cloudVolume.column(pWorld, u.cloudLightDir, enter, span, N_CLOUD_SHADOW, pixel));
                    });
                    const lowTransmission = exp(depth.negate());
                    const iceOpacity = float(0).toVar();
                    If(u.wispOn.greaterThan(0.0001).and(u.celestialVisibility.greaterThan(0.001))
                        .and(u.cloudLightDir.y.greaterThan(0.001)), () => {
                        iceOpacity.assign(iceShade(pWorld));
                    });
                    return lowTransmission.mul(float(1).sub(iceOpacity));
                })();
            },
            tslCloudShadow(pWorld, strength = 1) {
                const transmittance = cloudShadowMap.sample(pWorld);
                // Celestial visibility controls the background disc. Rain
                // must not make an opaque cloud transparent to direct light.
                const daylight = smoothstep(-0.005, 0.012, u.cloudLightDir.y);
                const belowDeck = float(1).sub(smoothstep(u.cloudStart,
                    u.cloudStart.add(u.cloudHeight), atmoHeight(pWorld)));
                return float(1).sub(float(1).sub(transmittance).mul(strength)
                    .mul(u.cloudShadowStrength).mul(daylight).mul(belowDeck));
            },
            /**
             * What clouds leave of the sky's own light at a place, for each colour.
             * `open`: the share of the sun that reaches it (tslCloudShadow).
             */
            tslSkylight(pWorld, open) {
                return Fn(() => {
                    // A cumulus before the sun also covers the glow around it, the brightest
                    // part of the sky. The light of a closed deck is in the baked sky already.
                    const covered = open.oneMinus().mul(clamp(u.cellK, 0, 1)).mul(clamp(u.celestialVisibility, 0, 1)).mul(clamp(u.moonLightK, 0, 1).oneMinus());
                    const left = mix(vec3(1), vec3(0.70, 0.72, 0.755), covered).toVar();
                    // The baked sky is that of the viewer. Land below a storm that still
                    // stands at a distance sees far less of it.
                    If(u.front.w.greaterThan(0.001), () => {
                        const below = (p) => smoothstep(-500, 5500, cloudVolume.lineAhead(p).div(UNIT)).oneMinus();
                        left.mulAssign(mix(float(1), float(0.36), max(below(pWorld).sub(below(cameraPosition)), 0).mul(u.front.w)));
                    });
                    return left;
                })();
            },
            async prepareCloudShadows(renderer, camera, force = false) {
                return cloudShadowMap.prepare(renderer, camera, force);
            },
            // Optional world-space solar visibility, e.g. a megastructure's
            // moving shadow. Returns a TSL scalar (0 blocked, 1 clear) for the
            // receiver. Call when attaching/detaching an occluder, not per frame.
            setSolarOcclusion(nodeFactory = null) {
                if (nodeFactory !== null && typeof nodeFactory !== 'function') throw new TypeError('Expected a solar visibility node factory');
                if (sys._solarOcclusion === nodeFactory) return;
                sys._solarOcclusion = nodeFactory; sys._occluders = (sys._occluders ?? 0) + 1;
                for (const material of cloudShadowRoots.keys()) material.needsUpdate = true;
                sys.wrapCloudShadows(scene);
            },
            // Preserve native material response, including emissive, wetness and
            // alpha tests. The scene's celestial key receives cloud attenuation, and
            // the light of the sky a small part of it; flashlights and temple lights
            // remain local.
            wrapCloudShadows(sceneRoot, strength = 1) {
                const done = new Set();
                let n = 0;
                (sceneRoot || scene).traverse((o) => {
                    if (!o.isMesh || (o.userData.noCloudShadow
                        && (!sys._solarOcclusion || o.userData.noSolarShadow))) return;
                    if (sys.domes.includes(o)) return;
                    const mats = Array.isArray(o.material) ? o.material : [o.material];
                    for (const m of mats) {
                        const isPbr = m?.isMeshStandardMaterial || m?.isMeshPhysicalMaterial
                            || m?.isMeshStandardNodeMaterial
                            || m?.isMeshPhysicalNodeMaterial
                            || (m?.isNodeMaterial
                                && m.roughness !== undefined
                                && m.metalness !== undefined);
                        if (!isPbr
                            || done.has(m) || cloudShadowRoots.has(m)) continue;
                        done.add(m);
                        const original = m.setupLightingModel;
                        // The renderer converts imported standard/physical
                        // materials to node materials and copies enumerable
                        // properties. Carry this hook into that conversion,
                        // preserving the imported maps and native PBR model.
                        const setup = original ?? (m.isMeshPhysicalMaterial
                            ? T3.MeshPhysicalNodeMaterial.prototype.setupLightingModel
                            : T3.MeshStandardNodeMaterial.prototype.setupLightingModel);
                        const wrapped = function (builder) {
                            const model = setup.call(this, builder);
                            if (!cloudShadowRoots.has(m)) return model;         // (this sky is gone, and somebody who hooked in later still calls it)
                            const direct = model.direct, indirect = model.indirect;
                            // one look at the shadow map for the sun and the sky
                            let shadow = null;
                            const cloudShadow = () => {
                                if (shadow === null) { shadow = sys.tslCloudShadow(T3.positionWorld, strength); shadow = shadow.toVar?.() ?? shadow; }
                                return shadow;
                            };
                            model.direct = function (lightData, lightBuilder) {
                                if (lightData.lightNode?.light === cloudShadowSun) {
                                    const flags = lightBuilder.object?.userData;
                                    let color = lightData.lightColor;
                                    if (!flags?.noCloudShadow) color = color.mul(cloudShadow());
                                    if (sys._solarOcclusion && !flags?.noSolarShadow) {
                                        const visibility = T3.mix(sys._solarOcclusion(T3.positionWorld), 1, u.moonLightK);
                                        color = color.mul(visibility);
                                    }
                                    if (color !== lightData.lightColor) lightData = { ...lightData, lightColor: color };
                                }
                                return direct.call(this, lightData, lightBuilder);
                            };
                            if (typeof indirect === 'function') model.indirect = function (lightBuilder) {
                                const { irradiance, iblIrradiance } = lightBuilder.context;
                                if (cloudShadowSun && irradiance && iblIrradiance && !lightBuilder.object?.userData?.noCloudShadow) {
                                    const left = sys.tslSkylight(T3.positionWorld, cloudShadow()).toVar();
                                    irradiance.mulAssign(left);
                                    iblIrradiance.mulAssign(left);
                                }
                                return indirect.call(this, lightBuilder);
                            };
                            return model;
                        };
                        // (three builds a shader anew when its key changes, and of a function the key holds only the text: each sky needs its own)
                        wrapped.toString = () => `cloud shadows ${sys.cloudShadowMap?.target.texture.uuid} ${sys._occluders ?? 0}`;
                        cloudShadowRoots.set(m, { original, wrapped }); m.addEventListener?.('dispose', letGo);
                        m.setupLightingModel = wrapped;
                        m.needsUpdate = true;
                        n++;
                    }
                });
                console.log('[sky] cloud shadows wrapped', n, 'materials');
                return cloudShadowRoots.size;
            },
            // JS: sun dimming factor from coverage directly over a point
            // (drive DirectionalLight intensity for "sun behind cloud")
            sunCoverageDim(x, z, strength = 0.7) {
                const dy = Math.max(0.12, u.cloudLightDir.value.y);
                // a deck shades from its base, a cumulus from its middle
                const t = (sys.cloudBaseAt(x, z) + (RING_R ? RING_THICK : u.cloudHeight.value) * 0.3 * u.cellK.value) / dy;
                const cov = sys.weatherAt(x + u.cloudLightDir.value.x * t, z + u.cloudLightDir.value.z * t);
                let k = Math.min(1, Math.max(0, (cov - 0.35) / 1.05));
                // A coming storm stands kilometres high: the sun goes behind it long before it is overhead.
                if (u.front.value.w > 0.001) for (const share of [0, 0.3, 0.6, 0.85]) {
                    const way = u.cloudLightDir.value, to = (sys.stormOver(x, z).base + share * (u.frontTop.value - u.frontBase.value) * UNIT) / dy;
                    k = Math.max(k, sys.stormOver(x + way.x * to, z + way.z * to).share);
                }
                return 1 - k * strength;
            },
            // TSL coverage node for shader-side gating (xz = world coords):
            tslCoverage(xz) {
                const uvW = vec2(xz.y.add(u.cloudDisplacement.z.negate()), xz.x.add(u.cloudDisplacement.x.negate())).mul(float(-0.00005).mul(u.wScale)).add(u.mapShift);
                // the cover of the deck itself (`deepens` in cloud_volume.js): one of rolls goes by the broad regions
                const map = weatherNode.sample(uvW).level(0), broad = max(RING_R ? float(ramp(900 * UNIT, 2600 * UNIT, RING_THICK) * 0.6) : smoothstep(900 * UNIT, 2600 * UNIT, u.cloudHeight).mul(0.6), u.rollK);   // EANPA: explicit LOD
                return clamp(mix(map.r, map.b, broad).sub(u.largeT).mul(u.largeA), 0, 2);
            },
            // TSL: 0..1, do the showers that the sky draws under its cumulus fall on this
            // place? Decks answer 1, their rain is gated by tslCoverage.
            tslShower: Fn(([world]) => cloudVolume.rainUnder(rainSource(world, rainBase.sub(RING_R ? world.y : atmoHeight(world))), float(0))),
            // MOVING per-pixel cloud reflections on metals. The hook raymarches
            // THIS sky along the current reflected ray and returns a sharp live
            // cloud delta with the same sharp receiver weight as pinned r184
            // SSR: opacity * final MRT metalness * Fresnel. The browser then
            // builds and samples the matching roughness mip lobe.
            // shared env-target creation: bakeEnv renders into it; the
            // reflection hook samples it as the below-horizon fallback
            _ensureEnvTarget(W = 512, H = 256) {
                if (sys._envTarget) return sys._envTarget;
                const target = new T3.RenderTarget(W, H, { type: T3.HalfFloatType, format: T3.RGBAFormat, depthBuffer: false, stencilBuffer: false });
                target.texture.mapping = T3.EquirectangularReflectionMapping;
                target.texture.minFilter = T3.LinearFilter; target.texture.magFilter = T3.LinearFilter;
                target.texture.colorSpace = T3.LinearSRGBColorSpace;
                target.texture.name = 'sky_system_env';
                sys._envTarget = target;
                return target;
            },
            enableReflections(camera, ropts = {}) {
                const externalPbrResponse = ropts.externalPbrResponse === true;
                // Re-registering on the same sky instance must release the
                // placeholder and globals owned by the previous hook graph.
                if (globalThis._autoEnhanceCloudReflectHook === sys._reflectionHook) {
                    globalThis._autoEnhanceCloudReflectHook = null;
                }
                if (globalThis._autoEnhanceCloudReflectBlurHook === sys._reflectionBlurHook) {
                    globalThis._autoEnhanceCloudReflectBlurHook = null;
                }
                if (sys._envFbNode) sys._envFbNode.value = null;
                sys._envFbNode = null;
                sys._envFbPlaceholder?.dispose?.();
                sys._envFbPlaceholder = null;
                // EIDOVERSE PORT: the hook suppresses material env-IBL and SSR
                // only covers camera-visible ground — below-horizon rays whose
                // target the camera cannot see (e.g. the ground directly under
                // a mirror ball) previously reflected NOTHING. Sample the baked
                // env (its ground-bounce band) for those rays instead.
                // The node starts on an INITIALIZED 1x1 black placeholder —
                // binding a never-rendered RenderTarget texture at pipeline
                // compile races texture init on the wgpu backend (intermittent
                // "OutputType is invalid" shader rejections that silently drop
                // whole materials). bakeEnv swaps the real texture in after
                // its first render.
                const envFbPlaceholder = new T3.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
                envFbPlaceholder.needsUpdate = true;
                const envFbNode = T3.texture(envFbPlaceholder);
                sys._envFbPlaceholder = envFbPlaceholder;
                sys._envFbNode = envFbNode;
                // debug modes REPLACE the final image (render_scene checks this
                // flag in the deferred compose) — additive debug over a lit
                // beauty is unreadable and misled a whole night of bisects
                if (ropts.debug) globalThis._cloudReflDebugReplace = true;
                const reflHook = (colorIn, sceneDepth, sceneNormal, sceneMR) => {
                    if (ropts.debug === 'null') return Fn(() => vec4(0, 0, 0, 1))(); // bisect: constant, no samples
                    if (ropts.debug === 'mr') {
                        // bisect: visualize the raw G-buffer this hook sees —
                        // R = metalness, G = roughness, B = depth ×10 (reversed-z:
                        // scene depths live in 0..~0.1, unscaled they read black)
                        const dTex = T3.convertToTexture(sceneDepth);
                        return Fn(() => {
                            const suv = T3.uv();
                            const mrV = sceneMR.sample(suv);
                            return vec4(mrV.r, mrV.g, clamp(dTex.sample(suv).r.mul(10), 0, 1), 1);
                        })();
                    }
                    const depthTex = T3.convertToTexture(sceneDepth);
                    return Fn(() => {
                        const suv = T3.uv();
                        const sceneD = depthTex.sample(suv).r;
                        const isSurface = T3.step(sceneD, 0.9999);
                        const mr = sceneMR.sample(suv);
                        const metalness = mr.r;
                        const viewPos = T3.getViewPosition(suv, sceneD, u.projInv);
                        const worldPos = u.camWorld.mul(vec4(viewPos, 1)).xyz;
                        const camPos = u.camWorld.mul(vec4(0, 0, 0, 1)).xyz;
                        const viewDir = normalize(worldPos.sub(camPos));
                        const viewNormal = sceneNormal.sample(suv);
                        const worldNormal = normalize(u.camWorld.mul(vec4(viewNormal.xyz, 0)).xyz);
                        const reflDir = T3.reflect(viewDir, worldNormal);
                        // Exact coefficient used by Three r184 SSRNode. Its dot
                        // product is invariant under the view-to-world rotation.
                        const fresnelCoe = dot(viewDir, reflDir).add(1).div(2);
                        // Match SSRNode's ordering exactly: op begins as
                        // opacity * metalness, receives Fresnel, and is written
                        // into the sharp source before roughness mip filtering.
                        // Environment rays have no finite geometry-hit distance,
                        // so SSR's hit-distance attenuation is intentionally 1.
                        // The deferred reflection pipeline owns receiver PBR
                        // response in external mode. Emit same-ray environment
                        // radiance there; legacy callers retain the exact
                        // metalness * Fresnel weighting used before this mode.
                        const op = externalPbrResponse
                            ? float(ropts.gain ?? 1.0).toVar()
                            : float(ropts.gain ?? 1.0).mul(metalness).toVar();
                        if (!externalPbrResponse) op.mulAssign(fresnelCoe);
                        const reflRO = worldPos.add(worldNormal.mul(0.05));
                        const cloudCol = vec3(0).toVar();
                        // The horizon transition is metadata for the final
                        // reflection compositor. Keeping it in alpha prevents
                        // a post-process blur from spreading sky reflection
                        // across unrelated materials or silhouettes.
                        const skyVis = smoothstep(-0.10, 0.10, reflDir.y);
                        // Match SSR's authored receiver contract: skip only an
                        // exact zero-metal pixel. Metalness is already present
                        // in `op`; it must not be reapplied after mip filtering.
                        If(metalness.greaterThan(0.0).and(isSurface.greaterThan(0.5)), () => {
                            if (ropts.debug === 'flat') {         // bisect: no sky eval at all
                                cloudCol.assign(vec3(4, 0, 0).mul(op));
                            } else if (ropts.debug === 'nocloud') { // bisect: bg dome only
                                cloudCol.assign(bgBody(reflDir).rgb.mul(op));
                            } else {
                                // 1-pass march: denoise + roughness blur downstream
                                // clean the variance (multi-pass here would be waste)
                                // A screen-pixel hash is appropriate for the
                                // current visible frame, but a reflected world
                                // feature crosses pixels under camera motion and
                                // would reroll that one-sample offset. A fixed
                                // stratified midpoint makes the same ray evaluate
                                // deterministically with no temporal history.
                                const cld = underMist(cloudBody(reflDir, reflRO), reflDir, reflRO).toVar();
                                let bg = bgBody(reflDir).rgb;
                                // ringworld scenes: the arc is part of this
                                // world's sky — trace it into reflections
                                // (bg < ring < clouds, the on-screen stack)
                                const rw = sys._envRingworld;
                                if (rw && rw.map) {
                                    const rt = ringEnvTrace(reflDir, rw);
                                    bg = mix(bg, rt.col, rt.k);
                                }
                                // RAY-based sky visibility, not normal-based: the sky
                                // is world-space now, so occlusion is the SSR hit
                                // along this same ray (roof paints over sky in the
                                // compose). All that's left to gate here is "does the
                                // ray point at sky at all" — down-rays fade to 0 and
                                // SSR/ground takes them. (Replaces the engine's N·up
                                // gate, which cut a hard terminator at normal.y = 0.)
                                // gain: dome output is display-calibrated (donor 0.08
                                // scale) but the compose stacks AO on top —
                                // uncompensated, mirror metal reads several times
                                // darker than the sky it reflects
                                const liveEnvironment = ropts.deltaOnly === true
                                    ? cld.rgb.sub(bg.mul(cld.a))
                                    : bg.mul(float(1).sub(cld.a)).add(cld.rgb);
                                // EIDOVERSE PORT: this host's deferred compose
                                // (render_scene.mjs) gates cloud rgb only by SSR
                                // miss and never reads the alpha metadata — bake
                                // the ray-based horizon fade into rgb here (as
                                // the pre-port core did) so down-rays contribute
                                // nothing where SSR misses. Alpha still carries
                                // skyVis for compositors that consume it.
                                cloudCol.assign(liveEnvironment
                                    .mul(op).mul(skyVis));
                                // below-horizon fallback: baked-env sample
                                // along the same ray (SSR hits still override
                                // via the compositor's 1-ssrAlpha gate). The
                                // bake target stores rows Y-FLIPPED (see the
                                // bake fragment's inverse mapping) — flip v.
                                const envUV = equirectUV(reflDir);
                                cloudCol.addAssign(envFbNode.sample(
                                    vec2(envUV.x, float(1).sub(envUV.y))).rgb
                                    .mul(op).mul(float(1).sub(skyVis)));
                            }
                        });
                        return vec4(cloudCol, skyVis.mul(isSurface));
                    })();
                };
                const reflBlur = (cloudReflTex, sceneDepth, sceneNormal, sceneMR) => {
                    if (typeof T3.gaussianBlur !== 'function') return null;
                    const cloudTex = T3.convertToTexture(cloudReflTex);
                    // bilateral denoise (depth+normal aware) kills raymarch speckle
                    // within a surface while preserving silhouettes
                    const sharpInputTex = (typeof T3.denoise === 'function' && camera && ropts.denoise !== false)
                        ? T3.convertToTexture(T3.denoise(cloudTex, sceneDepth, sceneNormal, camera))
                        : cloudTex;
                    const lightBlur = T3.gaussianBlur(sharpInputTex, null, 2);
                    const heavyBlur = T3.gaussianBlur(sharpInputTex, null, 8);
                    return Fn(() => {
                        const suv = T3.uv();
                        const mr = sceneMR.sample(suv);
                        const rough = clamp(mr.g, 0, 1);
                        const r2 = rough.mul(rough);
                        const sharp = sharpInputTex.sample(suv).rgb;
                        // Legacy optional hook: if a caller enables it, retain
                        // the same roughness² shape and one linear metalness
                        // multiply as the production five-mip path.
                        const stage1 = mix(sharp, lightBlur.rgb, smoothstep(0.0, 0.25, r2));
                        const stage2 = mix(stage1, heavyBlur.rgb, smoothstep(0.25, 1.0, r2));
                        return vec4(externalPbrResponse ? stage2 : stage2.mul(mr.r), 1.0);
                    })();
                };
                sys._reflectionHook = reflHook;
                sys._reflectionBlurHook = ropts.blur !== false ? reflBlur : null;
                reflHook.selfGated = true;
                reflHook.externalPbrResponse = externalPbrResponse;
                globalThis._autoEnhanceCloudReflectHook = reflHook;
                // this hook gates by REFLECTION DIRECTION internally — tell the
                // engine to skip its blunt N·up multiply (kept for the old
                // screenspace effect, whose hook doesn't self-gate)
                if (ropts.blur !== false) {
                    globalThis._autoEnhanceCloudReflectBlurHook = reflBlur;
                } else {
                    // A previous registration may have installed a blur hook;
                    // it must not process this raw-radiance source implicitly.
                    globalThis._autoEnhanceCloudReflectBlurHook = null;
                }
                // standalone godrays effect can't see these clouds — trip its
                // mutual-exclusion sentinel (the sky carries its own shafts)
                globalThis._volumetricCloudsActive = true;
                console.log('[sky] cloud-reflect hooks registered — SSR prefilter metal/Fresnel + shared roughness mip response');
            },
            // Bake sky+clouds into an equirect environment returned to the
            // caller for per-material assignment. The browser branch never
            // writes scene.environment because that suppresses Basic-family
            // sky domes in Chrome.
            // domes are transparent, depthless, and G-buffer-excluded, so SSR
            // can NEVER hit them — env-IBL is how clouds reach reflections.
            // Re-call after meaningful TOD / weather changes.
            // bopts.ringworld = { centerY, radius, halfWidth, map, mask,
            // repeat } traces the ringworld band analytically into the bake so
            // reflections/env-IBL carry the arc.
            // bopts.strip = [i, n] draws only the i-th of n strips, so that a sharp panorama costs no frame much;
            // it is whole after the last one.
            async bakeEnv(renderer, bopts = {}) {
                const [strip, strips] = bopts.strip ?? [0, 1];
                if (sys.cachedCloudDisplay) await sys.cachedCloudDisplay.ensureReady();
                const { bake, target, W, H } = sys._openBake(renderer, bopts);
                const prev = renderer.getRenderTarget?.();
                bake.aim({ height: H });
                const clears = renderer.autoClear, from = Math.round(H * strip / strips);
                if (strips > 1) { target.scissorTest = true; target.scissor.set(0, from, W, Math.round(H * (strip + 1) / strips) - from); renderer.autoClear = false; }
                try {
                    renderer.setRenderTarget(target);
                    if (renderer.renderAsync) await renderer.renderAsync(bake.scene, bake.camera);
                    else renderer.render(bake.scene, bake.camera);
                } finally {
                    renderer.setRenderTarget(prev ?? null);
                    renderer.autoClear = clears;
                    if (strips > 1) { target.scissorTest = false; target.scissor.set(0, 0, W, H); }
                }
                target.texture.userData = target.texture.userData || {};
                target.texture.userData._pmremPreInit = true;
                // Reused render-target textures need an explicit PMREM version
                // bump or rough materials keep sampling the first bake forever.
                target.texture.needsPMREMUpdate = true;
                // hand the now-rendered bake to the reflection hook's
                // below-horizon fallback (it boots on a 1x1 placeholder)
                if (sys._envFbNode) sys._envFbNode.value = target.texture;
                // The realtime browser must not receive a global environment by
                // default: Chrome suppresses Basic-family sky domes once
                // scene.environment is set. Consumers that explicitly own a
                // scene-level environment can opt in with bopts.assign=true;
                // bopts.ifAbsent then respects an HDRI the scene already set.
                const assignEnv = bopts.assign ?? false;
                if (assignEnv && !(bopts.ifAbsent && scene.environment)) {
                    scene.environment = target.texture;
                    console.log(`[sky] env bake ${W}x${H} -> scene.environment (clouds reach reflections via env-IBL)`);
                } else {
                    console.log(`[sky] env bake ${W}x${H} ready for per-material reflection assignment`);
                }
                return target.texture;
            },
            /**
             * What bakeEnv needs before it draws for the first time: its picture, still empty, and its shader, the largest of
             * the sky. The driver may work on that while other shaders are written (renderer.overlapCompilations) and materials
             * are built with the empty picture. Returns the picture; bakeEnv with the same options fills it.
             */
            async prepareBake(renderer, bopts = {}) {
                await sys.cachedCloudDisplay?.compileAsync?.();
                const { bake, target } = sys._openBake(renderer, bopts), before = renderer.getRenderTarget?.() ?? null, mrt = renderer.getMRT?.() ?? null;
                try {
                    renderer.setMRT?.(null);
                    renderer.initRenderTarget?.(target);
                    renderer.setRenderTarget(target);
                    await renderer.compileAsync(bake.scene, bake.camera);
                } finally {
                    renderer.setMRT?.(mrt);
                    renderer.setRenderTarget(before);
                }
                return target.texture;
            },
            /** the picture and the material of bakeEnv, for the size and the kind of sky that are asked for */
            _openBake(renderer, bopts) {
                const W = bopts.width ?? 512, H = bopts.height ?? 256;
                // three's WebGPU backend redundantly re-creates RT textures that
                // a later pass samples ("Texture already initialized" throw) —
                // same idempotency patch the engine's env fallback installs
                // (that fallback is skipped once we set our own environment)
                try {
                    const tu = renderer.backend?.textureUtils;
                    if (tu && !tu._patchedForPMREM) {
                        const orig = tu.createTexture.bind(tu);
                        tu.createTexture = function (texture, options) {
                            try { if (this.backend.get(texture)?.initialized) return; } catch {}
                            return orig(texture, options);
                        };
                        tu._patchedForPMREM = true;
                    }
                } catch {}
                // re-bakes REUSE the target: a fresh RT texture bound mid-render
                // is what trips the redundant-createTexture throw, and callers
                // re-bake on TOD / weather changes (day cycle, scene segments)
                let target = sys._envTarget;
                if (!target) {
                    target = sys._ensureEnvTarget(W, H);
                } else if (target.width !== W || target.height !== H) {
                    // EIDOVERSE PORT: resize IN PLACE — the reflection hook's
                    // env-fallback node captured this texture object; a
                    // dispose/recreate would leave it sampling a dead texture.
                    target.setSize(W, H);
                }
                const rw = bopts.ringworld;
                if (rw) sys._envRingworld = rw;   // the reflection hook traces the same band (built post-setup, after this bake)
                if (rw && rw.halfWidth) uBandHalf.value = rw.halfWidth;
                if (rw && rw.localHalf) uLocalHalf.value = rw.localHalf;
                // (deliberately NOT adopting rw.centerY for the deck — the
                // bake's 4940 convention is not the mesh axis; sensor-proven)
                // The bake material/scene are CACHED across re-bakes: building
                // a fresh node graph per bake recompiled the entire volumetric
                // march pipeline every refresh interval — a main-thread freeze
                // on every weather/cloud reflection update. Everything the
                // graph reads at render time is uniform-driven; only the
                // baked-in branches below participate in the cache key.
                // Cloud presets are uniform state, never shader variants. A
                // clear -> cloudy switch previously discarded this very large
                // graph and synchronously compiled it again during play.
                // cloudBody already skips its volume at zero density.
                const cloudsOn = bopts.includeClouds !== false;
                const bakeKey = `c${cloudsOn ? 1 : 0}|cached${!!sys.cachedCloudDisplay}`;
                let bake = sys._envBake;
                if (!bake || bake.key !== bakeKey || bake.rw !== (rw ?? null)) {
                    bake?.dispose();
                    const bakeMat = new T3.NodeMaterial();
                    // (the size of a pixel, and the axes of a square picture; ahead.w: 1 for such a picture, 0 for the panorama)
                    const pixel = uniform(Math.PI / H), right = uniform(new T3.Vector3(1, 0, 0)), up = uniform(new T3.Vector3(0, 1, 0)), ahead = uniform(new T3.Vector4(0, 0, -1, 0));
                    // (bodies between sky and clouds that a host has drawn through the same camera: a ring, a moon; x how much of them, y: air in front of them)
                    const none = new T3.DataTexture(new Uint8Array(4), 1, 1), bodies = T3.texture(none, T3.screenUV), share = uniform(new T3.Vector2(0, 0));
                    none.needsUpdate = true; bodies.updateMatrix = false;
                    bakeMat.fragmentNode = Fn(() => {
                        const suv = T3.uv();
                        const lon = suv.x.sub(0.5).mul(Math.PI * 2);
                        const lat = float(0.5).sub(suv.y).mul(Math.PI);
                        const cl = cos(lat);
                        // Exact inverse of Three r184's equirectUV() after its
                        // mandatory render-target Y flip. The previous donor axes
                        // transformed reflected directions as (x,y,z)->(z,-y,x):
                        // the sun/ring were quarter-turned and vertically inverted
                        // on metals while the live reflection hook stayed correct.
                        const around = vec3(cl.mul(cos(lon)), sin(lat), cl.mul(sin(lon)));
                        const square = ahead.xyz.add(right.mul(suv.x.mul(2).sub(1))).add(up.mul(suv.y.mul(2).sub(1)));
                        const dir = normalize(mix(around, square, ahead.w)).toVar();
                        // (the sky over the viewer, not over the middle of the world: a storm may stand over one of them only)
                        const org = u.camWorld.mul(vec4(0, 0, 0, 1)).xyz.toVar();
                        let bg = bgBody(dir).rgb;
                        if (rw && rw.map) {
                            const rt = ringEnvTrace(dir, rw);
                            bg = mix(bg, rt.col, rt.k.mul(share.x.greaterThan(0).select(0, 1)));
                        }
                        const body = bodies.toVar(), air = body.a.mul(share.x).toVar();
                        bg = bg.mul(air.oneMinus()).add(body.rgb.mul(share.x)).add(skyGradient(dir).mul(air).mul(share.y));
                        // a panorama holds no ice once the host draws it apart: lay it behind, or reflections would miss it
                        const withIce = (front) => { const f = vec4(front).toVar(); return f.add(iceAlone(dir, org).mul(u.iceInDome.oneMinus()).mul(f.a.oneMinus())); };
                        const cloud = !cloudsOn
                            ? vec4(0, 0, 0, 0)
                            : sys.cachedCloudDisplay
                            ? withIce(sys.cachedCloudDisplay.sample(dir,sys.cachedCloudDisplay.originNode,false))
                            // Do not freeze a millisecond lightning pulse into the
                            // PMREM for an entire refresh interval. The visible
                            // cloud layer and bounded scene PointLight still flash;
                            // the persistent environment contains storm ambient.
                            : cloudBody(dir, org, {
                                pixel, flash: float(0), steps: 64, part: 'all',      // (fewer run out in front of a coming storm)
                            });
                        const cld = underMist(cloud, dir, org).toVar();
                        // premultiplied cloud over sky; below the horizon fade to a
                        // ground-bounce tone so floor reflections aren't sky-bright
                        const belowHorizon = float(1).sub(
                            smoothstep(-0.35, 0.0, dir.y),
                        );
                        const round = bg.mul(float(1).sub(cld.a)).add(cld.rgb)
                            .mul(mix(float(1), float(0.45), belowHorizon));
                        // What stands upright is lit by the land for half its light: hardly any under a storm, most of it over
                        // snow. (The sky's own foot shone from below in every weather, and walls glowed in the darkest storm.)
                        return vec4(mix(round, u.landGlow.xyz, smoothstep(-0.04, 0.02, dir.y).oneMinus().mul(u.landGlow.w)), 1);
                    })();
                    const bakeScene = new T3.Scene();
                    const bakeCam = new T3.OrthographicCamera(-1, 1, 1, -1, 0, 1);
                    const bakeGeo = new T3.PlaneGeometry(2, 2);
                    bakeScene.add(new T3.Mesh(bakeGeo, bakeMat));
                    bake = {
                        key: bakeKey,
                        rw: rw ?? null,
                        scene: bakeScene,
                        camera: bakeCam,
                        /** The panorama, `height` pixels high; or the square picture that `view` sees, `side` pixels wide. */
                        aim({ height = 1, view = null, side = 1, behindClouds = null, shown = 1, air = false }) {
                            ahead.value.w = view ? 1 : 0;
                            bodies.value = behindClouds ?? none; share.value.set(behindClouds ? shown : 0, air ? 1 : 0);
                            pixel.value = view ? 2 * Math.tan(view.fov * Math.PI / 360) / side : Math.PI / height;
                            if (!view) return;
                            const m = view.matrixWorld.elements, wide = Math.tan(view.fov * Math.PI / 360);
                            right.value.set(m[0], m[1], m[2]).multiplyScalar(wide);
                            up.value.set(m[4], m[5], m[6]).multiplyScalar(wide);
                            ahead.value.set(-m[8], -m[9], -m[10], 1);
                        },
                        dispose() {
                            bakeMat.dispose();
                            bakeGeo.dispose();
                            none.dispose();
                        },
                    };
                    sys._envBake = bake;
                }
                return { bake, target, W, H };
            },
            /**
             * The light of bakeEnv through a camera with a square picture, one side of a cube for example: the crisp sky
             * behind a mirror's own surroundings. target: square, half floats, without depth; so it draws with the
             * pipeline that bakeEnv has built. Returns false while there has been no bakeEnv yet.
             * bodies: { behindClouds, shown, air }: a picture of what sky.depthLayers holds, through the same camera, with
             * premultiplied alpha; how much of it is shown; whether the light of the air stands in front of it.
             */
            bakeView(renderer, target, camera, bodies = {}) {
                const bake = sys._envBake;
                if (!bake) return false;
                const before = renderer.getRenderTarget?.() ?? null, face = renderer.getActiveCubeFace?.() ?? 0, mrt = renderer.getMRT?.() ?? null;
                bake.aim({ view: camera, side: target.width, ...bodies });
                try {
                    renderer.setMRT?.(null);
                    renderer.setRenderTarget(target);
                    renderer.render(bake.scene, bake.camera);
                } finally {
                    renderer.setMRT?.(mrt);
                    renderer.setRenderTarget(before, face);
                }
                return true;
            },
            /** Lowest and highest point any low cloud reaches now. The weather calls it again once it has moved a storm line or a tornado. */
            fitLayer() {
                u.heapTall.value = heapTall();
                const ahead = patternDrift.shifts(u.cloudDisplacement.value, u.iceWay.value, scales());
                for (const name of ['map', 'cell', 'lump', 'ice']) u[name + 'Shift'].value.set(...ahead[name]);
                const f = cloudVolume.funnel.uniforms, front = u.front.value.w > 0.001;
                // The far rain ends below the weather's own clouds. (A storm line, a funnel and its wall cloud hang
                // lower, but the rain all around does not end there; that of a tornado falls from the base of its storm.)
                const under = u.cloudStart.value - u.relief.value * (0.5 + 0.3 * u.rollK.value) - 60 - u.scudK.value * 160;
                u.rainTop.value = under + (u.cloudStart.value - under) * f.storm.value.w;
                u.cloudFloor.value = Math.min(under - Math.max(0, f.wall.value - u.scudK.value) * 160 - f.drop.value * f.wall.value,
                    front ? u.frontBase.value - 260 : Infinity,
                    f.strength.value > 0.001 ? f.foot.value.y + f.height.value - f.handover.value - 20 : Infinity);
                // Cumulus end at 1.3 of their layer's depth; a deck may be twice as deep as its number says.
                const deck = 1 - u.cellK.value;
                u.cloudTop.value = Math.max(u.cloudStart.value + u.cloudHeight.value * (1.45 + 0.6 * deck) + u.relief.value * 0.5 + 100 * deck,
                    front ? u.frontTop.value * 1.2 : 0);
                if (RING_R) {
                    // the same in the ring's smaller measure
                    const hangs = Math.max(u.relief.value * (0.5 + 0.3 * u.rollK.value) + 60 + Math.max(u.scudK.value, f.wall.value) * 160,
                        front ? u.cloudStart.value - u.frontBase.value + 260 : 0) * UNIT;
                    uSlabHi.value = Math.max(RING_SLAB_HI, front ? RING_BASE + u.frontTop.value * 1.2 * UNIT : 0);
                    uSlabLo.value = Math.min(RING_SLAB_LO, RING_BASE - hangs - f.drop.value * f.wall.value,
                        f.strength.value > 0.001 ? f.foot.value.y + f.height.value - f.handover.value - 20 : Infinity);
                }
            },
            update(t, camera) {
                const finiteT = Number.isFinite(t) ? t : 0, back = Math.min(0, finiteT - u.time.value);
                u.time.value = finiteT;
                u.cloudDisplacement.value.copy(cloudMotion.update(finiteT,u.skyWind.value));
                patternDrift.advance(finiteT, u.cloudDisplacement.value, layIce(), scales());
                sys.fitLayer();
                if (sys._cloudTransition) {
                    const transition = sys._cloudTransition;
                    if (transition.t0 === null) transition.t0 = finiteT;
                    else transition.t0 += back;     // a clock that jumps back does not undo it
                    const raw = Math.max(0, Math.min(
                        1,
                        (finiteT - transition.t0) / transition.duration,
                    ));
                    const eased = raw * raw * (3 - 2 * raw);
                    applyCloudState(transition.from, transition.to, eased);
                    // Tint is a preset vector, while radiance also depends on
                    // the current TOD palette. Recompute instead of lerping a
                    // stale RGB captured before a time-of-day change.
                    cloudTransitionInfo.elapsedSeconds = Math.max(0, finiteT - transition.t0);
                    cloudTransitionInfo.rawProgress = raw;
                    cloudTransitionInfo.easedProgress = eased;
                    if (raw >= 1) {
                        state.preset = transition.toPreset;
                        cloudDome.visible = transition.toVisible;
                        sys._cloudTransition = null;
                        cloudTransitionInfo.active = false;
                            }
                }
                if (camera) {
                    camera.updateMatrixWorld();
                    u.projInv.value.copy(camera.projectionMatrixInverse);
                    u.tanHalfFov.value = Math.abs(camera.projectionMatrixInverse.elements[5]);
                    u.starAir.value.set(0.092, 0.147, 0.258).multiplyScalar(Math.exp(-Math.max(0, camera.matrixWorld.elements[13]) / 8000));      // (high up there is less of it)
                    u.camWorld.value.copy(camera.matrixWorld);
                    bgDome.position.set(camera.position.x, 0, camera.position.z);
                    cloudDome.position.set(camera.position.x, 0, camera.position.z);
                }
            },
            /** Frees what the domes hold on the graphics card once the sky is gone; again after a compile that outlived it. */
            releaseDomes() {
                if (!disposed) return;
                cloudDome.geometry.dispose();
                bgDome.geometry.dispose();
                cloudMat.dispose();
                bgMat.dispose();
                noiseTex.dispose();
                weatherTex.dispose();
                noClearWay.dispose();
                if (ownsCirrusTexture) cirrusTex.dispose();
            },
            dispose() {
                if (disposed) return;
                disposed = true;
                sys.cachedCloudDisplay?.dispose();
                sys.setCachedCloudDisplay(null);
                if (globalThis._autoEnhanceCloudReflectHook === sys._reflectionHook) {
                    globalThis._autoEnhanceCloudReflectHook = null;
                }
                if (sys._reflectionBlurHook
                    && globalThis._autoEnhanceCloudReflectBlurHook === sys._reflectionBlurHook) {
                    globalThis._autoEnhanceCloudReflectBlurHook = null;
                }
                sys._reflectionHook = null;
                sys._reflectionBlurHook = null;
                if (sys._envFbNode) sys._envFbNode.value = null;
                sys._envFbNode = null;
                sys._envFbPlaceholder?.dispose?.();
                sys._envFbPlaceholder = null;
                sys._cloudTransition = null;
                cloudTransitionInfo.active = false;
                for (const material of [...cloudShadowRoots.keys()]) letGo({ target: material });
                sys._solarOcclusion = null;
                cloudShadowMap.dispose();
                scene.remove(bgDome, cloudDome);
                sys.releaseDomes();
                sys._envTarget?.dispose?.();
                sys._envTarget = null;
                sys._envBake?.dispose();
                sys._envBake = null;
                sys._envRingworld = null;
            },
        };
        cloudShadowMap = makeCloudShadowMap(T3, {
            transmittance: (p, pixel) => sys.tslCloudTransmittance(p, pixel),
            lightDirection: u.cloudLightDir, time: u.time, displacement: u.cloudDisplacement,
            resolution: opts.cloudShadowResolution ?? 384,
            extent: opts.cloudShadowExtent ?? 6144,
            // the country beyond, out to where the haze takes over
            farExtent: opts.cloudShadowFarExtent ?? (RING_R ? 12288 : 24576),
            // The disc of the sun, or of a giant star or a planet at night, seen from the
            // distance of the clouds; and some light that leaks around their edges.
            softness: () => {
                const star = SRC_R_DEG * Math.PI / 180 || sys._celestialModule?.angularRadius || 0.0047, planet = (opts.moonAngularDeg ?? 1.6) * Math.PI / 180;
                const up = RING_R ? RING_BASE + RING_THICK * 0.35 : u.cloudStart.value + u.cloudHeight.value * 0.35;
                return 12 + Math.tan(star + (planet - star) * u.moonLightK.value) * Math.min(up / Math.max(0.08, u.cloudLightDir.value.y), 12000);
            },
            verticalSpan: opts.cloudShadowVerticalSpan ?? 1024,
            refreshSeconds: opts.cloudShadowRefreshSeconds ?? .1,
        });
        sys.cloudShadowInfo.map = cloudShadowMap.stats;
        sys.cloudShadowMap = cloudShadowMap;
        sys.setClouds(opts.clouds ?? 'cumulus');
        sys.setTime(opts.hours ?? 12);
        return sys;
    };
    console.log('[sky_system] makeSkySystem ready — world-space cloud dome + celestial layer (sun disc, NASA moon w/ phases, Tycho stars), TOD palette, cloud presets');
})();
