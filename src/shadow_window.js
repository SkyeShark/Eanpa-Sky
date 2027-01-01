// The part of the land that the sun's shadow map shows goes along with the viewer. Fixed to one place it would leave everything farther off without shadows,
// and whatever stands there looks pasted onto the ground. It lies ahead, where one looks, and moves rarely and by whole texels: no border of a shadow stirs when it does.
//
//   const around = shadowWindow(THREE, sun, { half: 190 }); scene.add(around.carrier);      // (carries the sun and its target: whoever moves the sun goes on as before)
//   around.update(camera);                                                                  // once a frame, before the map is asked for
//
// half: metres from the middle to a side, as the shadow's camera has it. ahead: so far before the viewer the middle lies. slack: so far off it may be before it moves.
export function shadowWindow(T, light, { half = 190, ahead = 100, slack = 40 } = {}) {
    const carrier = new T.Group(), way = new T.Vector3(), right = new T.Vector3(), up = new T.Vector3(), wanted = new T.Vector3(), look = new T.Matrix4(), Y = new T.Vector3(0, 1, 0), stats = { moves: 0 };
    carrier.name = 'sun and the window of its shadows'; carrier.add(light, light.target); let placed = false;
    return {
        carrier, stats,
        update(viewer) {
            viewer.getWorldDirection(way); way.y = 0; const level = way.length();
            wanted.setFromMatrixPosition(viewer.matrixWorld); if (level > 0.05) wanted.addScaledVector(way, ahead / level);          // (who looks straight down stands in the middle)
            const shift = wanted.sub(carrier.position); if (placed && Math.hypot(shift.x, shift.z) < slack) return false;
            // the map's own axes, as the shadow's camera will look: along them by whole texels, and along the light as far as it takes
            look.lookAt(light.position, light.target.position, Y).extractBasis(right, up, way);
            const texel = (s) => 2 * half / s, { x, y } = light.shadow.mapSize, a = shift.dot(right), b = shift.dot(up), c = shift.dot(way), whole = (v, t) => Math.round(v / t) * t;
            carrier.position.addScaledVector(right, whole(a, texel(x))).addScaledVector(up, whole(b, texel(y))).addScaledVector(way, c); carrier.updateMatrixWorld(true); placed = true; stats.moves++; return true;
        },
    };
}
