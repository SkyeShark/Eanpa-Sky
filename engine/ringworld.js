// The inside of a ringworld: land and sea on a band that rises behind the local scene and
// closes overhead, the rims that hold its air, and the clouds over its far side.
//
//   const ring = await globalThis.makeRingworld({ textures, opts });
//   scene.add(ring.group);
//   ring.bindWeather(weather, sky);          // before the first picture: its sun, its planet, its air
//   ring.update(t); await ring.prepareFrame(renderer);          // every frame
//
// textures (src/ring_relief.js loads them; the pictures repeat `repeat` times around the ring):
//   ground   r plants, g tone of the ground, b height of the land or depth of the water, a cover of water
//   relief   r, g slopes around and across the band, b openness to the sky, a settlements
//   tile     a small tile that joins on all sides: r, g slopes of waves, b gusts on the water, a billows of clouds
//   heights  the same land for the triangles, as half floats
//   panels   the solar panels on the inner side of the rims
//
// opts, all optional: settlementLights (1; 0 turns the lights of the towns off, also later by ring.settlementLights),
//   climates (a list like CLIMATES below), bandSunIntensity, bandShineIntensity and planetShineColor (light of the planet
//   on the night side), nightLevel (light of the ring's own day side there), terrainHeightMeters, geometryRelief, bandNormalScale
//   (relief of the land), localReliefBlend ([from, to] metres along the ring over which it rises beside the viewer), waves,
//   ringClouds, cloudHeight, cloudAtlas, panelTile, inscatterEnabled and footVeil (false for a camera outside of the air),
//   fogWall, fogWallRadius and hazeNightLevel (the veil at the edge of the scene)
//
// Every place of the ring has its own hour. While it is noon here, the arc overhead has night,
// and at midnight the far arc shines in full daylight. So the band is not lit by the lights of the
// scene, which belong to the viewer's place and hour: its materials work out sun, skylight, the
// light of the planet and that of the ring's own day side for each point, and lay the air of the
// viewer over the result.
import { makeRingTerrainGeometry, makeRingRimGeometry } from './ring_terrain_geometry.js';
import { makeRingCloudField } from './ring_cloud_field.js';
import { ringSolarVisibility, ringSolarVisibilityNode } from './ring_eclipse.js';

