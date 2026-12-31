import test from 'node:test';
import assert from 'node:assert/strict';
import {THREE} from './fixtures/real-shaders.mjs';
import {numberSky, luminance, T, Num} from './fixtures/number-sky.mjs';
import {screen, num} from './fixtures/shader-numbers.mjs';

// A dark hill far away shows the light of the air before it. That air ends sooner than the sky's, so the hill is never paler than the sky beside it, however high it stands.
const beside = async (kind, weather, ups, metres = 2500) => {
    const s = await numberSky(({weather:w}) => w.setWeather(weather, 1), {kind}), fog = {color:new THREE.Color()}; s.sky.applyToLights({fog}); fog.color.multiplyScalar(s.weather.hemiDim());      // (as the page does it: src/weathersky.js)
    const own = new T.Vector3(fog.color.r, fog.color.g, fog.color.b), yaws = [200, 320, 80], eye = screen.eye.d, at = screen.at.d;
    try {
        return ups.map(up => { let sky = 0, land = 0; for (const yaw of yaws) { const way = s.way(yaw, up).d; sky += luminance(s.see(yaw, up)); screen.eye.d = [...s.org.d]; screen.at.d = way.map((v, i) => s.org.d[i] + v * metres); const {c, a} = s.numberMist.fogNode({color:T.vec3(own.x, own.y, own.z), density:new Num(0.00105)}); land += luminance(c.d) * num(a); } return land / sky; });
    } finally { screen.eye.d = eye; screen.at.d = at; s.weather.dispose(); s.sky.dispose(); }
};
for (const kind of ['earth', 'shieldworld']) test(`${kind}: in a storm a hill that stands high is not paler than the sky beside it, and still lies in its haze`, async () => {
    for (const weather of ['storm', 'darkstorm', 'rain']) { const all = await beside(kind, weather, [1, 5, 8, 11]); for (const share of all) assert.ok(share < 1.04 && share > 0.6, `${weather}: ${all.map(v => v.toFixed(2))} of the sky beside it at 1, 5, 8 and 11 degrees`); }
});
