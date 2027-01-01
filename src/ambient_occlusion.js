import { N8AONode } from './vendor/n8ao/N8AONode.js';
import { makeNearestBlocks } from './nearest_blocks.js';
import { seldom } from './standing.js';

// Occlusion is worked out as if everything around a place were black. In a hollow of something bright the walls throw light at each
// other: snow in shade stays bright. The polynomial is fitted to hollows of every brightness, traced ray by ray. It counts for what is as
// bright as snow or white paint; rock and sand keep the occlusion they have.
export const amongBright = (T, ao, colour) => {
    const bright = T.dot(colour, T.vec3(0.2126, 0.7152, 0.0722)).clamp(0, 0.93);
    const more = ao.mul(bright.mul(2.0404).sub(0.3324)).sub(bright.mul(4.7951).sub(0.6417)).mul(ao).add(bright.mul(2.7552).add(0.6903)).mul(ao);
    return T.mix(ao, T.max(ao, more), T.smoothstep(0.45, 0.8, bright));
};

// Evaluate current geometry once, then feed visibility into Three's native
// indirect diffuse/specular occlusion. A beauty-buffer multiply incorrectly
// darkens direct lights, emission, and all reflection lobes by the same amount.
export function makeAmbientOcclusion(T, renderer, scene, camera, geometry) {
    const depth = T.texture(geometry.target.depthTexture, T.screenUV);
    const normal = T.texture(geometry.target.texture, T.screenUV);
    depth.updateMatrix = normal.updateMatrix = false;
    const node = new N8AONode({scene, camera, depthNode:depth, depthTexture:depth.value,
        normalNode:normal, normalTexture:normal.value, occlusionOnly:true});
    Object.assign(node.configuration, {halfRes:false, gammaCorrection:false,
        transparencyAware:false, accumulate:false, intensity:1});
    node.autoDetectTransparency = false;
    node.setQualityMode('Medium');
    const enabled = T.uniform(1).setGroup(T.renderGroup);
    // The reflection prepass deliberately excludes viewmodels and surfaces
    // without depth writes. Never apply the background's AO to those pixels.
    const receiver = seldom(T.uniform(1).onObjectUpdate(({object, material}) =>
        object.userData?.noSSRSource || material.depthWrite === false ? 0 : 1));
    const visibility = node.getOcclusionTextureNode().sample(T.screenUV).r.clamp();
    // Share the existing reflection geometry binding: octahedral normal RG,
    // visibility B, convex receiver ID A. Complex host materials already use
    // all 24 sampled-texture slots; AO must not require a 25th texture.
    const target = node.outputTarget;
    target.texture.minFilter = target.texture.magFilter = T.NearestFilter;
    target.texture.name = 'Current normal, ambient visibility and receiver';
    // A smaller level of it tells rays how near the nearest thing stands around them (nearest_blocks.js).
    const eyeNear = T.uniform(camera.near).setGroup(T.renderGroup), eyeFar = T.uniform(camera.far).setGroup(T.renderGroup);
    const depthToZ = renderer.logarithmicDepthBuffer ? T.logarithmicDepthToViewZ : camera.isPerspectiveCamera ? T.perspectiveDepthToViewZ : T.orthographicDepthToViewZ;
    const nearest = renderer.reversedDepthBuffer ? null : makeNearestBlocks(T, renderer, { depthNode: depth, distanceOf: d => depthToZ(d, eyeNear, eyeFar).negate(), into: target });
    const setSize = (width, height) => { node.setSize(width, height); nearest?.resize(width, height); };
    const fit = () => { const { width, height } = geometry.target; if (node.width !== width || node.height !== height) setSize(width, height); };
    const data = T.texture(target.texture, T.screenUV).setSampler(false);
    data.updateMatrix = false;
    const signNotZero = v => T.select(v.greaterThanEqual(0), T.float(1), T.float(-1));
    const unpackNormal = T.Fn(([encoded]) => {
        const p = encoded.mul(2).sub(1);
        const n = T.vec3(p, T.float(1).sub(p.x.abs()).sub(p.y.abs())).toVar();
        const fold = n.z.negate().clamp();
        n.x.subAssign(signNotZero(n.x).mul(fold));
        n.y.subAssign(signNotZero(n.y).mul(fold));
        return n.normalize();
    });
    const material = new T.MeshBasicNodeMaterial({depthTest:false, depthWrite:false, toneMapped:false});
    material.name = 'Publish current ambient visibility and reflection geometry';
    material.fragmentNode = T.Fn(() => {
        const geometryData = normal.sample(T.screenUV).toVar();
        const n = geometryData.rgb.mul(2).sub(1);
        const p = n.xy.div(n.x.abs().add(n.y.abs()).add(n.z.abs()).max(1e-6)).toVar();
        T.If(n.z.lessThan(0), () => {
            p.assign(T.vec2(1).sub(p.yx.abs()).mul(T.vec2(signNotZero(p.x), signNotZero(p.y))));
        });
        return T.vec4(p.mul(.5).add(.5), T.mix(1, visibility, enabled), geometryData.a);
    })();
    const quad = new T.QuadMesh(material);
    let rendererState;
    return {
        node, target, textureNode:data, unpackNormal, nearest,
        getAO(authored, builder) {
            const seen = data.load(T.screenCoordinate).b.toVar();
            // (three has worked out the surface's own colour just before it asks; that of a metal is no diffuse light)
            // (A glTF file says metal 1 and leaves the rest to a picture, and snow on metal is none: such a material is asked pixel by pixel.)
            const own = builder?.material, metal = own?.metalness > 0.5 ? own.metalnessNode ?? (own.metalnessMap ? T.materialMetalness : null) : undefined;
            const ao = metal === null ? seen : amongBright(T, seen, metal ? T.diffuseColor.rgb.mul(T.float(metal).oneMinus()) : T.diffuseColor.rgb);
            return (authored ?? T.float(1)).mul(T.mix(1, ao, enabled.mul(receiver)));
        },
        setEnabled(value) { node.enabled = !!value; enabled.value = value ? 1 : 0; },
        /** false while something else than the screen is drawn with the same shaders: this occlusion belongs to the viewer's pixels */
        onScreen(value) { enabled.value = value && node.enabled ? 1 : 0; },
        /** How near the nearest thing stands all over the screen: once the geometry is drawn, and before the first ray. */
        measure() {
            fit(); if (!nearest) return;
            rendererState = T.RendererUtils.saveRendererState(renderer, rendererState); eyeNear.value = camera.near; eyeFar.value = camera.far;
            try { renderer.setMRT(null); renderer.setRenderObjectFunction(null); nearest.render(); } finally { T.RendererUtils.restoreRendererState(renderer, rendererState); }
        },
        render() {
            fit();
            rendererState = T.RendererUtils.saveRendererState(renderer, rendererState);
            const background = scene.background, xrEnabled = renderer.xr.enabled;
            try {
                if (node.enabled) node.updateBefore({renderer});
                renderer.setMRT(null);
                renderer.setRenderObjectFunction(null);
                renderer.setRenderTarget(target);
                quad.render(renderer);
            } finally {
                scene.background = background; renderer.xr.enabled = xrEnabled;
                T.RendererUtils.restoreRendererState(renderer, rendererState);
            }
        },
        resize: setSize,
        dispose() { material.dispose(); nearest?.dispose(); node.dispose(); },
    };
}