(function () {
    const T3 = globalThis.THREE;

    /** The climates around the ring, by place (turns from the viewer, positive toward +z) and reach. */
    const CLIMATES = [
        { at: 0, reach: 0.062, dry: 1.0, cold: -0.10 },       // the dry country the viewer stands in
        { at: 0.185, reach: 0.060, dry: 0, cold: 0.62 },      // a northern land with ice on its ranges
        { at: -0.335, reach: 0.045, dry: 0.75, cold: 0 },
        { at: 0.5, reach: 0.070, dry: 0.85, cold: 0 },        // deserts overhead
    ];
    const MILD = { dry: 0, cold: 0.16 };

    globalThis.makeRingworld = async function ({ textures = {}, opts = {} } = {}) {
        const { Fn, texture, uv, uniform, vec2, vec3, vec4, float, mix, smoothstep, clamp, min, max, dot, normalize, length, exp, pow, sqrt, abs, fract, reflect,
            positionWorld, cameraPosition, normalWorld } = T3;
        const RADIUS = 5000, HALF = 483, V = (x, y, z) => new T3.Vector3(x, y, z);

        // ---- what changes from frame to frame
        const uSunDir = uniform(V(0, 1, 0));                    // the true sun, also below the viewer's horizon
        const uPlanetDir = uniform(V(0, 1, 0));                 // the companion planet
        const uCenter = uniform(V(0, 4940, 0));                 // a point on the axis, in the world
        const uNoon = uniform(V(0, RADIUS, 0));                 // from there to the place where it is noon now
        const uSunLight = uniform(V(1, 1, 1));                  // a high sun on level ground, over pi
        const uPlanetLight = uniform(V(1, 1, 1));               // the same for the planet
        const uArcLight = uniform(0);                           // light of the ring's day side on its night side
        const uHaze = uniform(new T3.Color(0.55, 0.62, 0.72));  // the viewer's horizon, for the veil around the scene
        const uClear = uniform(1);                              // how clear the air of the scene is, as far as the edge of its land
        const uUnder = uniform(V(1, 1, 1));                     // what the weather leaves around the viewer: of the sun, of skylight, of open sky
        const uLamps = uniform(1);                              // lights of the settlements
        const uNight = uniform(0);                              // 1 while the viewer has night
        const uClock = uniform(0);
        const planetColor = Array.isArray(opts.planetShineColor) && opts.planetShineColor.length === 3 ? opts.planetShineColor : [1.00, 0.92, 0.82];
        const HAZE_NIGHT = Number(opts.hazeNightLevel ?? 0.055), brightest = Math.max(...planetColor, 1e-4);
        const square = (x) => x.mul(x);
        let lamps = Math.max(0, Number(opts.settlementLights ?? 1));

        // ---- light and air, the same for land, water, rims and far clouds ----

        /** The sun over a place: `up` is that place's own zenith. */
        const sunOver = (up) => {
            const high = dot(up, uSunDir).toVar();
            // How many times more air than overhead lies before a low sun: it loses its blue first, then its green.
            const more = float(1).div(max(high, 0).add(0.052)).sub(0.95), gold = exp(square(high.sub(0.10).div(0.12)).negate()).mul(0.7).add(1);
            return { high,         // (a camera set for the golden hour is a little more open)
                light: exp(vec3(0.024, 0.072, 0.170).mul(more).negate()).mul(smoothstep(-0.014, 0.05, high)).mul(gold).mul(uSunLight).toVar(),
                day: smoothstep(-0.12, 0.27, high).toVar() };
        };
        /** Light of the open sky over a place, over pi: blue by day, rose for a while around sunset. */
        const skyOver = ({ high, day }) => vec3(0.088, 0.135, 0.215).mul(day)
            .add(vec3(0.060, 0.030, 0.032).mul(exp(square(high.sub(0.03).div(0.10)).negate())));
        /** The night has two lamps: the planet, a third of the sky wide, and the arc on which it is day. */
        const nightLight = (p, up, normal, day) => {
            const planet = clamp(dot(normal, uPlanetDir).add(0.28).div(1.28), 0, 1).mul(smoothstep(-0.28, 0.30, dot(up, uPlanetDir)));
            const arc = dot(normal, normalize(uNoon.sub(p))).mul(0.72).add(0.28).max(0).mul(uArcLight);
            return uPlanetLight.mul(planet).add(vec3(0.72, 0.86, 1.0).mul(arc)).mul(day.oneMinus());
        };
        // The clear air between the viewer and the band: what it takes from the light on its way, and what it
        // adds. That air hangs over the viewer, whatever hour it is over there. All of it together shines as
        // the sky does in that direction, so a part of it adds that share of the sky's light: the band can
        // never stand before the sky as a black strip.
        const AIR = vec3(0.000026, 0.000041, 0.000070), THICK = 8000;       // what a metre takes at the ground, and its height
        const skyBehind = (view) => {
            const sky = sys._sky;
            if (!sky?.tslSkyGradient) return vec3(uHaze);
            return sky.tslSkyGradient(view).mul(sky.uniforms.solarSkyVisibility);
        };
        const FOOT = Math.sin(7 * Math.PI / 180);
        const airBefore = (P) => {
            const way = P.sub(cameraPosition).toVar(), far = length(way).toVar(), view = way.div(far).toVar(), rise = max(view.y, 0.00001).toVar();
            const climb = rise.mul(far).div(THICK), through = mix(far, exp(climb.negate()).oneMinus().mul(THICK).div(rise), smoothstep(0.001, 0.005, climb)).toVar();
            // (Mist and rain are laid over the band by the sky's own dome of clouds, which stands before it.)
            const clear = exp(AIR.mul(through).negate()).toVar(), whole = exp(AIR.mul(min(float(THICK).div(rise), 3e5)).negate());
            const behind = skyBehind(view).toVar(), veil = opts.inscatterEnabled === false ? vec3(0) : behind.mul(clear.oneMinus().div(whole.oneMinus())).toVar();
            // Its foot stands behind the last hills of the scene and comes out of the haze like them.
            const foot = opts.footVeil === false ? float(0) : smoothstep(0, FOOT, view.y).oneMinus().mul(smoothstep(300, 800, far));
            return { view, far, before: (light) => mix(light.mul(clear).add(veil), behind, foot) };
        };

        // ---- far clouds: one atlas for the visible sheet and its shadows
        const cloudH = opts.cloudHeight ?? 280, SHEET = RADIUS - cloudH;
        const cu = {
            cover: uniform(0.45), grey: uniform(0), dens: uniform(1), displacement: uniform(new T3.Vector2()),
        };
        const cloudField = makeRingCloudField(T3, cu, uClock, opts.cloudAtlas);
        const uSheet = uniform(V(0, 4940, 0));                  // the axis of the sheet, in the world
        const cloudShadowStrength = uniform(1);
        const tile = textures.tile ?? null, billow = (at, turns, wide) => tile ? texture(tile, at.sub(cu.displacement).mul(vec2(turns, wide))).a : float(0.58);
        /** The billows of the far clouds, 0..1: the tile at two sizes that never meet again, or the larger alone. */
        const billowsAt = (at, both = true) => both ? billow(at, 41, 1.31).mul(0.62).add(billow(at.add(vec2(0.0031, 0.37)), 97, 3.17).mul(0.38)) : billow(at, 41, 1.31);
        /** The far clouds at a place of their sheet: the atlas has their broad shapes. x: cover, y: how thick they are, z: billows */
        const cloudsAt = (at, both = true) => {
            const billows = billowsAt(at, both).toVar(), deep = cloudField.sample(at).y.add(cu.cover.mul(0.62)).sub(1.16).add(billows.sub(0.59).mul(0.55)).toVar();
            const inside = min(at.y, at.y.oneMinus()).add(billows.sub(0.55).mul(0.12)), thick = smoothstep(0, 0.40, deep).toVar();
            return vec3(smoothstep(0, 0.13, deep).mul(thick.mul(0.42).add(0.53)).mul(min(cu.dens, 1)).mul(smoothstep(0.005, 0.09, inside)), thick, billows);
        };
        /** How much sunlight the clouds let through to a place. `turn`: where the sheet's picture has that place, without a jump anywhere. */
        const belowClouds = (P, far, turn) => {
            const p = P.sub(uSheet).toVar(), a = max(dot(uSunDir.yz, uSunDir.yz), 0.000001), q = dot(p.yz, uSunDir.yz).toVar();
            const depth = q.mul(q).sub(a.mul(dot(p.yz, p.yz).sub(SHEET * SHEET))).toVar();
            const way = q.negate().sub(sqrt(max(depth, 0))).div(a).toVar(), hit = p.add(uSunDir.mul(way)).toVar();
            const ahead = T3.atan(p.z.mul(hit.y).sub(p.y.mul(hit.z)), dot(p.yz, hit.yz)), at = vec2(turn.add(ahead.div(Math.PI * 2)), hit.x.div(940).add(0.5)).toVar();
            const slant = max(abs(dot(normalize(hit.yz), uSunDir.yz)), 0.12);
            const over = depth.greaterThan(0).and(way.greaterThan(0)).and(at.y.greaterThan(0)).and(at.y.lessThan(1));
            const open = pow(max(cloudsAt(at, false).x.mul(0.9).oneMinus(), 0.001), float(1).div(slant));
            const sheet = mix(float(1), open, over.select(smoothstep(3500, 7000, far), float(0)).mul(cloudShadowStrength));
            // Close by the band lies below the same clouds as the scene.
            const local = sys._sky?.tslCloudShadow?.(P) ?? float(1);
            return sheet.mul(mix(local, float(1), smoothstep(2500, 5000, far)));
        };
        /** Under a closed deck the land around the viewer has less light, the far arc keeps its own. */
        const weatherAt = (far) => mix(uUnder, vec3(1), smoothstep(2500, 6500, far));
        /** What the weather makes of the light of the sky, and of its mirror image in the sea: less, and as grey as the clouds that hide it. */
        const weathered = (light, weather) => mix(vec3(0.96, 1.0, 1.06).mul(dot(light, vec3(0.2126, 0.7152, 0.0722))), light, weather.z).mul(weather.y);

        // ---- land and water ----
        const repeat = Number(textures.repeat ?? 3), relief = Number(opts.bandNormalScale ?? 1), blend = opts.localReliefBlend ?? [0, 0];
        const geometry = makeRingTerrainGeometry(T3, null, textures.heights, {
            radius: RADIUS, halfWidth: HALF, repeat, localReliefBlend: blend,
            heightMeters: opts.geometryRelief === false ? 0 : opts.terrainHeightMeters ?? 85,
        });
        const SHORE = 0.35;                                     // in ground.b: water below, land above
        /** dryness and cold at a place, `turn`: turns from the viewer */
        const climateAt = (turn) => {
            let dry = float(MILD.dry), cold = float(MILD.cold);
            for (const c of opts.climates ?? CLIMATES) {
                const off = abs(turn.sub(c.at)).toVar(), near = exp(square(min(off, off.oneMinus()).div(c.reach)).negate()).toVar();
                dry = dry.add(near.mul(c.dry)); cold = cold.add(near.mul(c.cold));
            }
            return { dry, cold };
        };
        /** Sunlight, or that of the planet, off water whose small waves lean every way: a broad soft patch. `rough`: the spread of the slopes. */
        const glint = (normal, view, light, rough) => {
            const half = normalize(light.sub(view)).toVar(), a2 = square(rough), nh = max(dot(normal, half), 0), d = square(nh).mul(a2.sub(1)).add(1);
            const mirror = pow(max(dot(half, view).add(1), 0), 5).mul(0.98).add(0.02);
            return a2.div(square(d)).mul(mirror).mul(0.25).div(max(dot(normal, view).negate(), 0.12));
        };
        const bandMat = new T3.MeshBasicNodeMaterial({ fog: false });
        bandMat.name = 'ring land';
        const waves = opts.waves === false ? null : tile;
        bandMat.colorNode = Fn(() => {
            const P = positionWorld.toVar(), p = P.sub(uCenter).toVar(), up = normalize(vec3(0, p.y.negate(), p.z.negate())).toVar();
            const around = vec3(0, up.z.negate(), up.y).toVar(), place = uv(), at = vec2(place.x.mul(repeat), place.y).toVar();
            const ground = texture(textures.ground, at).toVar(), shape = texture(textures.relief, at).toVar();
            const air = airBefore(P), { view, far } = air, sun = sunOver(up), { high, day } = sun;

            // ---- the lie of the land
            const height = pow(clamp(ground.b.sub(SHORE).div(1 - SHORE), 0, 1), 1 / 0.7).toVar(), cover = ground.a, open = shape.b;
            const settled = blend[1] > blend[0] ? smoothstep(blend[0], blend[1], abs(place.x).mul(Math.PI * 2 * RADIUS)) : float(1);
            const slope = shape.rg.mul(2).sub(1).mul(relief).mul(settled).toVar(), level = sqrt(max(dot(slope, slope).oneMinus(), 0.05)).toVar();
            const steep = length(slope).div(level).toVar();
            // (Under a high sun relief is hard to see from afar: it is drawn steeper then.)
            const drawn = slope.mul(smoothstep(0.25, 0.95, high).mul(0.8).add(1.1)).toVar();
            const normal = normalize(up.mul(level).sub(around.mul(drawn.x)).sub(vec3(drawn.y, 0, 0))).toVar();

            // ---- what grows on it, by climate
            const climate = climateAt(place.x), tone = ground.g, dry = clamp(climate.dry.add(tone.sub(0.5).mul(0.25)), 0, 1).toVar();
            const green = clamp(ground.r.sub(dry.mul(ground.r.mul(-0.30).add(0.80))).add(tone.sub(0.5).mul(0.22)), 0, 1).toVar();
            const land = mix(mix(vec3(0.10, 0.076, 0.055), vec3(0.17, 0.118, 0.075), smoothstep(0.25, 0.7, tone)),
                mix(vec3(0.33, 0.150, 0.075), vec3(0.46, 0.30, 0.165), smoothstep(0.25, 0.75, tone)), dry).toVar();
            land.assign(mix(land, vec3(0.225, 0.196, 0.082), smoothstep(0.08, 0.32, green)));
            land.assign(mix(land, vec3(0.082, 0.138, 0.034), smoothstep(0.30, 0.56, green)));
            land.assign(mix(land, vec3(0.024, 0.056, 0.021), smoothstep(0.52, 0.80, green)));
            const bare = smoothstep(0.50, 0.72, steep).mul(smoothstep(0.3, 0.6, green).mul(-0.75).add(1)).add(smoothstep(0.56, 0.80, height).mul(0.85));
            land.assign(mix(land, mix(vec3(0.092, 0.088, 0.084), vec3(0.205, 0.185, 0.160), tone), clamp(bare, 0, 1).mul(dry.mul(-0.4).add(1))));
            const beach = smoothstep(0.002, 0.034, height).oneMinus().mul(smoothstep(0.2, 0.5, steep).oneMinus()).mul(smoothstep(0.35, 0.8, tone));
            land.assign(mix(land, vec3(0.50, 0.43, 0.30), beach.mul(0.8)));
            land.assign(mix(vec3(dot(land, vec3(0.2126, 0.7152, 0.0722))), land, 1.12).max(0).mul(tone.mul(0.44).add(0.78)));
            const line = climate.cold.mul(-0.50).add(dry.mul(0.6)).add(0.60).toVar();
            const snow = smoothstep(line.sub(0.05), line.add(0.07), height.add(tone.sub(0.5).mul(0.20)).sub(smoothstep(0.45, 0.75, steep).mul(0.14)));
            land.assign(mix(land, vec3(0.80, 0.84, 0.90), snow));

            // ---- its light
            const weather = weatherAt(far).toVar(), eclipse = ringSolarVisibilityNode(T3, P, uSunDir, { center: uCenter });
            const shadow = belowClouds(P, far, place.x.sub(0.25)).mul(eclipse).toVar(), sunlight = sun.light.mul(shadow).mul(weather.x).toVar();
            const skylight = weathered(skyOver(sun), weather).mul(shadow.mul(0.4).add(0.6)).toVar();
            // A low sun does not reach into the valleys.
            const lit = max(dot(normal, uSunDir), 0).mul(smoothstep(0, 1, high.mul(2.6).add(open.mul(1.5)).sub(0.55))).mul(smoothstep(0.35, 1, open).mul(0.45).add(0.55));
            const light = land.mul(sunlight.mul(lit).add(skylight.add(nightLight(p, up, normal, day)).mul(open))).toVar();

            // ---- water
            const depth = clamp(ground.b.div(SHORE), 0, 1).oneMinus(), inland = smoothstep(SHORE + 0.004, SHORE + 0.05, ground.b);
            const murk = mix(vec3(0.0035, 0.018, 0.050), vec3(0.030, 0.070, 0.050), smoothstep(0.12, 0.8, ground.r));
            const bottom = mix(vec3(0.045, 0.070, 0.050), vec3(0.56, 0.56, 0.43), smoothstep(0.15, 0.8, tone));
            const seen = exp(vec3(0.60, 0.115, 0.085).mul(square(depth).mul(39).add(0.3)).negate());      // light that comes back from the bottom
            const body = mix(mix(murk, bottom, seen), vec3(0.010, 0.032, 0.044), inland);
            let surface = up, wind = float(0.5);
            if (waves) {
                const small = texture(waves, at.mul(vec2(116, 10.7)).add(vec2(uClock.mul(0.009), uClock.mul(0.004))));
                const lean = small.rg.sub(0.5).mul(smoothstep(300, 1500, far).oneMinus().mul(0.30));      // (from afar no wave is seen, only what they do to the light)
                surface = normalize(up.sub(around.mul(lean.x)).sub(vec3(lean.y, 0, 0))).toVar();
                wind = texture(waves, at.mul(vec2(7, 0.65)).sub(vec2(uClock.mul(0.0008), uClock.mul(0.0004)))).b;
            }
            const rough = clamp(tone.sub(0.5).mul(0.035).add(wind.mul(0.08)).add(0.078), 0.05, 0.3).toVar();
            const facing = dot(surface, view).add(1).clamp(0, 1), mirror = pow(facing, 5).mul(0.98).add(0.02);
            // (what it mirrors is its own sky: by day blue with a pale foot, by night nearly dark)
            const mirrored = mix(vec3(0.075, 0.175, 0.420), vec3(0.42, 0.55, 0.70), square(facing)).mul(day).mul(0.6).add(vec3(0.010, 0.015, 0.030));
            const water = body.mul(sunlight.mul(max(high, 0)).add(skylight).add(nightLight(p, up, up, day)))
                .add(weathered(mirrored, weather).mul(mirror))
                .add(sunlight.mul(glint(surface, view, uSunDir, rough)).mul(0.78))
                .add(uPlanetLight.mul(vec3(0.42, 0.36, 0.29)).mul(day.oneMinus()).mul(glint(surface, view, uPlanetDir, rough.add(0.13))));
            light.assign(mix(light, water, cover));

            // ---- settlements light up at dusk
            const towns = shape.a.mul(uLamps).mul(smoothstep(-0.10, 0.05, high).oneMinus());
            light.addAssign(mix(vec3(1.0, 0.50, 0.17), vec3(1.0, 0.72, 0.42), shape.a).mul(towns).mul(1.7));
            // Along the rims one looks through more of the band's own air, which the sun lights up.
            const side = smoothstep(0, 0.085, min(place.y, place.y.oneMinus())).oneMinus();
            light.addAssign(weathered(vec3(0.036, 0.075, 0.150), weather).mul(side.mul(side)).mul(day).mul(shadow.mul(0.5).add(0.5)));
            return air.before(light);
        })();
        const band = new T3.Mesh(geometry, bandMat);
        band.name = 'ring_land';
        // Mirrors and the light of the sky show the ring from a small picture of all of it, from straight above.
        const portrait = (() => {
            const { data, width, height } = textures.ground.image, w = 1024, h = 48, out = new Uint8Array(w * h * 4);
            const step = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); }, blend3 = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
                let turn = (x + 0.5) / w; if (turn > 0.5) turn--;
                let dry = MILD.dry, cold = MILD.cold, sum = [0, 0, 0];
                for (const c of opts.climates ?? CLIMATES) { const off = Math.abs(turn - c.at), near = Math.exp(-((Math.min(off, 1 - off) / c.reach) ** 2)); dry += near * c.dry; cold += near * c.cold; }
                dry = Math.max(0, Math.min(1, dry));
                for (let k = 0; k < 6; k++) {
                    const px = Math.floor((((turn + (k + 0.5) / 6 / w) * repeat % 1) + 1) % 1 * width), py = Math.floor((y + (k * 0.618 % 1)) / h * height), i = (py * width + px) * 4;
                    const [plants, tone, code, cover] = [0, 1, 2, 3].map((n) => data[i + n] / 255), high = Math.max(0, (code - SHORE) / (1 - SHORE)) ** (1 / 0.7), green = plants - dry * (0.8 - 0.3 * plants);
                    let c = blend3([0.14, 0.10, 0.065], [0.40, 0.23, 0.12], dry);
                    c = blend3(c, [0.200, 0.180, 0.080], step(0.08, 0.32, green)); c = blend3(c, [0.085, 0.130, 0.038], step(0.30, 0.56, green)); c = blend3(c, [0.024, 0.056, 0.021], step(0.52, 0.80, green));
                    c = blend3(c, [0.80, 0.84, 0.90], step(-0.05, 0.07, high - (0.6 - 0.5 * cold + 0.6 * dry)));
                    const deep = (1 - Math.min(1, code / SHORE)) ** 2 * 39 + 0.3, clear = [0.60, 0.115, 0.085].map((a) => Math.exp(-a * deep));
                    const water = [0.0035, 0.018, 0.050].map((v, n) => v + ([0.40, 0.42, 0.32][n] * (0.2 + tone * 0.8) - v) * clear[n]);
                    // (what lies below the viewer is the host's own land, not the band's)
                    c = blend3(blend3(c, water, cover), [0.26, 0.18, 0.115], 1 - step(0.024, 0.045, Math.abs(turn))); c.forEach((v, n) => { sum[n] += v / 6; });
                }
                sum.forEach((v, n) => { out[(y * w + x) * 4 + n] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });
                out[(y * w + x) * 4 + 3] = 255;
            }
            return Object.assign(new T3.DataTexture(out, w, h), { name: 'ring_portrait', colorSpace: T3.SRGBColorSpace, wrapS: T3.RepeatWrapping,
                magFilter: T3.LinearFilter, minFilter: T3.LinearMipmapLinearFilter, generateMipmaps: true, needsUpdate: true });
        })();

        // ---- the rims: a wall with a walk on top that keeps the air in ----
        const PANELS = opts.panelTile ?? 60;                    // metres that one picture of panels covers
        /** Light of a face of the rims. `glass`: share of solar panels in it, `open`: how much of the sky it sees, `turn`: its place for the clouds above. */
        const rimLight = (P, normal, colour, glass, open, turn) => {
            const p = P.sub(uCenter).toVar(), up = normalize(vec3(0, p.y.negate(), p.z.negate())).toVar(), air = airBefore(P), { view, far } = air, sun = sunOver(up), weather = weatherAt(far).toVar();
            const sunlight = sun.light.mul(belowClouds(P, far, turn)).mul(ringSolarVisibilityNode(T3, P, uSunDir, { center: uCenter })).mul(weather.x).toVar(), skylight = weathered(skyOver(sun), weather);
            const half = normalize(uSunDir.sub(view)), faces = dot(normal, uSunDir).toVar();
            const shine = pow(max(dot(normal, half), 0), mix(float(26), float(90), glass)).mul(mix(float(1.5), float(2.4), glass)).mul(smoothstep(0, 0.1, faces));
            const above = smoothstep(-0.25, 0.45, dot(reflect(view, normal), up));
            const mirrored = weathered(mix(vec3(0.05, 0.05, 0.045), vec3(0.20, 0.32, 0.52), above), weather).mul(sun.day).mul(mix(float(0.22), float(0.12), glass)).mul(open);
            return air.before(colour.mul(sunlight.mul(max(faces, 0)).add(skylight.add(nightLight(p, up, normal, sun.day)).mul(open))).add(sunlight.mul(shine)).add(mirrored));
        };
        const METAL = vec3(0.47, 0.475, 0.48);
        const wallMat = new T3.MeshBasicNodeMaterial({ fog: false });
        wallMat.name = 'ring rims';
        wallMat.colorNode = Fn(() => {
            const place = uv(), part = T3.attribute('ringPart', 'vec2'), cells = textures.panels ? texture(textures.panels, place).rgb : vec3(0.03, 0.10, 0.16);
            // Plates of slightly different age, and weather on them.
            const plate = fract(T3.sin(T3.floor(place.x.mul(0.978)).mul(12.9898)).mul(43758.5453)), worn = tile ? texture(tile, vec2(place.x.mul(0.31), place.y.mul(0.9))).b : float(0.5);
            const colour = mix(METAL.mul(plate.mul(0.16).add(worn.mul(0.30)).add(0.74)), cells, part.x);
            return rimLight(positionWorld.toVar(), normalize(normalWorld).toVar(), colour, part.x, part.y, place.x.mul(-PANELS / (Math.PI * 2 * RADIUS)).add(0.25));
        })();
        // Up the arc a rim is a line a few pixels wide. Drawn as triangles it would flicker with every turn of
        // the head, so from there on it is a flat strip that covers each pixel as much as it really does. The
        // strip begins a little earlier and grows out of the wall: one sees no place where they change. (A camera
        // outside of the ring's air sees the wall from its side: there it goes all the way round.)
        const whole = opts.inscatterEnabled === false, REACH = whole ? Math.PI : 0.95, FADE = [0.86, 0.93], TOP = 31;      // the wall's end and the strip's begin, as angles from the viewer's foot, and how high the walk lies
        const walls = new T3.Mesh(makeRingRimGeometry(T3, { radius: RADIUS, halfWidth: HALF, tile: PANELS, reach: REACH }), wallMat);
        walls.name = 'ring_rims';
        /** two strips along the rims, `from` .. `to` metres outward and `high` above the sea, up the arc from an angle on; uv: turns from the viewer, across */
        const strips = (from, to, high, reach) => {
            const n = 256, position = [], place = [], index = [];
            for (const side of [-1, 1]) for (let i = 0; i <= n; i++) for (const across of [0, 1]) {
                const a = reach + i / n * (Math.PI - reach) * 2, r = RADIUS - high;
                position.push(side * (HALF + from + across * (to - from)), -r * Math.cos(a), r * Math.sin(a)); place.push(a / (Math.PI * 2), across);
                if (i < n && !across) { const k = position.length / 3 - 1; index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
            }
            const strip = new T3.BufferGeometry();
            strip.setAttribute('position', new T3.Float32BufferAttribute(position, 3)); strip.setAttribute('uv', new T3.Float32BufferAttribute(place, 2)); strip.setIndex(index);
            return strip;
        };
        const lineMat = new T3.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: T3.DoubleSide });
        lineMat.name = 'ring far rims';
        {
            const line = Fn(() => {
                const P = positionWorld.toVar(), p = P.sub(uCenter).toVar(), up = normalize(vec3(0, p.y.negate(), p.z.negate())).toVar(), view = normalize(P.sub(cameraPosition));
                const out = abs(p.x).sub(HALF).toVar(), pixel = max(length(vec2(T3.dFdx(out), T3.dFdy(out))), 0.0001).toVar();
                // Metres outward that a ray gains for each metre it sinks. So the panels, which reach from the
                // sea up to 21 m, show below the walk the wider the flatter one looks at them.
                const slant = abs(view.x).div(max(dot(view, up).negate(), 0.02)).toVar();
                const from = slant.mul(-TOP).sub(0.9).toVar(), turn = slant.mul(21 - TOP).add(2.5), to = slant.mul(28 - TOP).add(23);
                const covers = (a, b) => clamp(out.sub(a).div(pixel).add(0.5), 0, 1).mul(clamp(b.sub(out).div(pixel).add(0.5), 0, 1));
                const wide = covers(from, to).toVar(), begins = smoothstep(...FADE, min(uv().x, uv().x.oneMinus()).mul(Math.PI * 2)), glass = clamp(covers(from, turn).div(max(wide, 0.001)), 0, 1).toVar();
                const normal = normalize(mix(up, up.mul(0.16).sub(vec3(T3.sign(p.x), 0, 0).mul(0.99)), glass));
                return vec4(rimLight(P, normal, mix(METAL.mul(0.97), vec3(0.072, 0.119, 0.177), glass), glass, glass.mul(-0.32).add(1), uv().x.sub(0.25)), wide.mul(begins));
            })();
            lineMat.colorNode = line.rgb;
            lineMat.opacityNode = line.a;
        }
        const farRims = new T3.Mesh(strips(-20, 40, TOP, FADE[0]), lineMat);
        farRims.name = 'ring_far_rims';

        // By night the sunlit arc is far brighter than the sky beside it, so a soft light stands along its edges.
        const haloMat = new T3.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: T3.DoubleSide,
            blending: T3.CustomBlending, blendSrc: T3.OneFactor, blendDst: T3.OneFactor, blendSrcAlpha: T3.ZeroFactor, blendDstAlpha: T3.OneFactor });
        haloMat.name = 'ring halo';
        haloMat.colorNode = Fn(() => {
            const P = positionWorld.toVar(), p = P.sub(uCenter), sun = sunOver(normalize(vec3(0, p.y.negate(), p.z.negate()))), out = uv().y.oneMinus();
            return vec3(0.030, 0.052, 0.088).mul(square(out).mul(out)).mul(smoothstep(-0.05, 0.45, sun.high)).mul(uNight).mul(ringSolarVisibilityNode(T3, P, uSunDir, { center: uCenter }));
        })();
        const halo = new T3.Mesh(strips(21, 116, 30, 0), haloMat);
        halo.name = 'ring_halo';
        for (const m of whole ? [halo] : [farRims, halo]) { m.userData.noSupportCheck = true; m.userData.noWet = true; walls.add(m); }

        // ---- the far clouds ----
        const cloudGeo = new T3.CylinderGeometry(SHEET, SHEET, 940, 256, 1, true);
        cloudGeo.rotateZ(Math.PI / 2);                          // its axis along x, as the ring's, and its picture too: clouds drift with the wind
        for (let i = 0, at = cloudGeo.getAttribute('uv'); i < at.count; i++) at.setY(i, 1 - at.getY(i));
        const cloudMat = new T3.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: T3.FrontSide, fog: false });
        cloudMat.name = 'ring clouds';
        {
            const shaded = Fn(() => {
                const P = positionWorld.toVar(), p = P.sub(uCenter).toVar(), up = normalize(vec3(0, p.y.negate(), p.z.negate())).toVar(), at = uv();
                const here = cloudsAt(at).toVar(), air = airBefore(P), sun = sunOver(up), { day, high } = sun;
                // The side of a billow that faces the sun is lit, the other lies in its own shade.
                const toward = vec2(dot(uSunDir, vec3(0, up.z.negate(), up.y)).div(Math.PI * 2 * SHEET), uSunDir.x.div(940)).mul(22);
                const relief = here.z.sub(billowsAt(at.add(toward)));
                const eclipse = ringSolarVisibilityNode(T3, P, uSunDir, { center: uCenter });
                const light = sun.light.mul(eclipse).mul(max(high, 0).mul(0.60).add(0.30)).mul(clamp(relief.mul(1.5).add(here.y.mul(0.34)).add(0.66), 0.30, 1.12))
                    .add(skyOver(sun).mul(1.15)).add(nightLight(p, up, up, day)).mul(0.85);
                // (only the far side: over the viewer hang the volumetric clouds)
                return vec4(air.before(light), here.x.mul(smoothstep(3500, 7000, air.far)));
            })();
            cloudMat.colorNode = shaded.rgb;
            cloudMat.opacityNode = shaded.a;
        }
        let ringClouds = null;
        if (opts.ringClouds !== false) {
            const cloudMatBack = cloudMat.clone();
            cloudMatBack.side = T3.BackSide;
            ringClouds = new T3.Group();
            ringClouds.name = 'ring_clouds';
            for (const m of [new T3.Mesh(cloudGeo, cloudMat), new T3.Mesh(cloudGeo, cloudMatBack)]) {
                m.userData.noSupportCheck = true; m.userData.noWet = true;
                ringClouds.add(m);
            }
            ringClouds.userData.noSupportCheck = true; ringClouds.userData.noWet = true;
        }

        // ---- the edge of the scene: a low veil of haze in the colour of the horizon, so that any
        // host's land melts into the band behind it. Mist and rain have a haze of their own there.
        let fogWall = null;
        if (opts.fogWall !== false) {
            const radius = opts.fogWallRadius ?? 1250, material = new T3.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: T3.BackSide, fog: false, roughness: 1, metalness: 0 });
            material.colorNode = vec3(0);
            material.emissiveNode = uHaze;
            material.opacityNode = smoothstep(0.16, 0.62, uv().y).oneMinus().mul(0.78).mul(uClear);
            fogWall = new T3.Mesh(new T3.CylinderGeometry(radius, radius, 90, 96, 1, true), material);
            fogWall.name = 'ring_fog_boundary'; fogWall.position.set(0, -4915, 0);
            Object.assign(fogWall.userData, { noSupportCheck: true, noWet: true, allowIntersect: true });
        }

        // ---- together ----
        const group = new T3.Group();
        group.name = 'ringworld';
        for (const m of [band, walls]) {
            m.userData.noSupportCheck = true; m.userData.noWet = true;
            // The sea lies 78 m below a scene whose group stands 4940 m up.
            m.position.set(0, -18.339111328125, -0.458740234375);
            group.add(m);
        }
        for (const m of [fogWall, ringClouds]) if (m) group.add(m);

        const sys = {
            group, band, walls, clouds: ringClouds, cloudUniforms: cu, cloudField, cloudShadowStrength,
            /** sun, planet, axis and haze as the materials see them */
            arcLight: { sunDir: uSunDir, center: uCenter, hazeCol: uHaze, moonDir: uPlanetDir },
            /** the lights of the settlements on the night side: 0 turns them off (opts.settlementLights) */
            get settlementLights() { return lamps; },
            set settlementLights(value) { lamps = Math.max(0, Number(value) || 0); },
            async prepareFrame(renderer) {
                group.updateWorldMatrix(true, false);
                group.getWorldPosition(uSheet.value);
                return cloudField.prepare(renderer, uClock.value);
            },
            bindWeather(weather, sky) { sys._wx = weather; sys._sky = sky; },
            /** Lets go of what the renderer holds for the ring beside its meshes. */
            disposeLights() { cloudField.dispose(); portrait.dispose(); return sys; },
            update(t) {
                uClock.value = t;
                const wx = sys._wx, sk = sys._sky;
                band.getWorldPosition(uCenter.value);
                if (sk?.sunDir) uSunDir.value.copy(sk.sunDir).normalize();
                if (sk?.moonDir) uPlanetDir.value.copy(sk.moonDir).normalize();
                const s = uSunDir.value, flat = Math.hypot(s.y, s.z);
                uNight.value = Math.max(0, Math.min(1, (0.04 - s.y) / 0.16)); halo.visible = uNight.value > 0;
                uNoon.value.set(0, -s.y, -s.z).multiplyScalar(RADIUS / Math.max(flat, 1e-4));
                const star = sk?.getColors?.().sun ?? [1, 1, 1], strength = Number(opts.bandSunIntensity ?? 3.2) / Math.PI;
                // (a camera closed for a clear day would show the arc duller than the same arc at night)
                const lens = Math.max(0.4, Math.min(1, sk?.exposure ?? 1)), shown = strength * (1 + (1 / lens - 1) * 0.8);
                uSunLight.value.set(star[0], star[1], star[2] * 0.96).multiplyScalar(shown);
                uLamps.value = lamps * (1 - 0.72 * Math.max(0, Math.min(1, (s.y + 0.10) / 0.25)));       // (by day the sky outshines them)
                uPlanetLight.value.set(...planetColor).multiplyScalar(Number(opts.bandShineIntensity ?? 0.55) / Math.PI);
                uArcLight.value = Number(opts.nightLevel ?? 1) * 0.15 * flat;
                // The haze around the scene follows the weathered sky, not the clean palette of the hour. (Under a closed
                // deck the air has less light than its horizon: `under` of the weather.)
                const haze = uHaze.value, hz = sk?.uniforms?.horizon?.value, pal = sk?.state?.palette;
                if (hz) haze.setRGB(hz.x ?? hz.r, hz.y ?? hz.g, hz.z ?? hz.b).multiplyScalar((sk.uniforms.solarSkyVisibility?.value ?? 1) * (sk.uniforms.underK?.value ?? 1));
                else if (pal?.hor) haze.setRGB(...pal.hor);
                // A ringworld's night is not dark: the far arc and the planet shine into its haze.
                const dusk = Math.max(0, Math.min(1, (0.06 - s.y) / 0.24)), least = planetColor.map((v) => v / brightest * HAZE_NIGHT * dusk);
                haze.setRGB(Math.max(haze.r, least[0]), Math.max(haze.g, least[1]), Math.max(haze.b, least[2]));
                if (wx?.state?.def) {
                    const def = wx.state.def, k = wx.state.k ?? 1, less = (v) => 1 - (1 - (v ?? 1)) * k;
                    cu.grey.value = (def.grey ?? 0) * k;
                    uClear.value = less(Math.exp(-4900 / (def.visibility ?? Infinity))) ** 2;
                    uUnder.value.set(less(def.sunDim), less(def.hemiDim ?? 0.5 + (def.sunDim ?? 1) * 0.5) * less(def.under), less(def.celestialVisibility));
                }
                // The far clouds take cover and density from the numbers of the volumetric ones.
                const U = sk?.uniforms;
                if (U) {
                    if (U.largeT) cu.cover.value = Math.max(0, Math.min(1, 1 - U.largeT.value));
                    if (U.finalMul) cu.dens.value = Math.max(0, Math.min(1.5, U.finalMul.value / 0.24));
                    // (along the near arc +z runs around the ring and +x across its 940 m)
                    if (U.cloudDisplacement) cu.displacement.value.set(U.cloudDisplacement.value.z / (Math.PI * 2 * RADIUS), U.cloudDisplacement.value.x / 940);
                }
            },
            info: { radius: RADIUS, halfWidth: HALF, repeat, portrait, waterWaveMode: waves ? 'moving' : 'off', waterWavesActive: !!waves, geometryRelief: geometry.userData.ringRelief },
            // 0 = the sun is hidden behind the arc, 1 = clear: from a height over the origin, or from a point
            eclipseK(dir, originY = 0) {
                const p = typeof originY === 'object' ? originY : { x: 0, y: originY, z: 0 };
                band.getWorldPosition(uCenter.value);
                return ringSolarVisibility(p, dir, { radius: RADIUS, center: uCenter.value, halfWidth: HALF });
            },
            /** The band's moving shadow for any other material. */
            solarVisibilityNode(point) {
                return ringSolarVisibilityNode(T3, point, uSunDir, { radius: RADIUS, center: uCenter, halfWidth: HALF });
            },
        };
        return sys;
    };
    console.log('[ringworld] makeRingworld ready');
})();
