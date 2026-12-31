// What rough things mirror of a low sun.
//
// three lets every surface mirror a light in full at a flat angle, however rough it is. For one smooth patch that is right. But dry ground
// is grains, and a bush is leaves, and those lie every way: few of them stand so that they mirror the sun toward the eye, and most of those
// stand in the shade of others. Lit as one patch, a bush had white spots burned into it by a low sun, and dry ground shone like wet mud.
//
// Here the mirrored part is the mean over small faces that lie every way: a quarter of what one of them mirrors at that angle, spread evenly
// to all sides, and the less the duller they are.

const everyWay = (T, { lightDirection, lightColor }) => {
    const eye = T.positionViewDirection, flat = T.float(1).sub(T.saturate(T.dot(eye, T.normalize(lightDirection.add(eye)))));
    return lightColor.mul(T.pow(flat, 5).mul(0.96).add(0.04)).mul(T.roughness.oneMinus()).div(4 * Math.PI);
};

const instead = (T, material, mirrored) => {
    const own = material.setupLightingModel;
    material.setupLightingModel = function (builder) {
        const model = own.call(this, builder), direct = model.direct;
        model.direct = function (light, b) {
            const { reflectedLight } = light, before = T.vec3(reflectedLight.directSpecular).toVar();
            direct.call(this, light, b);
            reflectedLight.directSpecular.assign(before.add(mirrored(light, reflectedLight.directSpecular.sub(before))));
        };
        return model;
    };
};

/** Leaves and blades: for the light they are all given the look of the whole plant, outward or up, and would all mirror at once. */
export const leavesMirrorEveryWay = (T, material) => instead(T, material, (light) => everyWay(T, light));

/** Ground: dry it is grains, of which one shades the other; a film of water over them is smooth and mirrors as water does; and snow, whose share
 *  of the pixel comes with the light (snow_shading.js), keeps its own way of shining toward a low sun. */
export const groundMirrorsAsGrains = (T, material) => instead(T, material, (light, whole) => {
    const film = T.smoothstep(0.35, 0.62, T.roughness).oneMinus(), n = T.normalView, high = T.saturate(T.dot(n, light.lightDirection)), eye = T.saturate(T.dot(n, T.positionViewDirection));
    return T.mix(everyWay(T, light).mul(high.div(high.add(eye).add(1e-3))), whole, light.snow ? T.max(film, light.snow) : film);
});
