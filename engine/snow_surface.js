// The snow itself: one sheet around the viewer that lies on whatever is topmost there.
//
//   const surface = makeSnowSurface(THREE, { field, shading, quality: { cell: 0.04, side: 12, levels: 4 } });
//   scene.add(surface.mesh);
//   surface.update(camera);       // every frame, processor only
//
// Squares of 16 x 16 cells stand in rings; each ring has cells twice as large as the one
// inside it. The whole pattern moves in steps of its largest cell, so a corner of the net
// always stands on the same places of the world and nothing swims. Toward the edge of its
// ring every second corner slides onto its neighbour: rings meet without a gap or a jump.
//
// The field knows one height for every place, so at the edge of a roof the net would hang
// down like a tablecloth. It is drawn twice there: once with every corner on the upper side
// (corners beyond the edge are drawn back onto it) and once on the lower side; each pixel
// keeps the one that agrees with the field. Elsewhere both are the same and the second is
// rejected by the depth test before it is shaded.
const SQUARE = 16;

export function makeSnowSurface(T, { field, shading, quality = {} } = {}) {
    const { Fn, If, float, vec2, vec3, vec4, uniform, max, min, abs, mix, clamp, smoothstep, fract, select, length, normalize } = T;
    const cell = quality.cell ?? 0.04, levels = Math.max(2, quality.levels ?? 4);
    const side = Math.max(4, Math.round((quality.side ?? 12) / 4) * 4), largest = cell * 2 ** (levels - 1);
    const reach = quality.reach ?? 24, shadowSteps = quality.shadowSteps ?? 8;
    const eye = uniform(new T.Vector2()).setGroup(T.renderGroup);

    // ---- the net
    const geometry = new T.InstancedBufferGeometry(), corners = [], order = [];
    for (let j = 0; j <= SQUARE; j++) for (let i = 0; i <= SQUARE; i++) corners.push(i, 0, j);
    for (let j = 0; j < SQUARE; j++) for (let i = 0; i < SQUARE; i++) {
        const a = j * (SQUARE + 1) + i, b = a + 1, c = a + SQUARE + 1, d = c + 1;
        order.push(a, c, d, a, d, b);
    }
    geometry.setAttribute('position', new T.Float32BufferAttribute(corners, 3));
    geometry.setAttribute('normal', new T.Float32BufferAttribute(corners.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    geometry.setIndex(order);
    const squares = [];
    for (let level = 0; level < levels; level++) {
        const size = cell * 2 ** level, half = side / 2;
        for (let j = -half; j < half; j++) for (let i = -half; i < half; i++) {
            const inner = level > 0 && i >= -half / 2 && i < half / 2 && j >= -half / 2 && j < half / 2;
            const x = i * SQUARE * size, z = j * SQUARE * size, wide = SQUARE * size;
            const near = Math.hypot(Math.max(0, x, -x - wide), Math.max(0, z, -z - wide));
            if (!inner && near < reach + largest) squares.push({ x, z, wide, size, level });
        }
    }
    const rings = new Float32Array(squares.length * 2 * 4), ringAttribute = new T.InstancedBufferAttribute(rings, 4);
    ringAttribute.setUsage(T.DynamicDrawUsage);
    geometry.setAttribute('snowRing', ringAttribute);
    geometry.instanceCount = 0;

    // ---- where its corners stand
    const ring = T.attribute('snowRing', 'vec4');       // corner by x and z, size of a cell, 0 upper side or 1 lower side
    // Where in the field a corner was looked up: not quite where it stands, for a cover hangs over an edge.
    const vAt = T.varyingProperty('vec2', 'vSnowAt'), vSupport = T.varyingProperty('float', 'vSnowSupport'), vCell = T.varyingProperty('float', 'vSnowCell'), vDeep = T.varyingProperty('float', 'vSnowDeep');
    /** Depth as it is drawn: it runs out softly at the border of the field's window. */
    const depthOf = (lying) => lying.x.mul(lying.w);
    const jumpOver = (size) => size.mul(1.3).add(0.06);
    const place = Fn(() => {
        const size = ring.z.toVar(), flat = ring.xy.add(T.positionGeometry.xz.mul(size)).toVar();
        const away = max(abs(flat.x.sub(eye.x)), abs(flat.y.sub(eye.y)));
        const edge = size.mul(side * SQUARE / 2).sub(largest / 2).toVar();
        const slide = clamp(away.sub(edge.mul(0.7)).div(edge.mul(0.3)), 0, 1).mul(size.lessThan(largest * 0.75).select(1, 0));
        flat.subAssign(fract(T.positionGeometry.xz.mul(0.5)).mul(2).mul(size).mul(slide));

        const own = field.support(flat).toVar(), height = own.toVar(), at = flat.toVar(), stand = flat.toVar(), limit = jumpOver(size).toVar();
        const lower = ring.w, way = lower.mul(-2).add(1).toVar();       // look up for the upper side, down for the lower
        const toward = vec2(0).toVar(), most = float(0).toVar(), best = vec2(0).toVar();
        for (const [x, z] of [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]) {
            const d = vec2(x, z).mul(size), jump = field.support(flat.add(d)).sub(own).mul(way).toVar();
            toward.addAssign(select(jump.greaterThan(limit), d, vec2(0)));
            best.assign(select(jump.greaterThan(max(limit, most)), d, best));
            most.assign(max(most, jump));
        }
        If(most.greaterThan(limit), () => {
            // Straight toward the edge where there is one side to go to, else to the greatest jump.
            const far = max(abs(toward.x), abs(toward.y)).toVar();
            const line = select(far.greaterThan(size.mul(0.5)), toward.div(max(far, 1e-5)).mul(size), best).toVar();
            const near = float(0).toVar(), beyond = float(1).toVar();
            for (let i = 0; i < 5; i++) {
                const middle = near.add(beyond).mul(0.5).toVar();
                const over = field.support(flat.add(line.mul(middle))).sub(own).mul(way).greaterThan(limit.mul(0.5)).toVar();
                beyond.assign(select(over, middle, beyond)); near.assign(select(over, near, middle));
            }
            const there = flat.add(line.mul(beyond)).toVar();
            at.assign(there); height.assign(field.support(there));
            // The lower side goes on into the wall, which hides its end. The upper side ends at
            // the edge, or a little beyond it: thick snow creeps over the eaves.
            const inward = normalize(line).toVar(), thick = depthOf(field.lying(there.add(inward.mul(0.3)))).toVar();
            const over = clamp(thick.sub(0.05).mul(0.3), 0, 0.07).mul(lower.oneMinus()).toVar();
            stand.assign(mix(there.sub(inward.mul(over)), flat, lower));
        });
        const deep = depthOf(field.lying(at)).toVar();
        vSupport.assign(height); vCell.assign(size); vAt.assign(at); vDeep.assign(deep);
        return vec3(stand.x, height.add(deep).add(size.mul(0.012).add(0.002)), stand.y);
    });

    // ---- what a pixel sees
    const material = new T.MeshStandardNodeMaterial({ side: T.FrontSide });
    material.name = 'snow with thickness';
    material.depthFunc = T.LessDepth;       // where both sides are the same, the second one is not shaded again
    material.positionNode = place();
    const texel = Math.max(0.02, quality.texel ?? 0.032);
    const footprint = shading.pixel();
    const both = (xz) => vec2(field.support(xz), depthOf(field.lying(xz)));
    /** x z: where to look in the field, w: 1 where this side of the net belongs to the snow here */
    const seat = Fn(() => {
        const at = vAt.toVar(), allowed = vCell.mul(0.6).add(0.05).toVar(), off = abs(field.support(at).sub(vSupport)).toVar();
        // One texel beyond an edge the neighbour answers: the snow goes on up to the wall.
        If(off.greaterThan(allowed), () => {
            const from = at.toVar();
            for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const q = from.add(vec2(x, z).mul(texel * 1.3)).toVar(), d = abs(field.support(q).sub(vSupport)).toVar(), closer = d.lessThan(off).toVar();
                at.assign(select(closer, q, at)); off.assign(select(closer, d, off));
            }
        });
        // The net is coarser than a print. The eye's ray goes on to where it really meets the snow.
        const ray = T.positionWorld.sub(T.cameraPosition).normalize().toVar(), pixel = footprint.toVar(), sunk = float(0).toVar();
        If(pixel.lessThan(0.02).and(ray.y.lessThan(-0.05)).and(off.lessThan(allowed)), () => {
            const first = both(at).toVar(), start = first.x.add(first.y).toVar(), y = vSupport.add(vDeep).toVar();
            sunk.assign(clamp(y.sub(start).div(ray.y.negate()), -0.12, 0.25));
            for (let i = 0; i < 2; i++) {
                const q = both(at.add(ray.xz.mul(sunk))).toVar(), h = select(abs(q.x.sub(first.x)).lessThan(0.12), q.x.add(q.y), start);
                sunk.assign(mix(sunk, clamp(y.sub(h).div(ray.y.negate()), -0.12, 0.25), 0.6));
            }
            const moved = at.add(ray.xz.mul(sunk)).toVar();
            at.assign(select(abs(field.support(moved).sub(first.x)).lessThan(0.12), moved, at));
        });
        return vec4(at.x, 0, at.y, off.lessThan(allowed).select(1, 0));
    })().toVar();
    /** x: support, y: depth, z: pressed, w: trampled */
    const here = Fn(() => {
        const at = seat.xz.toVar(), lying = field.lying(at).toVar();
        return vec4(field.support(at), depthOf(lying), lying.y, lying.z);
    })().toVar();
    /** x y: slope of the sheet, z: how deep the place lies between its surroundings, w: size of a pixel in metres */
    const shape = Fn(() => {
        const at = seat.xz.toVar(), pixel = footprint.toVar(), e = max(pixel.mul(0.8), texel).toVar();
        const limit = e.mul(2).add(0.08).toVar(), h = here.x.add(here.y).toVar();
        const slope = (dir) => {
            const a = both(at.add(dir.mul(e))).toVar(), b = both(at.sub(dir.mul(e))).toVar();
            const okA = abs(a.x.sub(here.x)).lessThan(limit), okB = abs(b.x.sub(here.x)).lessThan(limit);
            const up = select(okA, a.x.add(a.y).sub(h), 0).toVar(), down = select(okB, h.sub(b.x).sub(b.y), 0).toVar();
            return up.add(down).div(e.mul(max(select(okA, float(1), 0).add(select(okB, float(1), 0)), 1)));
        };
        const sx = slope(vec2(1, 0)).toVar(), sz = slope(vec2(0, 1)).toVar();
        // how much higher the snow stands a hand's breadth away
        const r = 0.11, rim = float(0).toVar();
        for (const [x, z] of [[1, 0.4], [-0.4, 1], [-1, -0.4], [0.4, -1]]) {
            const q = both(at.add(vec2(x, z).mul(r))).toVar(), over = q.x.add(q.y).sub(h);
            rim.addAssign(select(abs(q.x.sub(here.x)).lessThan(0.35), clamp(over.div(r), 0, 1.4), 0));
        }
        return vec4(clamp(sx, -4, 4), clamp(sz, -4, 4), smoothstep(0.03, 0.95, rim.mul(0.25)), pixel);
    })().toVar();
    const windy = clamp(length(field.uniforms.wind ?? vec2(0)).div(9), 0, 1);
    const relief = shading.relief(seat.xz, shape.w, here.w, windy).toVar();
    // Thin snow is soft on bumps of the ground below it and has little of its own shape.
    const body = smoothstep(0.004, 0.05, here.y).toVar();
    const slope = shape.xy.add(relief.xy.mul(body.mul(0.8).add(0.2))).toVar();
    const dip = relief.z.mul(body).toVar(), hollow = clamp(shape.z.add(dip.mul(0.7)), 0, 1).toVar();

    material.colorNode = vec4(shading.colour({ slope, depth: here.y, trampled: here.w, hollow, footprint: shape.w }), 1);
    material.roughnessNode = shading.roughness;
    material.metalnessNode = shading.metalness;
    material.normalNode = shading.normal(slope);
    // A hollow sees less of the sky, but white walls throw most of it back.
    material.aoNode = mix(float(1), float(0.62), hollow);

    // Which pixels are snow: those whose own support is the one the net stands on here, and
    // where the cover gets thin, those between the tufts and stones.
    material.maskNode = Fn(() => {
        const at = seat.xz.toVar();
        const tuft = shading.noise(at.mul(13), float(21)).x.mul(0.6).add(shading.noise(at.mul(41), float(22)).x.mul(0.4));
        const grain = mix(tuft, float(0.5), smoothstep(0.01, 0.04, shape.w)).toVar();
        return seat.w.greaterThan(0.5).and(here.y.greaterThan(grain.mul(0.022).add(0.002)));
    })();

    // Prints, tracks and heaps throw their own shadow: a short walk toward the sun over the
    // snow. Walls and roofs are left to the shadow map.
    const sunlit = (toward) => Fn(([l]) => {
        const lit = float(1).toVar(), at = seat.xz.toVar(), h = here.x.add(here.y).toVar(), own = here.x.toVar(), pixel = shape.w.toVar();
        If(pixel.lessThan(0.035).and(l.y.greaterThan(0.005)), () => {
            const flat = max(length(l.xz), 1e-3).toVar(), way = l.xz.div(flat).toVar(), rise = l.y.div(flat).toVar(), over = float(0).toVar();
            for (let i = 0; i < shadowSteps; i++) {
                const d = 0.034 * 1.52 ** i, q = both(at.add(way.mul(d))).toVar();
                const above = q.x.add(q.y).sub(h).sub(rise.mul(d)).div(0.006 + d * 0.07);
                over.assign(max(over, select(abs(q.x.sub(own)).lessThan(0.45), above, 0)));
            }
            lit.assign(mix(smoothstep(0, 1, over).oneMinus(), float(1), smoothstep(0.018, 0.035, pixel)));
        });
        return lit;
    })(toward);
    shading.light(material, { sunlit, dip, footprint: shape.w });

    const mesh = new T.Mesh(geometry, material);
    mesh.name = 'snow'; mesh.frustumCulled = false; mesh.renderOrder = -5;
    mesh.receiveShadow = true; mesh.castShadow = false;
    const stats = { triangles: 0, squares: 0, allSquares: squares.length, cell, largest, reach };
    const frustum = new T.Frustum(), view = new T.Matrix4(), box = new T.Box3(), stand = new T.Vector3();
    let disposed = false;
    return {
        mesh, material, stats,
        update(camera) {
            if (disposed) return;
            camera.updateWorldMatrix(true, false);
            stand.setFromMatrixPosition(camera.matrixWorld);
            eye.value.set(stand.x, stand.z);
            view.copy(camera.matrixWorld).invert().premultiply(camera.projectionMatrix);
            frustum.setFromProjectionMatrix(view, camera.coordinateSystem, camera.reversedDepth);
            const cx = Math.round(stand.x / largest) * largest, cz = Math.round(stand.z / largest) * largest;
            let n = 0;
            for (const lower of [0, 1]) for (const s of squares) {
                const x = cx + s.x, z = cz + s.z;
                box.min.set(x, stand.y - 40, z); box.max.set(x + s.wide, stand.y + 25, z + s.wide);
                if (!frustum.intersectsBox(box)) continue;
                rings[n * 4] = x; rings[n * 4 + 1] = z; rings[n * 4 + 2] = s.size; rings[n * 4 + 3] = lower; n++;
            }
            ringAttribute.clearUpdateRanges(); ringAttribute.addUpdateRange(0, n * 4); ringAttribute.needsUpdate = true;
            geometry.instanceCount = n;
            stats.squares = n; stats.triangles = n * SQUARE * SQUARE * 2;
        },
        dispose() { if (disposed) return; disposed = true; geometry.dispose(); material.dispose(); },
    };
}
