// Where snow lies, how deep it is, and what has stepped into it.
//
// 1. heights  the scene seen strictly from above: the height of whatever is topmost. Any
//             opaque mesh counts, instanced and skinned ones too; no surface has to be named.
// 2. bed      what follows from the heights alone: how much of the falling snow stays at a
//             place (slope), and how far it is to the next edge, where a cover rounds off.
// 3. state    the history, in a window that follows the viewer by whole texels: fresh snow,
//             how far it was pressed, how trampled it is, and the rim beside a print.
// 4. cover    state and bed put together: the one picture that everybody samples.
//
// Marks (boots, tyres) are drawn into the state as small rectangles, and kept in a list, so
// that they are still there when the window comes back. While no snow lies nothing is drawn.
export function makeSnowField(T, { scene, radius = 24, resolution = 1536, getMaterialRoots, refreshHz = 4,
    above = 400, below = 300, marksLimit = 4096 } = {}) {
    const { Fn, If, Loop, Break, float, vec2, vec3, vec4, ivec2, texture, select, max, min, abs, exp, sqrt, floor, fract,
        mix, smoothstep, step, clamp, dot, length } = T;
    const size = Math.max(128, Math.round(resolution)), span = radius * 2, texel = span / size;
    const shared = value => T.uniform(value).setGroup(T.renderGroup);
    const u = {
        center: shared(new T.Vector2()), span: shared(span), ready: shared(0), depth: shared(0), wind: shared(new T.Vector2()),
        viewer: shared(new T.Vector2()), floorY: shared(0), fallen: shared(0),
    };
    // ---------------- pictures ----------------
    const paper = (name, options) => {
        const target = new T.RenderTarget(size, size, { depthBuffer: false, generateMipmaps: false, samples: 0,
            minFilter: T.NearestFilter, magFilter: T.NearestFilter, type: T.HalfFloatType, ...options });
        target.texture.name = name; target.texture.colorSpace = T.NoColorSpace;
        return target;
    };
    const heights = paper('snow-heights', { format: T.RedFormat, type: T.FloatType, depthBuffer: true });
    const scan = paper('snow-edges', { format: T.RGFormat }), bed = paper('snow-bed', { format: T.RGFormat });
    const states = [paper('snow-state-0'), paper('snow-state-1')];
    const cover = paper('snow-cover', { minFilter: T.LinearFilter, magFilter: T.LinearFilter });
    // Until snow lies the readers hold a single texel, and the pictures are never made.
    const nothing = (format, type) => { const t = new T.DataTexture(type === T.FloatType ? new Float32Array(1) : new Uint16Array(4), 1, 1, format, type); t.needsUpdate = true; return t; };
    const noHeight = nothing(T.RedFormat, T.FloatType), noCover = nothing(T.RGBAFormat, T.HalfFloatType);
    const heightMap = texture(noHeight), coverMap = texture(noCover), history = texture(states[0].texture);
    const ownHeights = texture(heights.texture), scanMap = texture(scan.texture), bedMap = texture(bed.texture);
    for (const map of [heightMap, coverMap, history, ownHeights, scanMap, bedMap]) map.updateMatrix = false;
    const cell = T.uniform(1).setGroup(T.renderGroup);          // texels of the height picture that is bound, less one

    // ---------------- what others read ----------------
    // The four texels around a place. Those beyond a jump do not count, so that a roof's edge
    // stays an edge; a slope is smooth.
    const jump = Math.max(0.05, texel * 2.6);
    const support = Fn(([xz]) => {
        const p = clamp(xz.sub(u.center).div(u.span).add(0.5).mul(cell.add(1)).sub(0.5), 0, cell).toVar();
        const i = floor(p).toVar(), f = fract(p).toVar();
        const at = (x, z) => T.textureLoad(heightMap, ivec2(min(i.add(vec2(x, z)), cell))).level(0).r;
        const h = vec4(at(0, 0), at(1, 0), at(0, 1), at(1, 1)).toVar();
        const here = select(f.y.lessThan(0.5), select(f.x.lessThan(0.5), h.x, h.y), select(f.x.lessThan(0.5), h.z, h.w)).toVar();
        const g = f.oneMinus(), k = vec4(g.x.mul(g.y), f.x.mul(g.y), g.x.mul(f.y), f.x.mul(f.y)).mul(step(abs(h.sub(here)), vec4(jump))).toVar();
        return dot(h, k).div(max(dot(k, vec4(1)), 1e-4)).add(u.floorY);
    });
    // What the pressed snow leaves: in deep snow a load sinks in part of the way, in thin
    // snow it reaches the ground but for a trodden film.
    const settle = Fn(([raw]) => {
        const most = max(raw.x.mul(0.94), 1e-4), down = most.mul(exp(raw.y.div(most).negate()).oneMinus()).toVar();
        const rim = raw.w.mul(smoothstep(0.015, 0.08, raw.x)).mul(smoothstep(0.003, 0.02, down).oneMinus()).toVar();
        return vec3(max(raw.x.sub(down).add(rim), 0), down.sub(rim), raw.z.mul(smoothstep(0.002, 0.012, raw.x)));
    });
    // The window ends softly around the viewer, not around its own middle: nothing pops when it moves.
    const share = Fn(([xz]) => smoothstep(radius * 0.70, radius * 0.79, length(xz.sub(u.viewer))).oneMinus().mul(u.ready));
    const lying = Fn(([xz]) => {
        const raw = coverMap.sample(xz.sub(u.center).div(u.span).add(0.5)).level(0);
        return vec4(settle(raw), share(xz));
    });
    const height = Fn(([xz]) => support(xz).add(lying(xz).x));

    // ---------------- passes ----------------
    const here = () => floor(T.screenUV.mul(size));
    const load = (map, p) => T.textureLoad(map, ivec2(clamp(p, 0, size - 1))).level(0);
    const pass = (name, node) => { const m = new T.MeshBasicNodeMaterial({ toneMapped: false, fog: false, depthTest: false, depthWrite: false }); m.name = name; m.fragmentNode = node; return m; };
    // Distance to the next edge, found along rows and then along columns. An edge is a place where the
    // ground drops at once; a wall stops the search, for snow lies up to it.
    const REACH = 12, far = (REACH + 1) * texel;
    const walk = (p, axis, visit) => {
        const best = float(far).toVar();
        for (const sign of [1, -1]) {
            const last = load(ownHeights, p).r.toVar();
            Loop(REACH, ({ i }) => {
                const n = float(i).add(1), q = p.add(vec2(...axis).mul(n.mul(sign))), h = load(ownHeights, q).r.toVar();
                If(h.lessThan(last.sub(jump)), () => { best.assign(min(best, n.sub(0.5).mul(texel))); Break(); });
                If(h.greaterThan(last.add(jump)), () => { Break(); });
                visit?.(best, q, n);
                last.assign(h);
            });
        }
        return best;
    };
    const scanPass = pass('Snow: edges along the rows', Fn(() => vec4(walk(here().toVar(), [1, 0]), 0, 0, 1))());
    const bedPass = pass('Snow: how much stays, and the way to the next edge', Fn(() => {
        const p = here().toVar(), h = load(ownHeights, p).r.toVar();
        const edge = min(load(scanMap, p).r, walk(p, [0, 1], (best, q, n) => {
            const across = load(scanMap, q).r;
            best.assign(min(best, sqrt(across.mul(across).add(n.mul(texel).mul(n.mul(texel))))));
        })).toVar();
        // the gentler of both sides: beside an edge or a wall only its own surface counts
        const lean = (a, b) => select(abs(a).lessThan(abs(b)), a, b);
        const slope = vec2(
            lean(load(ownHeights, p.add(vec2(1, 0))).r.sub(h), h.sub(load(ownHeights, p.sub(vec2(1, 0))).r)),
            lean(load(ownHeights, p.add(vec2(0, 1))).r.sub(h), h.sub(load(ownHeights, p.sub(vec2(0, 1))).r))).div(texel);
        const stays = smoothstep(0.75, 1.35, length(slope)).oneMinus().mul(step(1e-3, h));
        return vec4(stays, edge, 0, 1);
    })());
    const shift = shared(new T.Vector2()), grown = shared(0), melted = shared(0), keep = shared(0);
    const statePass = pass('Snow: the history', Fn(() => {
        const p = here().toVar(), from = p.add(shift).toVar(), stays = load(bedMap, p).r.toVar();
        const s = vec4(u.depth.mul(stays), 0, 0, 0).toVar();
        const inside = from.x.greaterThanEqual(0).and(from.y.greaterThanEqual(0)).and(from.x.lessThan(size)).and(from.y.lessThan(size));
        If(keep.greaterThan(0).and(inside), () => {
            const old = load(history, from).toVar();
            // new snow falls into the prints, and what stood sharp grows round
            const fill = grown.mul(stays).toVar();
            s.assign(vec4(max(old.x.add(fill).sub(melted.mul(old.z.mul(0.6).add(1))), 0),
                max(old.y.sub(fill.mul(0.7)), 0), old.z.mul(exp(fill.mul(-70))), old.w.mul(exp(fill.mul(-20)).mul(exp(melted.mul(-12))))));
        });
        return s;
    })());
    const coverPass = pass('Snow: the cover', Fn(() => {
        const p = here().toVar(), s = load(history, p).toVar(), edge = load(bedMap, p).g.toVar();
        // a cap: round over about its own thickness
        const wide = clamp(s.x.mul(0.9), 0.01, far * 0.95), t = clamp(edge.div(wide), 0, 1).oneMinus();
        return vec4(s.x.mul(sqrt(max(T.pow(t, 2.4).oneMinus(), 0))), s.yzw);
    })());
    const quad = new T.QuadMesh(statePass);

    // ---------------- marks ----------------
    // x z cos sin | half length, half width, how deep in deep snow, kind | snow fallen when it was made, seed, metres along the track, side
    const KINDS = { boot: 0, tyre: 1, sledge: 2, none: 3 };
    const marks = [], waiting = [];
    const data = ['markPlace', 'markShape', 'markMore'].map(() => new T.InstancedBufferAttribute(new Float32Array(marksLimit * 4), 4));
    const markGeometry = new T.InstancedBufferGeometry();
    markGeometry.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    markGeometry.setIndex([0, 1, 2, 0, 2, 3]);
    ['markPlace', 'markShape', 'markMore'].forEach((name, i) => { data[i].setUsage(T.DynamicDrawUsage); markGeometry.setAttribute(name, data[i]); });
    markGeometry.instanceCount = 0;
    const MARGIN = 0.14;
    const markMaterial = pass('Snow: marks', null);
    {
        const place = T.attribute('markPlace', 'vec4'), shape = T.attribute('markShape', 'vec4'), more = T.attribute('markMore', 'vec4');
        const local = T.positionGeometry.xy.mul(shape.xy.add(MARGIN)), ahead = place.zw, right = vec2(place.w.negate(), place.z);
        const xz = place.xy.add(ahead.mul(local.x)).add(right.mul(local.y));
        const ndc = xz.sub(u.center).div(u.span).mul(2);
        markMaterial.vertexNode = vec4(ndc.x, ndc.y.negate(), 0.5, 1);
        const at = T.varying(local), where = T.varying(xz), s = T.varying(shape), m = T.varying(more);
        // two circles and what lies between them
        const capsule = (q, a, b, r1, r2) => {
            const axis = b.sub(a), l = length(axis), y = dot(q.sub(a), axis.div(l)), x = abs(dot(q.sub(a), vec2(axis.y.negate(), axis.x).div(l)));
            const k = r1.sub(r2).div(l), c = sqrt(max(k.mul(k).oneMinus(), 0)), side = y.mul(c).sub(x.mul(k)).toVar();
            return select(side.lessThan(0), length(vec2(x, y)).sub(r1), select(side.greaterThan(c.mul(l)), length(vec2(x, y.sub(l))).sub(r2), x.mul(c).add(y.mul(k)).sub(r1)));
        };
        markMaterial.fragmentNode = Fn(() => {
            const q = at.toVar(), hl = s.x.toVar(), hw = s.y.toVar(), kind = s.w.toVar(), fell = max(u.fallen.sub(m.x), 0).toVar();
            const d = float(0).toVar(), deep = float(1).toVar(), broken = T.mx_noise_float(vec3(where.mul(19), m.y)).mul(0.5).add(0.5).toVar();
            If(kind.lessThan(0.5), () => {
                const c = vec2(q.x, q.y.mul(m.w)).toVar(), w = hw.toVar();
                const heel = vec2(hl.mul(-0.70), 0), ball = vec2(hl.mul(0.30), w.mul(0.12)), toe = vec2(hl.mul(0.66), w.mul(-0.06));
                d.assign(min(capsule(c, heel, ball, w.mul(0.72), w.mul(0.92)), capsule(c, ball, toe, w.mul(0.92), w.mul(0.70))));
                deep.assign(smoothstep(hl.mul(-0.5), hl.mul(-0.1), q.x).mul(smoothstep(hl.mul(-0.1), hl.mul(0.35), q.x).oneMinus()).mul(0.16).oneMinus());
            }).Else(() => {
                d.assign(abs(q.y).sub(hw));
                deep.assign(select(kind.lessThan(1.5), step(0.5, fract(m.z.add(q.x).div(0.032).add(abs(q.y).mul(9)))).mul(0.07).add(0.93), 1));
            });
            const ends = select(kind.lessThan(0.5), 1, step(abs(q.x), hl.add(0.02)));
            const wall = Math.max(0.010, texel * 0.55), inside = smoothstep(-wall, wall, d).oneMinus().mul(ends).toVar();
            const press = max(s.z.mul(inside).mul(deep).sub(fell.mul(0.7)), 0);
            const beside = smoothstep(0, 0.02, d).mul(smoothstep(0.03, 0.085, d.sub(broken.mul(0.03))).oneMinus()).mul(ends);
            return vec4(-1000, press, inside.mul(exp(fell.mul(-70))), beside.mul(broken.mul(0.8).add(0.25)).mul(min(s.z.mul(0.2), 0.035)).mul(exp(fell.mul(-20))));
        })();
        Object.assign(markMaterial, { side: T.DoubleSide, transparent: true, blending: T.CustomBlending, blendEquation: T.MaxEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor,
            blendEquationAlpha: T.MaxEquation, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneFactor });
    }
    const markMesh = new T.Mesh(markGeometry, markMaterial); markMesh.frustumCulled = false;
    const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const write = list => {
        list.forEach((m, i) => { data[0].array.set(m.place, i * 4); data[1].array.set(m.shape, i * 4); data[2].array.set(m.more, i * 4); });
        for (const a of data) { a.clearUpdateRanges?.(); a.addUpdateRange?.(0, list.length * 4); a.needsUpdate = true; }
        markGeometry.instanceCount = list.length;
    };
    const remember = mark => { marks.push(mark); waiting.push(mark); if (marks.length > marksLimit) marks.splice(0, marks.length - marksLimit); return mark; };
    let seed = 0;

    // ---------------- the scene from above ----------------
    const eye = new T.OrthographicCamera(-radius, radius, radius, -radius, 0, above + below);
    eye.up.set(0, 0, -1);
    const solids = new Map(), swapped = [], pressers = new Set();
    const hidden = new T.MeshBasicNodeMaterial({ visible: false });
    const rises = T.positionWorld.y.sub(u.floorY);
    const soft = (material, object) => !!(material.alphaTest > 0 || material.alphaTestNode || material.userData?.snowSoft || object.userData.snowSoft);
    const solid = (source, object) => {
        if (!source || source.visible === false || soft(source, object) || (source.transparent && source.userData?.rainOccluder !== true)) return null;
        const known = solids.get(source);
        if (known?.version === source.version) return known.material;
        known?.release();
        const material = new T.MeshBasicNodeMaterial({ side: T.DoubleSide, fog: false, toneMapped: false });
        material.name = `snow-heights:${source.name || source.type}`;
        material.fragmentNode = vec4(rises, 0, 0, 1);
        material.positionNode = source.userData?.rainCapturePositionNode ?? source.positionNode ?? null;
        material.vertexNode = source.vertexNode ?? null;
        for (const key of ['displacementMap', 'displacementScale', 'displacementBias']) material[key] = source[key];
        const release = () => { material.dispose(); solids.delete(source); source.removeEventListener('dispose', release); };
        solids.set(source, { material, version: source.version, release });
        source.addEventListener('dispose', release);
        return material;
    };
    const excluded = object => {
        for (let p = object; p && p !== scene; p = p.parent)
            if (p.isCamera || p.userData.noSnow || p.userData.snowOnPlant || p.userData.noRainOcclusion || p.userData.firstPersonViewmodel || p.userData.noSupportCheck || p.renderOrder < -90 || pressers.has(p)) return true;
        return false;
    };
    const rendererState = {}, sceneState = {}, context = T.context({});
    const drawHeights = renderer => {
        T.RendererUtils.saveSceneState(scene, sceneState);
        const shadows = renderer.shadowMap.enabled;
        try {
            stats.solidMeshes = 0;
            scene.traverseVisible(object => {
                if (!object.isMesh && !object.isLine && !object.isPoints && !object.isSprite) return;
                const original = object.material;
                swapped.push([object, original, object.visible]);
                const drawn = !object.isMesh || excluded(object) ? null : Array.isArray(original) ? original.map(m => solid(m, object)) : solid(original, object);
                if (!drawn || (Array.isArray(drawn) && drawn.every(m => !m))) object.visible = false;
                else { object.material = Array.isArray(drawn) ? drawn.map(m => m ?? hidden) : drawn; stats.solidMeshes++; }
            });
            scene.background = scene.backgroundNode = scene.overrideMaterial = null;
            renderer.shadowMap.enabled = false;
            eye.coordinateSystem = renderer.coordinateSystem;
            eye.updateProjectionMatrix(); eye.updateMatrixWorld(true);
            renderer.setRenderTarget(heights);
            renderer.setClearColor(0x000000, 0);
            renderer.autoClear = true;
            renderer.render(scene, eye);
        } finally {
            for (const [object, material, visible] of swapped) { object.material = material; object.visible = visible; }
            swapped.length = 0;
            renderer.shadowMap.enabled = shadows;
            T.RendererUtils.restoreSceneState(scene, sceneState);
        }
    };

    // ---------------- time ----------------
    const stats = { resolution: size, radius, texel, heightPictures: 0, statePasses: 0, marks: 0, solidMeshes: 0,
        bytes: size * size * (4 + 4 + 4 + 4 + 8 * 3), active: false };
    const at = new T.Vector3();
    let current = 0, lastTime = null, lastHeights = -Infinity, lastState = -Infinity, disposed = false, most = 0, grow = 0, melt = 0, renew = true, listed = true;
    const draw = (renderer, material, target) => { quad.material = material; renderer.setRenderTarget(target); quad.render(renderer); };

    const api = {
        uniforms: u, support, lying, height, share, stats, texel,
        pictures: { heights, scan, bed, states, cover }, materials: [scanPass, bedPass, statePass, coverPass, markMaterial], markMesh,
        depthAt(x, z) { return u.ready.value ? u.depth.value : 0; },
        /** A boot print. heading in radians like rotation.y of an object that looks along -z. */
        step({ x, z, heading = 0, side = 'left', length: l = 0.30, width = 0.11, weight = 1 }) {
            return remember({ x, z, reach: l / 2 + MARGIN, place: [x, z, -Math.sin(heading), -Math.cos(heading)], shape: [l / 2, width / 2, 0.17 * Math.sqrt(Math.max(0, weight)), KINDS.boot],
                more: [u.fallen.value, (++seed * 0.618) % 1 * 40, 0, side === 'left' ? -1 : 1] });
        },
        /** A piece of a track. Pieces that follow each other join without a seam. */
        roll({ from, to, width = 0.22, weight = 3, tread = 'tyre' }) {
            const dx = to.x - from.x, dz = to.z - from.z, l = Math.hypot(dx, dz);
            if (l < 1e-4) return null;
            const last = marks[marks.length - 1], joined = last?.end && Math.hypot(last.end.x - from.x, last.end.z - from.z) < 0.02;
            const run = (joined ? last.run : 0) + l / 2;
            return remember({ x: (from.x + to.x) / 2, z: (from.z + to.z) / 2, reach: l / 2 + width + MARGIN, end: { x: to.x, z: to.z }, run: run + l / 2,
                place: [(from.x + to.x) / 2, (from.z + to.z) / 2, dx / l, dz / l], shape: [l / 2, width / 2, 0.11 * Math.sqrt(Math.max(0, weight)), KINDS[tread] ?? KINDS.none],
                more: [u.fallen.value, (++seed * 0.618) % 1 * 40, run, 1] });
        },
        addPresser(object) { pressers.add(object); lastHeights = -Infinity; },
        removePresser(object) { pressers.delete(object); lastHeights = -Infinity; },
        /** An even cover of so many metres, at once. Prints stay as long as there is snow. */
        set(metres) {
            u.depth.value = Math.max(0, metres); most = u.depth.value * 2; grow = melt = 0; renew = listed = true;
            if (!u.depth.value) api.clear();
        },
        clear() { u.depth.value = u.fallen.value = most = grow = melt = 0; marks.length = waiting.length = 0; renew = listed = true; u.ready.value = 0; stats.active = false; heightMap.value = noHeight; coverMap.value = noCover; cell.value = 0; },
        async prepare(renderer, camera, time = 0, { active = true, growing = 0, melting = 0, wind = null } = {}) {
            if (disposed || !camera) return false;
            const dt = lastTime === null ? 0 : Math.max(0, time - lastTime); lastTime = time;
            const up = growing * dt, down = melting * dt;
            u.depth.value = Math.max(0, u.depth.value + up - down); u.fallen.value += up;
            grow += up; melt += down; most = Math.max(0, most + up * 2 - down);
            if (wind) u.wind.value.set(wind.x, wind.z ?? wind.y);
            if (most <= 0 || !active) { if (most <= 0 && u.ready.value) api.clear(); return false; }
            camera.getWorldPosition(at); u.viewer.value.set(at.x, at.z);
            const moved = !u.ready.value || renew || Math.hypot(at.x - u.center.value.x, at.z - u.center.value.y) > radius * 0.2;
            const look = moved || time - lastHeights > 1 / refreshHz || time < lastHeights;
            const age = moved || look || (grow + melt > 0 && (time - lastState > 0.1 || time < lastState));
            if (!look && !age && !waiting.length) return false;
            const oldContext = renderer.contextNode;
            T.RendererUtils.saveRendererState(renderer, rendererState);
            try {
                renderer.contextNode = context; renderer.setMRT(null); renderer.setRenderObjectFunction(null); renderer.setScissorTest(false);
                shift.value.set(0, 0);
                if (moved) {
                    const x = Math.round(at.x / texel) * texel, z = Math.round(at.z / texel) * texel;
                    shift.value.set(Math.round((x - u.center.value.x) / texel), Math.round((z - u.center.value.y) / texel));
                    u.center.value.set(x, z);
                }
                if (look) {
                    const y = Math.round(at.y / 16) * 16;
                    u.floorY.value = y - below; eye.position.set(u.center.value.x, y + above, u.center.value.y); eye.lookAt(eye.position.x, y, eye.position.z);
                    drawHeights(renderer); stats.heightPictures++;
                    draw(renderer, scanPass, scan); draw(renderer, bedPass, bed);
                    lastHeights = time;
                }
                if (age) {
                    keep.value = u.ready.value && !renew ? 1 : 0; grown.value = grow; melted.value = melt; grow = melt = 0;
                    history.value = states[current].texture; current = 1 - current;
                    draw(renderer, statePass, states[current]); stats.statePasses++; lastState = time;
                    if (!keep.value) listed = true;
                }
                const c = u.center.value, list = (moved || listed ? marks : waiting).filter(m => Math.abs(m.x - c.x) < radius + m.reach && Math.abs(m.z - c.y) < radius + m.reach);
                if (list.length) { write(list); renderer.setRenderTarget(states[current]); renderer.autoClear = false; renderer.render(markMesh, flat); renderer.autoClear = true; }
                stats.marks = marks.length; waiting.length = 0; listed = false; renew = false;
                history.value = states[current].texture; draw(renderer, coverPass, cover);
                heightMap.value = heights.texture; coverMap.value = cover.texture; cell.value = size - 1; u.ready.value = 1; stats.active = true;
            } finally { renderer.contextNode = oldContext; T.RendererUtils.restoreRendererState(renderer, rendererState); }
            return true;
        },
        dispose() {
            if (disposed) return; disposed = true; u.ready.value = 0; heightMap.value = noHeight; coverMap.value = noCover;
            for (const { release } of [...solids.values()]) release();
            for (const t of [heights, scan, bed, cover, ...states, noHeight, noCover]) t.dispose();
            for (const m of [scanPass, bedPass, statePass, coverPass, markMaterial, hidden]) m.dispose();
            markGeometry.dispose(); marks.length = waiting.length = 0; pressers.clear();
        },
    };
    return api;
}
