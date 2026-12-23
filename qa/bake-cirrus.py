"""Periodic field of high ice clouds: mares' tails, drawn trail by trail.

Ice falls out of small heads into slower air. Each trail leaves its head steeply,
is bent into the wind and thins out over kilometres, so every trail is drawn
forward from its own head: dense and hooked at one end, vanishing at the other.
Heads crowd together in a few fields and leave the sky between them empty; few
trails are strong and many are faint. Red holds the trails, green the thin milk
that has drifted out of them, both as the light they stop looking straight up.
A model of the shape, not a weather simulation; no source imagery. Needs numpy,
numba and Pillow; takes about twenty seconds.
"""
from pathlib import Path
import json, sys
import numpy as np
from numba import njit
from PIL import Image

SIZE, WORLD_METERS, SEED = 2048, 18000, 20261223
rng = np.random.default_rng(SEED)


def smoothed(field, along, across):
    fy = np.fft.fftfreq(SIZE)[:, None] * across
    fx = np.fft.rfftfreq(SIZE)[None, :] * along
    return np.fft.irfft2(np.fft.rfft2(field) * np.exp(-(fx * fx + fy * fy) * 2.2), s=(SIZE, SIZE))


def noise(along, across=None):
    """smooth wrapping noise with features `along` x `across` texels, mean 0, deviation 1"""
    f = smoothed(rng.standard_normal((SIZE, SIZE)).astype(np.float32), along, across or along)
    return ((f - f.mean()) / f.std()).astype(np.float32)


def rise(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return (t * t * (3 - 2 * t)).astype(np.float32)


@njit(cache=False)
def draw(out, wind, trails):
    n, step = out.shape[0], 0.8
    for x, y, length, width, strength, hook, bend, phase in trails:
        steps = int(length / step)
        for k in range(steps):
            t, away = k / steps, k * step / max(bend, 1.0)
            heading = wind[int(y) % n, int(x) % n] + hook * np.exp(-away) + 0.018 * np.sin(phase + t * 9.0)
            x += np.cos(heading) * step
            y += np.sin(heading) * step
            w = width * (0.75 + 1.9 * t)                    # a trail spreads as it falls
            keep = min(t / 0.012, 1.0) * (1 - t) ** 1.25 * (0.35 + 0.65 * np.exp(-away * 0.45))
            amount, r = strength * keep * width / w * step / (2.5 * w), int(np.ceil(w * 2.2))
            i0, j0 = int(np.floor(x)), int(np.floor(y))
            for j in range(j0 - r, j0 + r + 1):
                for i in range(i0 - r, i0 + r + 1):
                    d = ((i - x) ** 2 + (j - y) ** 2) / (2 * w * w)
                    if d < 2.6:
                        out[j % n, i % n] += amount * np.exp(-d)


wind = 0.13 * noise(900) + 0.05 * noise(320)                # radians: gentle, or trails pinch together
fields = rise(-0.15, 1.3, noise(680, 300))
crowding = np.exp(1.15 * noise(150, 95) + 0.95 * noise(52, 36) - 1.5)
chance = (fields * crowding).ravel().astype(np.float64)
heads = rng.choice(chance.size, 300, p=chance / chance.sum())
trails = []
for at in heads:
    cx, cy = float(at % SIZE), float(at // SIZE)
    size = min(rng.pareto(1.55) + 0.35, 7.0)                # a few great heads, many small ones
    side = rng.choice([-1, 1], p=[.82, .18])
    count, spread, reach = int(9 + 17 * size ** 0.8), 4 + 9 * size ** 0.75, 170 + 230 * size ** 0.55
    hook, bend = side * rng.uniform(0.40, 1.00), rng.uniform(26, 78) * size ** 0.35
    strength = 0.30 * size ** 0.35 * rng.lognormal(0, 0.35)
    for _ in range(count):
        q, g = rng.normal(0, 1), rng.standard_gamma(0.75)
        trails.append((cx + rng.normal(0, spread * 0.55), cy + q * spread, reach * rng.lognormal(-0.10, 0.42) * np.exp(-0.10 * q * q),
                       min(0.55 * np.exp(rng.exponential(0.62)), 6.5), strength * g, hook * rng.lognormal(0, 0.07),
                       bend * rng.lognormal(0, 0.12), rng.uniform(0, 6.28)))
depth = np.zeros((SIZE, SIZE), np.float32)
draw(depth, wind, np.array(trails))
depth = depth / np.quantile(depth, 0.99) * 1.5
thick = np.minimum(depth, 1.2)
veil = smoothed(thick, 420, 110) * 0.75 + smoothed(thick, 130, 30) * 0.30 + 0.05 * rise(-1.2, 1.6, noise(900, 520))
# half a step of noise keeps the smooth veil free of contour lines
stops = lambda t: np.uint8(np.clip((1 - np.exp(-np.maximum(t, 0))) * 255 + rng.random((SIZE, SIZE)), 0, 255))
red, green = stops(depth), stops(veil)
destination = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / 'assets/weather/cirrus_ice_trails.png'
Image.fromarray(np.dstack([red, green, np.zeros_like(red)])).save(destination, optimize=True)
metadata = dict(seed=SEED, size=SIZE, worldMeters=WORLD_METERS, heads=len(heads), trails=len(trails), coverage=round(float(np.mean(red > 13)), 4),
                meanTrails=round(float(red.mean() / 255), 4), meanVeil=round(float(green.mean() / 255), 4), channels='r: trails, g: veil; light stopped looking straight up',
                model='Ice fall trails drawn forward from clustered heads along a gentle wind; periodic')
destination.with_suffix('.json').write_text(json.dumps(metadata, indent=2) + '\n', encoding='utf8')
print(json.dumps(metadata))
