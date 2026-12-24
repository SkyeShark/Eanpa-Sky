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
//
// What a pixel pays: open snow about 20 looks into the field. Only near an edge does it ask
// for the ground's height again, only beside prints does it follow the eye and the sun.
const SQUARE = 16;

export function makeSnowSurface(T, { field, shading, quality = {} } = {}) {
    const { Fn, If, Loop, Break, float, vec2, vec3, vec4, uniform, max, min, abs, mix, clamp, smoothstep, fract, select, length, normalize, dot } = T;
    const cell = quality.cell ?? 0.04, levels = Math.max(2, quality.levels ?? 4);
    const side = Math.max(4, Math.round((quality.side ?? 12) / 4) * 4), largest = cell * 2 ** (levels - 1);
    // The field's snow fades out before the border of its window: farther out there is nothing to draw.
    const reach = quality.reach ?? (field.stats?.radius ?? 24) * 0.79 + largest;
    const shadowSteps = quality.shadowSteps ?? 8, raySteps = quality.raySteps ?? 14;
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
    const pass = (type, name) => T.varyingProperty(type, name);
    // Where in the field a corner was looked up (not quite where it stands, for a cover hangs over an edge),
    // height and slope of the ground there, size of its cell (negative on the lower side), depth of snow, 1 beside an edge.
    const vAt = pass('vec2', 'vSnowAt'), vSupport = pass('float', 'vSnowSupport'), vLean = pass('vec2', 'vSnowLean');
    const vCell = pass('float', 'vSnowCell'), vDeep = pass('float', 'vSnowDeep'), vEdge = pass('float', 'vSnowEdge');
    /** Depth as it is drawn: it runs out softly at the border of the field's window. */
    const depthOf = (lying) => lying.x.mul(lying.w);
    const jumpOver = (size) => size.mul(1.3).add(0.06);
    // The eight places around a corner, one after the other.
    const turn = (d) => d.assign(clamp(vec2(d.x.sub(d.y), d.x.add(d.y)), -1, 1));
    const quarter = (d) => d.assign(vec2(d.y.negate(), d.x));
    /** Slope of the ground as snow of some thickness shows it; what lies beyond a jump does not count. */
    const leanAt = Fn(([p, own, wide]) => {
        const sum = vec2(0).toVar(), n = vec2(1e-4).toVar(), d = vec2(1, 0).toVar(), limit = jumpOver(wide).toVar();
        Loop(4, () => {
            const rise = field.support(p.add(d.mul(wide))).sub(own).toVar(), counts = select(abs(rise).lessThan(limit), float(1), float(0)).toVar();
            sum.addAssign(d.mul(rise.mul(counts))); n.addAssign(abs(d).mul(counts));
            quarter(d);
        });
        return sum.div(n.mul(wide));
    });
    /** 1 where the eye follows its ray down into prints, 0 where the net itself is lowered into them */
    const closeBy = (xz) => smoothstep(4.5, 7, length(xz.sub(eye))).oneMinus();
    const place = Fn(() => {
        // Counted in whole cells of the smallest size, so that squares and rings which share a corner
        // get the very same numbers for it: a difference in the last digit shows as a row of dots.
        const size = ring.z.toVar(), whole = T.round(ring.xy.add(T.positionGeometry.xz.mul(size)).div(cell)).toVar(), flat = whole.mul(cell).toVar();
        const away = max(abs(flat.x.sub(eye.x)), abs(flat.y.sub(eye.y)));
        const edge = size.mul(side * SQUARE / 2).sub(largest / 2).toVar();
        const slide = clamp(away.sub(edge.mul(0.7)).div(edge.mul(0.3)), 0, 1).mul(size.lessThan(largest * 0.75).select(1, 0)).toVar();
        flat.assign(whole.sub(fract(T.positionGeometry.xz.mul(0.5)).mul(2).mul(T.round(size.div(cell))).mul(slide)).mul(cell));

        const own = field.support(flat).toVar(), height = own.toVar(), at = flat.toVar(), stand = flat.toVar(), limit = jumpOver(size).toVar();
        const lies = field.lying(flat).toVar(), deep = depthOf(lies).toVar(), pressed = lies.y.toVar(), hang = float(0).toVar();
        // Thick snow shows no small bumps of the ground below it.
        const wide = max(size, clamp(deep.mul(0.7), 0.05, 0.16)).toVar(), lean = leanAt(flat, own, wide).toVar();
        const lower = ring.w.toVar(), way = lower.mul(-2).add(1).toVar();       // look up for the upper side, down for the lower
        const toward = vec2(0).toVar(), most = float(0).toVar(), best = vec2(0).toVar(), beside = float(0).toVar(), turned = vec2(1, 0).toVar();
        const wider = max(size, 0.17).toVar();
        Loop(8, () => {
            const d = turned.mul(size).toVar(), rise = field.support(flat.add(d)).sub(own).toVar(), jump = rise.mul(way).toVar();
            toward.addAssign(select(jump.greaterThan(limit), d, vec2(0)));
            best.assign(select(jump.greaterThan(max(limit, most)), d, best));
            most.assign(max(most, jump));
            if (raySteps > 0) pressed.assign(min(pressed, field.lying(flat.add(d)).y));
            // An edge within a hand's breadth: the pixels here have to look twice.
            const e = turned.mul(wider), off = abs(field.support(flat.add(e)).sub(own).sub(dot(lean, e)));
            beside.assign(max(beside, select(off.greaterThan(wider.mul(0.35).add(0.05)).or(abs(rise).greaterThan(limit)), float(1), float(0))));
            turn(turned);
        });
        // Over a print close by the net stays as high as the snow nobody touched, but for places where everything
        // around is pressed as well. The eye's ray goes down from there: the walls stand as steep as the
        // field has them, whatever the size of the cells.
        if (raySteps > 0) deep.addAssign(max(lies.y.sub(max(pressed, 0)), 0).mul(lies.w).mul(closeBy(flat)));
        If(most.greaterThan(limit), () => {
            // Straight toward the edge where there is one side to go to, else to the greatest jump.
            const far = max(abs(toward.x), abs(toward.y)).toVar();
            const line = select(far.greaterThan(size.mul(0.5)), toward.div(max(far, 1e-5)).mul(size), best).toVar();
            const near = float(0).toVar(), beyond = float(1).toVar();
            Loop(5, () => {
                const middle = near.add(beyond).mul(0.5).toVar();
                const over = field.support(flat.add(line.mul(middle))).sub(own).mul(way).greaterThan(limit.mul(0.5)).toVar();
                beyond.assign(select(over, middle, beyond)); near.assign(select(over, near, middle));
            });
            const there = flat.add(line.mul(beyond)).toVar();
            // On its rim the upper side comes down to what it lies on; the depth in the field runs in steps there.
            at.assign(there); height.assign(field.support(there)); deep.assign(depthOf(field.lying(there)).mul(lower));
            lean.assign(leanAt(there, height, wide));
            // The lower side goes on into the wall, which hides its end. The upper side ends at
            // the edge, or a little beyond it: thick snow creeps over the eaves.
            const inward = normalize(line).toVar(), thick = depthOf(field.lying(there.add(inward.mul(0.3)))).toVar();
            const over = clamp(thick.sub(0.05).mul(0.3), 0, 0.07).mul(lower.oneMinus()).toVar();
            stand.assign(mix(there.sub(inward.mul(over)), flat, lower));
            hang.assign(over.mul(0.8));         // and hangs down a little beyond it
        });
        vSupport.assign(height); vCell.assign(size.mul(way)); vAt.assign(at); vDeep.assign(deep); vLean.assign(lean); vEdge.assign(beside);
        return vec3(stand.x, height.add(deep).add(size.mul(slide.add(1)).mul(0.012).add(0.002)).sub(hang), stand.y);
    });

    // ---- what a pixel sees
    const material = new T.MeshStandardNodeMaterial({ side: T.DoubleSide });
    material.name = 'snow with thickness';
    material.depthFunc = T.LessDepth;       // where both sides are the same, the second one is not shaded again
    material.positionNode = place();
    const texel = Math.max(0.02, field.texel ?? quality.texel ?? 0.032), fineTexel = Math.min(texel, field.stats?.nearTexel ?? texel), fineRadius = field.stats?.nearRadius ?? 8;
    const footprint = shading.pixel();
    const edgy = () => vEdge.greaterThan(0.002);
    /** Snow at q, seen from a place on this side of the net: beyond a jump `instead` is the answer. */
    const deepAt = (q, lying, instead) => {
        const deep = depthOf(lying).toVar();
        If(edgy(), () => {
            const way = q.sub(vAt), off = abs(field.support(q).sub(vSupport).sub(dot(vLean, way)));
            deep.assign(select(off.lessThan(length(way).mul(0.3).add(0.07)), deep, instead));
        });
        return deep;
    };
    // How badly the ground at a place agrees with the net. A round flank stands higher than the straight
    // line of the net between two corners: that is still the same body, so it only counts on the lower side.
    const misfit = (ground) => {
        const under = vSupport.sub(ground).toVar();
        return select(vCell.greaterThan(0), max(under, under.negate().sub(vDeep).sub(0.04)), abs(under));
    };
    /** x y: where to look in the field, z: 1 where this side of the net belongs to the snow here */
    const root = Fn(() => {
        const at = vAt.toVar(), fits = float(1).toVar();
        // Triangles that hang between a rim and the ground beyond it are steeper than anything snow lies on.
        const steep = T.fwidth(vSupport).div(max(T.fwidth(vAt.x).add(T.fwidth(vAt.y)), 1e-5)).toVar();
        If(edgy(), () => {
            const allowed = abs(vCell).mul(0.6).add(0.05).toVar(), off = misfit(field.support(at)).toVar();
            // One texel beyond an edge the neighbour answers: the snow goes on up to the wall.
            If(off.greaterThan(allowed), () => {
                const from = at.toVar(), d = vec2(1, 0).toVar();
                Loop(4, () => {
                    const q = from.add(d.mul(texel * 1.3)).toVar(), o = misfit(field.support(q)).toVar(), closer = o.lessThan(off).toVar();
                    at.assign(select(closer, q, at)); off.assign(select(closer, o, off));
                    quarter(d);
                });
            });
            // Under eaves no wall hides where the lower side ends: there it stops along the edge, not in teeth.
            const past = length(T.positionWorld.xz.sub(vAt));
            fits.assign(select(steep.lessThan(1.5).and(off.lessThan(allowed)).and(vCell.greaterThan(0).or(past.lessThan(texel * 1.8))), float(1), float(0)));
        });
        return vec3(at, fits);
    })().toVar();
    /** x: mean depth a hand's breadth away, y: how much has been pressed or pushed up near here */
    const around = Fn(() => {
        const own = field.lying(root.xy).toVar(), deep = depthOf(own).toVar(), mean = float(0).toVar(), marked = max(abs(own.y), own.z.mul(0.1)).toVar(), d = vec2(0.10, 0.045).toVar();
        Loop(4, () => {
            const q = root.xy.add(d).toVar(), l = field.lying(q).toVar();
            marked.assign(max(marked, abs(l.y)));
            mean.addAssign(deepAt(q, l, deep));
            quarter(d);
        });
        return vec2(mean.mul(0.25), marked);
    })().toVar();
    // The net is coarser than a print. Beside one the eye's ray goes on, from a little above the
    // net down to where it really meets the snow, and there it is shaded.
    const seat = Fn(() => {
        const at = root.xy.toVar();
        if (raySteps > 0) {
            const near = closeBy(vAt).toVar();
            If(around.y.greaterThan(0.003).and(near.greaterThan(0)).and(root.z.greaterThan(0.5)), () => {
                const ray = T.positionWorld.sub(T.cameraPosition).normalize().toVar();
                const falls = dot(vLean, ray.xz).sub(ray.y).toVar();            // how fast the ray nears the ground
                const way = ray.xz.div(max(falls, 0.14)).toVar();                // how far it goes while it sinks a metre
                // from a little above, for rims stand up, to the deepest that was pressed near here
                const step = around.y.add(0.035).div(raySteps).toVar(), sunk = float(-0.025).toVar(), before = float(-0.025).toVar();
                const last = float(0.025).toVar(), over = float(0.025).toVar();
                Loop(raySteps + 1, () => {
                    const q = root.xy.add(way.mul(sunk)).toVar();
                    over.assign(vDeep.sub(sunk).sub(deepAt(q, field.lying(q), vDeep)));
                    If(over.lessThan(0), () => { Break(); });
                    before.assign(sunk); last.assign(over); sunk.addAssign(step);
                });
                const hit = select(over.lessThan(0), mix(before, sunk, last.div(max(last.sub(over), 1e-4)).clamp()), before).toVar();
                at.assign(root.xy.add(way.mul(hit).mul(near).mul(smoothstep(0.02, 0.09, falls))));
            });
        }
        return at;
    })().toVar();
    /** x: depth, y: how deep the place lies between its surroundings, z: trampled */
    const here = Fn(() => {
        const l = field.lying(seat).toVar(), deep = deepAt(seat, l, vDeep).toVar();
        return vec3(deep, smoothstep(0.03, 0.95, max(around.x.sub(deep), 0).div(0.11)), l.z);
    })().toVar();
    /** x y: slope of the sheet, z: size of a pixel in metres */
    const shape = Fn(() => {
        const pixel = footprint.toVar(), distance = length(T.positionWorld.xz.sub(eye));
        const e = max(pixel.mul(0.8), mix(float(fineTexel), float(texel), smoothstep(fineRadius * 0.72, fineRadius * 0.94, distance))).toVar();
        const sum = vec2(0).toVar(), d = vec2(1, 0).toVar();
        Loop(4, () => {
            const q = seat.add(d.mul(e)).toVar();
            sum.addAssign(d.mul(deepAt(q, field.lying(q), here.x)));
            quarter(d);
        });
        return vec3(clamp(sum.div(e.mul(2)), -4, 4).add(vLean), pixel);
    })().toVar();
    const windy = clamp(length(field.uniforms.wind ?? vec2(0)).div(9), 0, 1);
    const relief = shading.relief(seat, shape.z, here.z, windy).toVar();
    // Thin snow is soft on bumps of the ground below it and has little of its own shape.
    const body = smoothstep(0.004, 0.05, here.x).toVar();
    const slope = shape.xy.add(relief.xy.mul(body.mul(0.8).add(0.2))).toVar();
    const dip = relief.z.mul(body).toVar(), hollow = clamp(here.y.add(dip.mul(0.7)), 0, 1).toVar();

    // Under the round face of a rim comes less and less light, and below it a line that is nearly dark.
    const rim = Fn(() => {
        const open = float(1).toVar();
        If(edgy().and(vCell.greaterThan(0)).and(around.x.greaterThan(0.03)), () => {
            const part = here.x.div(max(around.x, 0.03)).toVar();
            open.assign(smoothstep(0.02, 0.85, part).mul(0.42).add(0.58).mul(smoothstep(0, 0.022, here.x).mul(0.6).add(0.4)));
        });
        return open;
    })().toVar();
    // From below, the underside of a cover that hangs over the eaves: a dark, blue line.
    const under = select(T.frontFacing, vec3(1), vec3(0.36, 0.40, 0.45));
    material.colorNode = vec4(shading.colour({ slope, depth: here.x, trampled: here.z, hollow, footprint: shape.z }).mul(under).mul(mix(vec3(0.63, 0.66, 0.70), vec3(1), rim)), 1);
    material.roughnessNode = shading.roughness;
    material.metalnessNode = shading.metalness;
    material.normalNode = shading.normal(slope);
    // A hollow sees less of the sky, but white walls throw most of it back.
    material.aoNode = mix(float(1), float(0.76), hollow).mul(rim);

    // Which pixels are snow: those whose own support is the one the net stands on here, and
    // where the cover gets thin, those between the tufts and stones.
    material.maskNode = Fn(() => {
        const thin = here.x.lessThan(0.026).toVar(), grain = float(0.5).toVar();
        If(thin.and(shape.z.lessThan(0.04)), () => {
            const tuft = shading.noise(seat.mul(13), float(21)).x.mul(0.6).add(shading.noise(seat.mul(41), float(22)).x.mul(0.4));
            grain.assign(mix(tuft, float(0.5), smoothstep(0.01, 0.04, shape.z)));
        });
        return root.z.greaterThan(0.5).and(here.x.greaterThan(grain.mul(0.022).add(0.002)));
    })();

    // Prints, tracks and heaps throw their own shadow: a short walk toward the sun over the
    // snow. Walls and roofs are left to the shadow map.
    const sunlit = (toward) => Fn(([l]) => {
        const lit = float(1).toVar();
        If(around.y.greaterThan(0.003).and(shape.z.lessThan(0.03)).and(l.y.greaterThan(0.005)), () => {
            const flat = max(length(l.xz), 1e-3).toVar(), way = l.xz.div(flat).toVar(), over = float(0).toVar(), d = float(0.013).toVar();
            // how fast the light rises above the slope that the snow lies on
            const rise = l.y.div(flat).sub(dot(vLean, way)).toVar(), own = here.x.toVar();
            Loop(shadowSteps, () => {
                const q = seat.add(way.mul(d)).toVar(), wall = deepAt(q, field.lying(q), float(0)).sub(own).sub(rise.mul(d));
                over.assign(max(over, wall.div(d.mul(0.07).add(0.004))));
                d.mulAssign(1.58);
            });
            lit.assign(mix(smoothstep(0, 1, over).oneMinus(), float(1), smoothstep(0.018, 0.03, shape.z)));
        });
        return lit;
    })(toward);
    shading.light(material, { sunlit: shadowSteps > 0 ? sunlit : null, dip, footprint: shape.z });

    const mesh = new T.Mesh(geometry, material);
    mesh.name = 'snow'; mesh.frustumCulled = false; mesh.renderOrder = -5;
    mesh.receiveShadow = true; mesh.castShadow = false;
    const stats = { triangles: 0, squares: 0, allSquares: squares.length, cell, largest, reach };
    const frustum = new T.Frustum(), view = new T.Matrix4(), box = new T.Box3(), stand = new T.Vector3();
    let disposed = false;
    // Ripples are laid by the wind that blows while snow comes down. They keep their direction and
    // their places: a wind that turns later only wears them away.
    const ripple = shading.uniforms?.ripple?.value ?? new T.Vector2(), air = new T.Vector2(1, 0);
    let strength = 0, counted = 0, lay = false;
    const ripples = () => {
        const { wind, fallen, depth } = field.uniforms, speed = wind?.value.length() ?? 0, now = fallen?.value ?? 0, t = Math.max(0, Math.min(1, (speed - 4) / 6));
        const lies = (depth?.value ?? 0) > 0.004, wanted = t * t * (3 - 2 * t);
        if (strength < 0.02 && speed > 0.5) air.copy(wind.value).divideScalar(speed);
        if (!lies) strength = 0;
        else if (!lay) strength = wanted;
        else strength += (wanted - strength) * (1 - Math.exp(-Math.max(0, now - counted) / 0.03));
        lay = lies; counted = now; ripple.copy(air).multiplyScalar(strength);
    };
    return {
        mesh, material, stats,
        update(camera) {
            if (disposed) return;
            ripples();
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
