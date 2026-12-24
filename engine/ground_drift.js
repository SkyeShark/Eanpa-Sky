// What a gale drives along the ground: sand, loose snow, the spray of heavy rain.
// Long low ribbons that run with the wind, a hand to a man high, thick and thin
// by turns. Each is one strip that follows the land and turns its side to the
// viewer. They hang in the world like the rain (tiles that stand ahead of the
// viewer) and are drawn as its child, so they come and go with it.

/**
 * uniforms: the weather's own (wind, viewer, light); surfaceField: where the ground is;
 * light: colour of driven snow as a node. Returns a mesh.
 */
export function makeGroundDrift(T, { uniforms: u, surfaceField, thickness, light, tile = 45, count = 260 }) {
    const { Fn, vec2, vec3, float, uint, instanceIndex, positionGeometry, uv, mix, max, abs, fract, floor, smoothstep, clamp, exp, sin, cos, normalize, length, varying } = T;
    const hash = (k) => T.hash(uint(instanceIndex).add(uint(Math.imul(k + 40, 0x9e3779b9) >>> 0)));
    const material = new T.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: T.DoubleSide, forceSinglePass: true });
    material.name = 'weather_ground_drift';

    const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(hash);
    const wind = u.windVec.div(max(length(u.windVec), 0.01));
    const ahead = T.cross(u.camUp, u.camRight).mul(0.42 * tile);
    const cx = u.camPos.x.add(ahead.x), cz = u.camPos.z.add(ahead.z);
    const fx = fract(a.add(u.windOffset.x.sub(cx).div(tile))).sub(0.5), fz = fract(b.add(u.windOffset.z.sub(cz).div(tile))).sub(0.5);
    const edge = smoothstep(0.72, 1, max(abs(fx), abs(fz)).mul(2)).oneMinus();
    const long = c.mul(7).add(5), tall = d.mul(d).mul(0.85).add(0.22);
    const along = positionGeometry.x.mul(long);
    // it wavers a little from the line of the wind, more as it runs on
    const waver = sin(u.time.mul(e.mul(1.3).add(1.2)).add(along.mul(0.55)).add(e.mul(40))).mul(0.16);
    const flat = vec3(cx.add(fx.mul(tile)).add(wind.x.mul(along)).sub(wind.z.mul(waver)), u.camPos.y, cz.add(fz.mul(tile)).add(wind.z.mul(along)).add(wind.x.mul(waver)));
    const hit = surfaceField.impactAt(flat);
    const foot = mix(u.camPos.y.sub(1.75), hit.y, hit.w);
    const at = vec3(flat.x, foot, flat.z), toIt = at.sub(T.cameraPosition), dist = max(length(toIt), 0.1), view = toIt.div(dist);
    // The strip stands upright seen from the side and lies down seen from above.
    const side = normalize(T.cross(wind, view).add(vec3(0, 1e-3, 0))), up = side.mul(T.sign(side.y.add(1e-4)));
    material.positionNode = at.add(vec3(0, 0.04, 0)).add(up.mul(positionGeometry.y.add(0.42).mul(tall)));

    const noise = Fn(([p]) => {
        const cell = floor(p), f = fract(p), s = f.mul(f).mul(f.mul(-2).add(3));
        const at = (x, y) => { const q = fract(cell.add(vec2(x, y)).mul(vec2(0.1031, 0.1137))).toVar(), r = q.add(T.dot(q, vec2(q.y, q.x).add(33.33))); return fract(r.x.add(r.y).mul(r.x).mul(7.13)); };
        return mix(mix(at(0, 0), at(1, 0), s.x), mix(at(0, 1), at(1, 1), s.x), s.y);
    });
    const kind = max(u.sandK, u.snowK);
    // loose snow and sand from a fresh wind on, spray only in a gale
    const blow = smoothstep(mix(float(9), float(5), kind), mix(float(22), float(14), kind), length(u.windVec)).mul(mix(float(0.30), float(1), kind)).mul(clamp(u.rainK, 0, 1));
    const strength = varying(blow.mul(edge).mul(e.mul(0.6).add(0.5)).mul(smoothstep(1.2, 3.5, dist)).mul(exp(dist.mul(thickness).mul(-1.4)))
        .mul(sin(u.time.mul(a.mul(0.25).add(0.22)).add(b.mul(6.28))).mul(0.35).add(0.65)));
    const run = varying(vec2(along.mul(0.42).sub(u.time.mul(1.1)).add(c.mul(90)), d.mul(50).add(positionGeometry.y.mul(tall).mul(5.2))));
    const body = noise(run).mul(0.62).add(noise(run.mul(vec2(2.3, 3.1)).add(11.3)).mul(0.38));
    const across = uv().y, ends = uv().x.mul(uv().x.oneMinus()).mul(4);
    const outline = smoothstep(0, 0.30, across).mul(smoothstep(0.30, 1, across).oneMinus()).mul(ends.mul(ends.mul(-1).add(2)));
    material.opacityNode = smoothstep(0.30, 0.88, body).mul(outline).mul(strength).mul(0.55);
    material.colorNode = varying(mix(light, u.rainColor.mul(u.rainLight), u.sandK));

    const mesh = Object.assign(new T.Mesh(new T.PlaneGeometry(1, 1, 7, 1), material), { count, name: 'weather_ground_drift', frustumCulled: false, renderOrder: 1 });
    Object.assign(mesh.userData, { noWet: true, noSupportCheck: true, noCloudShadow: true, noSSR: true, noSSRSource: true });
    return mesh;
}
