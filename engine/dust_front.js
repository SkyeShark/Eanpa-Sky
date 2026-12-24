// The leading edge of a dust storm: a rolling wall a kilometre high that comes
// with the wind. Behind it the ground mist takes over (see ground_mist.js, whose
// `front` holds the same plane), so once the wall has passed, the viewer simply
// stands in the dust.
//
// One upright card stands where the wall is and each view ray is walked through
// the slab behind it. Land in front hides it, land behind is hidden by it.
import { cloudShapeTextures } from './cloud_shapes.js';

export function makeDustFront(T, { sky, mist, name = 'dust front', steps = 34 }) {
    const { uniform, Fn, vec3, vec4, float, If, Loop, Break, mix, smoothstep, clamp, max, exp, dot, normalize } = T;
    const shapes = cloudShapeTextures(T), billows = T.texture3D(shapes.billows), detail = T.texture3D(shapes.detail);
    const shared = (value) => { const node = uniform(value); return T.frameGroup ? node.setGroup(T.frameGroup) : node; };
    const u = {
        strength: shared(0), height: shared(900), depth: shared(520), ground: shared(0),
        roll: shared(0),                               // how far the rolls have turned (m)
        color: shared(new T.Vector3(0.62, 0.43, 0.27)),
    };
    const su = sky.uniforms, plane = mist.uniforms.front;   // x, z: the way it moves, y: where along that, w: on

    const color = Fn(() => {
        const org = T.cameraPosition, dir = normalize(T.positionWorld.sub(org)).toVar();
        const way = vec3(plane.x, 0, plane.z).toVar(), across = vec3(plane.z.negate(), 0, plane.x).toVar();
        // distance ahead of the wall, shrinking along the ray at `speed`
        const ahead = dot(org, way).sub(plane.y).toVar(), speed = dot(dir, way).negate().toVar();
        const out = vec4(0).toVar();
        If(speed.greaterThan(0.02).and(ahead.greaterThan(-20)), () => {
            const bulge = float(190);
            const t = max(ahead.sub(bulge).div(speed), 0).toVar();
            const stride = u.depth.add(bulge).div(speed).min(2600).div(steps).toVar();
            const radiance = vec3(0).toVar(), through = float(1).toVar();
            const skylight = mix(su.horizon, su.zenith, 0.4).mul(0.72).toVar();
            const sun = su.cloudLightColor.mul(clamp(su.celestialVisibility, 0, 1)).mul(0.05).toVar();
            const facing = clamp(dot(way, su.cloudLightDir).mul(0.5).add(0.5), 0, 1);
            Loop({ start: 0, end: steps, type: 'int' }, () => {
                If(through.lessThan(0.015), () => { Break(); });
                const p = org.add(dir.mul(t)).toVar();
                const inside = plane.y.sub(dot(p, way)).toVar();        // metres behind the plane
                const y = p.y.sub(u.ground).toVar(), side = dot(p, across);
                // the face rolls forward and down, like a wave that never breaks
                const at = vec3(side, y.add(u.roll.mul(0.55)), inside.add(u.roll)).div(1250);
                const lumps = billows.sample(at).level(0).toVar();
                const fine = detail.sample(vec3(side, y.add(u.roll.mul(0.8)), inside.add(u.roll)).div(330)).level(0).toVar();
                const relief = lumps.r.mul(0.46).add(lumps.g.mul(0.30)).add(fine.r.mul(0.24)).toVar();
                const top = u.height.mul(float(1.28).sub(relief.mul(0.75)));
                // the foot runs ahead as a low nose, the crest leans back
                const lean = smoothstep(0, 1, y.div(u.height)).mul(230).sub(smoothstep(0.0, 0.32, y.div(u.height)).oneMinus().mul(120));
                const body = inside.add(bulge.mul(float(0.52).sub(relief)).mul(2)).sub(lean);
                const density = smoothstep(0, 90, body).mul(smoothstep(top.sub(150), top, y).oneMinus()).mul(u.strength).toVar();
                If(density.greaterThan(0.002), () => {
                    const crease = smoothstep(0.40, 0.72, relief);
                    const rise = clamp(y.div(u.height), 0, 1);
                    const light = skylight.mul(mix(float(0.42), float(1.05), rise)).add(sun.mul(facing.mul(mix(float(0.7), float(1.5), rise))))
                        .mul(crease.mul(-0.55).add(1.12));
                    const step = exp(density.mul(stride).mul(-0.012));
                    radiance.addAssign(u.color.mul(light).mul(through).mul(step.oneMinus()));
                    through.mulAssign(step);
                });
                t.addAssign(stride);
            });
            // the air between, and a soft way out as the wall reaches the viewer
            const cover = through.oneMinus().mul(smoothstep(-20, 60, ahead)).toVar();
            const air = exp(t.div(su.hazeDist).pow(1.5).negate());
            const lit = radiance.mul(smoothstep(-20, 60, ahead));
            out.assign(vec4(mix(su.horizon.mul(cover), lit, air).mul(su.solarSkyVisibility), cover));
        });
        return out;
    });

    const material = new T.MeshBasicNodeMaterial({
        transparent: true, depthWrite: false, depthTest: true, fog: false, side: T.DoubleSide, forceSinglePass: true, premultipliedAlpha: false,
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
