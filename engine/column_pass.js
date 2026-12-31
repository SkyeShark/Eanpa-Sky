// A turning column of air that stands in front of the land: the part of a
// tornado below the cloud base with its debris, or a dust devil.
//
// It is one rectangle in screen space, larger than anything that shows, so it
// has no edge of its own. It lies at the depth of the column's near side: land,
// trees and houses in front hide it, land behind is hidden by it, and nothing
// has to read the depth buffer. The part of a tornado above the cloud base is
// drawn with the clouds (cloud_volume.js); both share one density.

/**
 * look({ org, dir, t0, t1, pixel, mu }) returns { radiance, transmittance, distance }. `span`: the stretch of a ray that can meet it.
 * `around()`: metres of air to every side of its axis that the rectangle has to hold, `before(away)`: how far in front of its foot it stands, for a
 * viewer `away` metres from it. (A quarter of its dust: land nearer than that hides the dust which a ray finds below the ground. Whoever stands in the dust
 * has it all around: there it stands farther out.)
 * `below()`: metres that a ray goes on below the land around the foot, which is a plane here and uneven out there. (For something as low as
 * a dust devil none: one would see the dust below the ground lying over the ground in front of it, cut off like a box.)
 */
export function makeColumnPass(T, { sky, mist = null, funnel, look, tall, name = 'column', span: spanOf = funnel.span,
    below = () => funnel.uniforms.dustHeight.mul(0.12), around = () => funnel.uniforms.rTop.value * 1.9 + 40,
    before = (away) => { const R = funnel.uniforms.dustRadius.value; return R * Math.min(0.8, Math.max(0.25, 1.35 - 0.55 * away / R)); } }) {
    const { Fn, vec3, vec4, float, If, max, min, mix, exp, pow, dot, normalize } = T;
    const shared = (value) => { const node = T.uniform(value); return T.frameGroup ? node.setGroup(T.frameGroup) : node; };
    const f = funnel.uniforms, su = sky.uniforms;
    const rect = shared(new T.Vector4(-1, -1, 1, 1)), depthAt = shared(-100);

    const color = Fn(() => {
        const org = T.cameraPosition, out = vec4(0).toVar();
        const view = T.getViewPosition(T.screenUV, float(0.5), T.cameraProjectionMatrixInverse);
        const dir = normalize(T.cameraWorldMatrix.mul(vec4(normalize(view), 0)).xyz).toVar();
        const span = spanOf(org, dir).toVar();
        // down to the land around the foot, up to where the clouds take over
        const up = f.foot.y.add(tall).sub(org.y).div(max(dir.y, 1e-4));
        const t1 = min(span.y, min(funnel.toLand(org, dir, below()), dir.y.lessThan(0).select(float(1e6), up))).toVar();
        If(t1.greaterThan(span.x), () => {
            const pixel = su.tanHalfFov.mul(2).div(T.screenSize.y);
            const it = look({ org, dir, t0: span.x, t1, pixel, mu: dot(su.cloudLightDir, dir) });
            const cover = it.transmittance.oneMinus().toVar(), away = it.distance.div(cover.max(1e-4)).toVar();
            // far air and mist lie in front of it
            const clear = exp(pow(away.div(su.hazeDist), 1.5).negate());
            const lit = mix(sky.tslSkyGradient(dir).mul(cover), vec3(it.radiance), clear).mul(su.solarSkyVisibility).toVar();
            if (mist) {
                const front = mist.veil(org, dir, away).toVar();
                lit.assign(lit.mul(front.a.oneMinus()).add(front.rgb.mul(cover)));
            }
            out.assign(vec4(lit, cover));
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
        const clip = T.cameraProjectionMatrix.mul(vec4(0, 0, depthAt, 1)), at = mix(rect.xy, rect.zw, T.positionGeometry.xy.mul(0.5).add(0.5));
        material.vertexNode = vec4(at.mul(clip.w), clip.z, clip.w);
    }
    const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), material);
    mesh.name = name;
    mesh.frustumCulled = mesh.visible = mesh.castShadow = mesh.receiveShadow = false;
    mesh.renderOrder = -10;                       // over the land, under the rain
    Object.assign(mesh.userData, { noWet: true, noSupportCheck: true, noCloudShadow: true, noSSR: true, noSSRSource: true });

    const corner = new T.Vector4(), foot = new T.Vector3();
    /** Fits the rectangle around everything that shows from this camera. */
    const place = (camera, height) => {
        const lean = f.lean.value, wide = Math.max(lean.length() * 0.62 + f.sway.value.length() + f.bend.value.length() + around(), f.dustRadius.value * 1.7 + lean.length() * 0.45) * 1.05;
        const x = f.foot.value.x + lean.x * 0.45, z = f.foot.value.z + lean.y * 0.45, near = camera.near * 2;
        const low = Math.max(8, f.dustHeight.value * 0.15) + f.tilt.value.length() * f.dustRadius.value * 1.7;     // (on a hillside its dust reaches farther down)
        let x0 = 1, y0 = 1, x1 = -1, y1 = -1, closest = -Infinity;
        for (let i = 0; i < 8; i++) {
            corner.set(x + (i & 1 ? wide : -wide), f.foot.value.y + (i & 2 ? height : -low), z + (i & 4 ? wide : -wide), 1).applyMatrix4(camera.matrixWorldInverse);
            closest = Math.max(closest, corner.z);
            if (corner.z > -near) { x0 = y0 = -1; x1 = y1 = 1; continue; }     // around or beside the viewer
            corner.applyMatrix4(camera.projectionMatrix);
            x0 = Math.min(x0, corner.x / corner.w); x1 = Math.max(x1, corner.x / corner.w);
            y0 = Math.min(y0, corner.y / corner.w); y1 = Math.max(y1, corner.y / corner.w);
        }
        rect.value.set(Math.max(-1, x0), Math.max(-1, y0), Math.min(1, x1), Math.min(1, y1));
        foot.copy(f.foot.value).applyMatrix4(camera.matrixWorldInverse);
        depthAt.value = Math.min(-near, foot.z + before(foot.length()));
        return closest < 0 || rect.value.x < rect.value.z;
    };
    return {
        uniforms: f, mesh, material, place,
        dispose() { mesh.parent?.remove(mesh); mesh.geometry.dispose(); material.dispose(); },
    };
}

/** A tornado below the cloud base. Its numbers are those of the sky's own funnel. */
export function makeTornadoPass(T, { sky, mist, steps = 72 }) {
    const volume = sky.cloudVolume, funnel = volume.funnel;
    return makeColumnPass(T, {
        sky, mist, funnel, tall: funnel.uniforms.height, name: 'weather_tornado',
        look: (ray) => volume.march({ ...ray, steps, part: 'ground' }),
    });
}

/** Dust alone, lit by the open sky and the sun: a dust devil. */
export function makeDustPass(T, { sky, mist, funnel, steps = 44 }) {
    const { vec3, vec4, float, If, Loop, Break, exp, max, clamp } = T;
    const f = funnel.uniforms, su = sky.uniforms;
    const look = ({ org, dir, t0, t1, pixel, mu }) => {
        const radiance = vec3(0).toVar(), through = float(1).toVar(), distance = float(0).toVar();
        const stride = t1.sub(t0).div(steps).toVar(), t = t0.add(stride.mul(0.5)).toVar();
        const sun = su.cloudLightColor.mul(clamp(su.celestialVisibility, 0, 1)).mul(mu.mul(0.5).add(0.5).pow(6).mul(0.10).add(0.030)).toVar();
        const sky3 = su.horizon.mul(0.55).add(su.zenith.mul(0.45)).add(su.cloudAmbGround.mul(0.8)).toVar();
        Loop({ start: 0, end: steps, type: 'int' }, () => {
            If(through.lessThan(0.02), () => { Break(); });
            const p = org.add(dir.mul(t)).toVar(), it = funnel.whirl(p, t.mul(pixel)).toVar();
            If(it.x.greaterThan(1e-6), () => {
                // (the side toward the sun is the brighter one, and threads stand out of the creases between them)
                const light = f.dustColor.mul(sky3.add(sun.mul(it.z.mul(0.35).add(1)))).mul(it.y.mul(0.62).add(0.62));
                const left = exp(it.x.mul(stride).negate()), gain = through.mul(left.oneMinus()).toVar();
                radiance.addAssign(light.mul(gain));
                distance.addAssign(gain.mul(t));
                through.mulAssign(left);
            });
            t.addAssign(stride);
        });
        return { radiance, transmittance: through, distance };
    };
    const wide = () => f.dustRadius.value * 1.9;
    return makeColumnPass(T, { sky, mist, funnel, look, tall: max(f.dustHeight.mul(1.8), 1), name: 'weather_dust_devil', span: funnel.whirlSpan, below: () => 0, around: wide, before: wide });
}
