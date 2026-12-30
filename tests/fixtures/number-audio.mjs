// Web Audio in plain numbers, as far as src/storm_sounds.js needs it: what would come out of the loudspeakers.
//
//   const context = numberAudio(16000), near = context.createGain(), far = context.createGain();
//   ... makeStormSounds(context, {near, far}) ...
//   const heard = context.render([near, far], 0.05);        // the next 0.05 s, as a Float32Array
const BLOCK = 128;
class Param { constructor(value) { this.value = value; this.goal = null; } cancelScheduledValues() {} setValueAtTime(v) { this.value = v; this.goal = null; } setTargetAtTime(v, _, soft) { this.goal = v; this.soft = soft; }
    run(dt) { if (this.goal !== null) this.value += (this.goal - this.value) * -Math.expm1(-dt / Math.max(1e-4, this.soft)); return this.value; } }

export function numberAudio(sampleRate = 16000) {
    let block = 0; const dt = BLOCK / sampleRate;
    const node = (own, pull) => { const inputs = [], out = new Float32Array(BLOCK); let done = -1; const n = {...own, inputs, connect(to) { to.inputs?.push(n); return to; }, disconnect() {},
        pull() { if (done === block) return out; done = block; const sum = new Float32Array(BLOCK); for (const i of inputs) { const d = i.pull(); for (let k = 0; k < BLOCK; k++) sum[k] += d[k]; } pull.call(n, sum, out); return out; }}; return n; };
    const context = {
        sampleRate, state:'running', get currentTime() { return block * dt; },
        createBuffer: (channels, length, rate) => { const data = Array.from({length:channels}, () => new Float32Array(length)); return {numberOfChannels:channels, length, sampleRate:rate, duration:length / rate, getChannelData: c => data[c]}; },
        createGain: () => node({gain:new Param(1)}, function (sum, out) { const from = this.gain.value, to = this.gain.run(dt); for (let k = 0; k < BLOCK; k++) out[k] = sum[k] * (from + (to - from) * k / BLOCK); }),
        createPanner: () => node({positionX:new Param(0), positionY:new Param(0), positionZ:new Param(0)}, function (sum, out) {
            const away = Math.hypot(this.positionX.run(dt), this.positionY.run(dt), this.positionZ.run(dt)), g = this.refDistance / (this.refDistance + this.rolloffFactor * (Math.max(away, this.refDistance) - this.refDistance)); for (let k = 0; k < BLOCK; k++) out[k] = sum[k] * g; }),
        // (as the standard writes it: for the passes Q is in decibels, for the band it is a ratio)
        createBiquadFilter: () => { let x1 = 0, x2 = 0, y1 = 0, y2 = 0; return node({type:'lowpass', frequency:new Param(350), Q:new Param(1)}, function (sum, out) {
            const w = 2 * Math.PI * Math.min(this.frequency.run(dt), sampleRate * 0.499) / sampleRate, q = this.Q.value, c = Math.cos(w), a = Math.sin(w) / (this.type === 'bandpass' ? 2 * q : 2 * 10 ** (q / 20));
            const b = this.type === 'lowpass' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : this.type === 'highpass' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [a, 0, -a], a0 = 1 + a;
            for (let k = 0; k < BLOCK; k++) { const x = sum[k], y = (b[0] * x + b[1] * x1 + b[2] * x2 + 2 * c * y1 - (1 - a) * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; out[k] = y; } }); },
        createBufferSource: () => { let at = 0, on = false; return Object.assign(node({buffer:null, loop:false}, function (_, out) { const d = this.buffer.getChannelData(0); for (let k = 0; k < BLOCK; k++) { out[k] = on ? d[at] : 0; at = (at + 1) % d.length; } }), {start(_, offset = 0) { on = true; at = Math.round(offset * sampleRate); }, stop() { on = false; }}); },
        render(outputs, seconds) { const n = Math.max(1, Math.round(seconds / dt)), all = new Float32Array(n * BLOCK); for (let i = 0; i < n; i++) { for (const o of outputs) { const d = o.pull(); for (let k = 0; k < BLOCK; k++) all[i * BLOCK + k] += d[k]; } block++; } return all; },
    };
    return context;
}
/** loudness in decibels below full scale */
export const decibels = d => { let s = 0; for (const v of d) s += v * v; return 10 * Math.log10(s / d.length + 1e-12); };
