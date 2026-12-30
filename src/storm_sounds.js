// The voices of storms. None of them is a recording: they are made from noise.
//
//   roar   a tornado, low and uneven, placed where its funnel stands
//   rush   a storm's wind in the ears of whoever stands in it
//   howl   the same wind around corners: two narrow bands, whose pitch climbs with each gust
//   hiss   grains of sand, or the flakes of a blizzard, that fly past
//
//   const storm = makeStormSounds(context, { near: weatherBus, far: master });
//   storm.update({ wind: 17, grains: 1, flakes: 0, open: 0.8, tornado: { x, z, strength }, at: camera.position });

const between = (a, b, x) => Math.max(a, Math.min(b, x)), ramp = (a, b, x) => { const t = between(0, 1, (x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** How the wind blows at a moment against its mean: 0 a lull .. 1 a gust. Some last for a breath, some for ten. */
export const gustAt = (t) => between(0, 1, 0.5 + 0.27 * Math.sin(t * 0.37 + 1.3 * Math.sin(t * 0.11)) + 0.18 * Math.sin(t * 0.83 + 2.1 + 0.9 * Math.sin(t * 0.23)) + 0.12 * Math.sin(t * 1.9 + Math.sin(t * 0.7)));

/**
 * What is to be heard: { rush, howl, hiss: loudness, low, one, two, high: hertz }. wind: metres a second at the ground;
 * grains, flakes: 0..1 of sand or snow in the air here; open: 1 under the sky .. 0 deep inside a house.
 */
export function stormVoices(t, { wind = 0, grains = 0, flakes = 0, open = 1 } = {}) {
    const blows = ramp(6, 19, wind), gust = gustAt(t), other = gustAt(t * 0.83 + 41), outside = 0.25 + 0.75 * between(0, 1, open);
    return {
        rush: blows * (0.35 + 0.65 * gust) * 1.5 * outside, low: (240 + 420 * gust * (0.5 + 0.5 * blows)) * (0.45 + 0.55 * outside),
        // (it is the edges of a house that howl, so somebody inside hears that too)
        howl: blows * (0.10 + 0.90 * gust * gust) * (0.75 + 0.25 * outside), one: 300 + 230 * gust + 60 * blows, two: 455 + 330 * other + 90 * blows,
        hiss: (grains * 0.34 + flakes * 0.10 * blows) * (0.30 + 0.70 * gust * gust) * outside, high: 5200 + 3300 * grains * gust,
    };
}

/** `seconds` of noise as a loop without a seam: its end fades into its start. dull: above so many hertz it gets softer; swell(t): its loudness */
export function noiseLoop(context, seconds, dull = Infinity, swell = () => 1) {
    const rate = context.sampleRate, tail = Math.round(rate * Math.min(0.8, seconds / 4)), buffer = context.createBuffer(1, Math.round(rate * seconds), rate), data = buffer.getChannelData(0);
    const raw = new Float32Array(data.length + tail), tone = Number.isFinite(dull) ? Math.exp(-2 * Math.PI * dull / rate) : 0, loud = 0.29 * Math.sqrt(12 * (1 - tone * tone)); let last = 0, seed = 7;
    for (let i = 0; i < raw.length; i++) { seed = (seed * 16807) % 2147483647; last = last * tone + (seed / 2147483647 - 0.5) * loud; raw[i] = last * swell(i / rate); }
    for (let i = 0; i < data.length; i++) { const k = Math.min(1, i / tail); data[i] = raw[i] * Math.sqrt(k) + (i < tail ? raw[data.length + i] * Math.sqrt(1 - k) : 0); }
    return buffer;
}

/** near: where sounds around the listener go; far: where sounds with a place go */
export function makeStormSounds(context, { near, far }) {
    let roar = null, wind = null;
    const set = (param, value, soft) => { const now = context.currentTime; param.cancelScheduledValues(now); param.setTargetAtTime(value, now, soft); };
    const loop = (buffer, offset = 0) => { const source = context.createBufferSource(); source.buffer = buffer; source.loop = true; source.start(0, offset); return source; };
    const filter = (type, hertz, q = 0.7) => { const f = context.createBiquadFilter(); f.type = type; f.frequency.value = hertz; f.Q.value = q; return f; };
    const silent = () => { const g = context.createGain(); g.gain.value = 0; return g; };

    const beginRoar = () => {
        // like a long goods train: strongest between fifty and three hundred hertz. (What nobody can hear would only use up the loudness there is.)
        const source = loop(noiseLoop(context, 9, 150, (t) => 0.74 + 0.26 * Math.sin(t * 2.7) * Math.sin(t * 0.9 + 1))), deep = filter('highpass', 42, 0), dull = filter('lowpass', 420, 0), gain = silent(), place = context.createPanner();
        Object.assign(place, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 260, rolloffFactor: 0.9 });
        source.connect(deep).connect(dull).connect(gain).connect(place).connect(far);
        return { source, dull, gain, place };
    };
    const beginWind = () => {
        const noise = noiseLoop(context, 11), parts = {}, sources = [];
        // (each from another place of the same noise, so that they do not swell together)
        const voice = (name, offset, ...filters) => { const source = loop(noise, offset), gain = silent(); filters.reduce((a, b) => a.connect(b), source).connect(gain).connect(near); sources.push(source); parts[name] = { filters, gain }; };
        voice('rush', 0, filter('lowpass', 400)); voice('one', 2.3, filter('bandpass', 400, 6)); voice('two', 5.1, filter('bandpass', 600, 9)); voice('hiss', 7.7, filter('highpass', 2300), filter('lowpass', 7000));
        return { ...parts, sources };
    };
    return {
        get playing() { return { roar: !!roar, wind: !!wind }; },
        update({ tornado = null, at = null, ...air } = {}) {
            const strength = tornado ? between(0, 1, tornado.strength) : 0;
            if (roar || strength > 0.02) {
                roar ??= beginRoar(); set(roar.gain.gain, strength * 0.8, 0.6);
                if (tornado) {
                    const away = Math.hypot(tornado.x - Number(at?.x ?? 0), tornado.z - Number(at?.z ?? 0));
                    set(roar.dull.frequency, 190 + 1400 * Math.exp(-away / 420), 0.4);      // distance takes the rush first and leaves the rumble
                    set(roar.place.positionX, tornado.x, 0.1); set(roar.place.positionY, 60, 0.1); set(roar.place.positionZ, tornado.z, 0.1);
                }
            }
            const voices = stormVoices(context.currentTime, air);
            if (!wind && voices.rush + voices.howl + voices.hiss < 1e-3) return voices;
            wind ??= beginWind();
            set(wind.rush.gain.gain, voices.rush, 0.35); set(wind.rush.filters[0].frequency, voices.low, 0.35);
            set(wind.one.gain.gain, voices.howl * 1.5, 0.3); set(wind.one.filters[0].frequency, voices.one, 0.3);
            set(wind.two.gain.gain, voices.howl * 1.1, 0.5); set(wind.two.filters[0].frequency, voices.two, 0.5);
            set(wind.hiss.gain.gain, voices.hiss, 0.25); set(wind.hiss.filters[1].frequency, voices.high, 0.25);
            return voices;
        },
        stop() { for (const s of [roar?.source, ...(wind?.sources ?? [])]) { try { s?.stop(); } catch { /* ended already */ } } roar = wind = null; },
    };
}
