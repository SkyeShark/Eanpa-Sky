// The leading edge of a dust storm: a rolling wall a kilometre high that comes
// with the wind. Behind it the ground mist takes over (see ground_mist.js, whose
// `front` holds the same plane), so once the wall has passed, the viewer simply
// stands in the dust.
//
// One upright card stands where the wall is and each view ray is walked through
// the slab behind it. Land in front hides it, land behind is hidden by it.
import { cloudShapeTextures } from './cloud_shapes.js';

export function makeDustFront(T, { sky, mist, name = 'dust front', steps = 44 }) {
    const { uniform, Fn, vec2, vec3, vec4, float, If, Loop, Break, mix, smoothstep, clamp, max, exp, sin, dot, normalize } = T;
    const shapes = cloudShapeTextures(T), billows = T.texture3D(shapes.billows), detail = T.texture3D(shapes.detail);
    const shared = (value) => { const node = uniform(value); return T.frameGroup ? node.setGroup(T.frameGroup) : node; };
    const u = {
        strength: shared(0), height: shared(900), ground: shared(0),
        roll: shared(0),                               // how far the rolls have turned (m)
        color: shared(new T.Vector3(0.62, 0.43, 0.27)),
    };
    const su = sky.uniforms, plane = mist.uniforms.front;   // x, z: the way it moves, y: where along that, w: on
    const SLAB = 1150, OUT = 480;                      // metres a ray is followed, metres the boldest lobes stand in front of the plane

    // How far the front stands out at a place (m), and how deep in a crease it lies: round
    // lobes at four sizes, drawn out upward, that roll forward and down. The smaller ones
    // are carried aside by slow noise, or the pattern would show its cells.
    const outward = Fn(([side, y, inside]) => {
        const q = vec3(side, y.mul(0.55).add(u.roll.mul(0.5)), inside.mul(0.8).add(u.roll)).toVar();
        q.addAssign(vec3(sin(q.y.div(210).add(sin(q.x.div(433)).mul(1.7))), sin(q.x.div(260).add(sin(q.z.div(407)).mul(1.9))), 0).mul(60));
        const large = billows.sample(q.div(1900)).level(0).toVar();
        const small = detail.sample(q.add(vec3(1, 0.6, -0.8).mul(large.a.sub(0.5).mul(120))).div(600).add(0.37)).level(0).toVar();
        const f = vec4(large.r, large.g, small.r, small.g), hollow = f.mul(f).toVar();
        return vec2(dot(hollow.oneMinus(), vec4(190, 100, 52, 22)), dot(hollow, vec4(0.34, 0.32, 0.22, 0.12)));
    });
    /** the wall is higher here and lower there, and its line bends, over kilometres: 0..1 */
    const broad = (side) => sin(side.div(790).add(sin(side.div(1310)).mul(1.4))).mul(0.25).add(sin(side.div(370).add(2.1)).mul(0.10)).add(0.5);

    const color = Fn(() => {
        const org = T.cameraPosition, dir = normalize(T.positionWorld.sub(org)).toVar();
        const way = vec3(plane.x, 0, plane.z).toVar(), across = vec3(plane.z.negate(), 0, plane.x).toVar();
        // distance ahead of the wall, shrinking along the ray at `speed`
        const ahead = dot(org, way).sub(plane.y).toVar(), speed = dot(dir, way).negate().toVar();
        const out = vec4(0).toVar();
        If(speed.greaterThan(0.02).and(ahead.greaterThan(-20)), () => {
            const t = max(ahead.sub(OUT).div(speed), 0).toVar(), stride = float(SLAB).div(speed).min(3200).div(steps).toVar();
            const through = float(1).toVar(), distance = float(0).toVar(), hollow = float(0).toVar();
            t.addAssign(stride.mul(0.5));
            Loop({ start: 0, end: steps, type: 'int' }, () => {
                If(through.lessThan(0.015), () => { Break(); });
                const p = org.add(dir.mul(t)).toVar(), side = dot(p, across).toVar(), y = p.y.sub(u.ground).toVar(), inside = plane.y.sub(dot(p, way)).toVar();
                const lobe = outward(side, y, inside).toVar(), wide = broad(side).toVar(), h = y.div(u.height).toVar();
                // the foot runs ahead as a low nose, the crest leans back
                const lean = smoothstep(0.05, 1.15, h).mul(330).sub(smoothstep(0, 0.22, h).oneMinus().mul(90));
                const body = inside.sub(lean).add(lobe.x).sub(130).add(wide.sub(0.5).mul(420));
                const under = u.height.mul(wide.mul(0.42).add(0.74)).add(lobe.x.sub(150).mul(0.40)).sub(y);
                const density = smoothstep(0, 120, body).mul(smoothstep(0, 130, under)).mul(u.strength);
                const left = exp(density.mul(stride).mul(-0.012)).toVar(), gain = through.mul(left.oneMinus()).toVar();
                distance.addAssign(gain.mul(t));
                hollow.addAssign(gain.mul(lobe.y));
                through.mulAssign(left);
                t.addAssign(stride);
            });
            const cover = through.oneMinus().toVar();
            If(cover.greaterThan(0.002), () => {
                // The light is worked out once, where most of what is seen lies. Dust is soft:
                // slopes are taken over tens of metres, and creases are averaged along the ray.
                const away = distance.div(cover).toVar(), p = org.add(dir.mul(away)).toVar();
                const side = dot(p, across).toVar(), y = p.y.sub(u.ground).toVar(), inside = plane.y.sub(dot(p, way)).toVar();
                const e = away.mul(su.tanHalfFov.mul(3).div(T.screenSize.y)).add(60).toVar();
                const here = outward(side, y, inside).x.toVar();
                const slopeX = outward(side.add(e), y, inside).x.sub(here).div(e).toVar(), slopeY = outward(side, y.add(e), inside).x.sub(here).div(e).toVar();
                const normal = normalize(way.sub(across.mul(slopeX)).add(vec3(0, float(0.28).sub(slopeY), 0))).toVar();
                const sun = su.cloudLightColor.mul(clamp(su.celestialVisibility, 0, 1)).mul(0.062).mul(clamp(dot(normal, su.cloudLightDir).mul(0.75).add(0.25), 0, 1));
                const skylight = mix(su.horizon, su.zenith, 0.4).mul(0.80).mul(normal.y.mul(0.425).add(0.575));
                const shade = clamp(hollow.div(cover).sub(0.10), 0, 0.6).mul(-1.5).add(1).mul(mix(float(0.55), float(1), smoothstep(0, 0.42, y.div(u.height))));
                const light = u.color.mul(skylight.add(sun)).mul(shade);
                // the air between, and a soft way out as the wall reaches the viewer
                const air = exp(away.div(su.hazeDist).pow(1.5).negate()), leaving = smoothstep(-20, 60, ahead);
                out.assign(vec4(mix(su.horizon, light, air).mul(su.solarSkyVisibility), 1).mul(cover.mul(leaving)));
            });
        });
        return out;
    });

    const material = new T.MeshBasicNodeMaterial({
        transparent: true, depthWrite: false, depthTest: true, fog: false, side: T.DoubleSide, premultipliedAlpha: false,
        blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor,
        blendEquationAlpha: T.AddEquation, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor,
    });
    material.name = name;
    {
        const rgba = color().toVar();
        material.colorNode = rgba.rgb;
        material.opacityNode = rgba.a;
    }
    const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), material);
    mesh.name = name;
    mesh.frustumCulled = mesh.visible = false;
    mesh.renderOrder = -11;
    Object.assign(mesh.userData, { noWet: true, noSupportCheck: true, noCloudShadow: true, noSSR: true, noSSRSource: true });
    return {
        uniforms: u, mesh, material,
        /** stands the card on the wall; `way` is the unit wind direction, `ahead` metres from the viewer to the wall */
        place(camera, way, ahead, ground) {
            u.ground.value = ground;
            // a little in front of the plane, where the foot of the dust stands on the land
            const near = Math.max(ahead - 140, Math.min(ahead, 20)), x = camera.position.x - way.x * near, z = camera.position.z - way.z * near, tall = u.height.value * 1.6;
            mesh.position.set(x, ground + tall / 2 - 30, z);
            mesh.rotation.set(0, Math.atan2(way.x, way.z), 0);
            mesh.scale.set(Math.max(9000, ahead * 9), tall, 1);
            mesh.updateMatrixWorld();
        },
        dispose() { mesh.parent?.remove(mesh); mesh.geometry.dispose(); material.dispose(); },
    };
}
