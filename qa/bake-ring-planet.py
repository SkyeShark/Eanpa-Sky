"""Makes the planet in the ringworld's night sky, assets/ringworld/ring_planet.jpg, from the painted one beside it

  python qa/bake-ring-planet.py [--out picture.jpg]

The painting (alien_planet_or_moon.png) keeps its colours and its lands. Its cracks and ridges are laid over it once
more at half and at a quarter of their size, stronger in rugged lands, and craters of every size are struck into it: so
the same world looks as large as it stands in the sky. The engine takes what is pale for high and what is dark for low.
Needs numpy, numba and Pillow; about two minutes on one core.
"""
import argparse, math, os
os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
from pathlib import Path
import numpy as np
from numba import njit
from PIL import Image

ASSETS = Path(__file__).resolve().parents[1] / 'assets/ringworld'
W, H = 3072, 1536

@njit(cache=True)
def chance(x, y, z, s):
    n = np.uint32(x * 374761393) ^ np.uint32(y * 668265263) ^ np.uint32(z * 1440662683) ^ np.uint32(s * 144269)
    n = np.uint32((n ^ (n >> 13)) * np.uint32(1274126177)); return (n ^ (n >> 16)) / 4294967295.0

@njit(cache=True)
def slope(x, y, z, s, fx, fy, fz):
    a = chance(x, y, z, s) * 6.2831853; b = chance(x, y, z, s + 77) * 2 - 1; r = math.sqrt(1 - b * b); return math.cos(a) * r * fx + math.sin(a) * r * fy + b * fz

@njit(cache=True)
def noise(x, y, z, s):
    ix = math.floor(x); iy = math.floor(y); iz = math.floor(z); fx = x - ix; fy = y - iy; fz = z - iz; ix = int(ix); iy = int(iy); iz = int(iz)
    u = fx * fx * fx * (fx * (fx * 6 - 15) + 10); v = fy * fy * fy * (fy * (fy * 6 - 15) + 10); w = fz * fz * fz * (fz * (fz * 6 - 15) + 10); out = 0.
    for k in (0, 1):
        for j in (0, 1):
            for i in (0, 1): out += (u if i else 1 - u) * (v if j else 1 - v) * (w if k else 1 - w) * slope(ix + i, iy + j, iz + k, s, fx - i, fy - j, fz - k)
    return out * 1.6

@njit(cache=True)
def lands():
    """Two noises on the ball itself, so that nothing pinches at the poles: which lands are rugged, and the edge of the ice."""
    a = np.empty((H, W), np.float32); b = np.empty((H, W), np.float32)
    for y in range(H):
        lat = ((y + .5) / H - .5) * math.pi; c = math.cos(lat); py = math.sin(lat) * -1
        for x in range(W):
            lon = (x + .5) / W * 2 * math.pi; px = math.cos(lon) * c; pz = math.sin(lon) * c; g = 0.; k = .5; s = 3.
            for o in range(8): g += noise(px * s, py * s, pz * s, 30 + o) * k; k *= .55; s *= 2.07
            a[y, x] = g; b[y, x] = noise(px * 2.1 + 5, py * 2.1, pz * 2.1, 1)
    return a, b

@njit(cache=True)
def craters(height, floor, rays, C):
    for i in range(C.shape[0]):
        lon, lat, r, deep, fresh = C[i]; y0 = int((.5 - lat / math.pi) * H); ry = int(r * 3.2 / math.pi * H) + 2; c0 = math.cos(lat)
        for y in range(max(0, y0 - ry), min(H, y0 + ry + 1)):
            la = (.5 - (y + .5) / H) * math.pi; c = max(.02, math.cos(la)); rx = int(min(W / 2 - 1, r * 3.2 / (2 * math.pi) / c * W)) + 2; x0 = int(lon / (2 * math.pi) * W)
            for x in range(x0 - rx, x0 + rx + 1):
                dl = (x + .5) / W * 2 * math.pi - lon; d = math.acos(min(1., max(-1., math.sin(la) * math.sin(lat) + c * c0 * math.cos(dl)))) / r
                if d > 3.2: continue
                a = math.atan2(la - lat, dl * c); d *= 1 + .05 * math.sin(a * 3 + i) + .035 * math.sin(a * 7 + 2 * i)
                if d < 1: v = d * d * 1.5 - 1.0 + (.55 * max(0., 1 - d / .18) if r > .03 else 0.); floor[y, x % W] = max(floor[y, x % W], min(1., (1 - d) * 4) * deep)
                else: v = .5 * math.exp(-(d - 1) * 3.5)
                height[y, x % W] += v * deep
                if fresh > 0 and d > .9: rays[y, x % W] = max(rays[y, x % W], fresh * math.exp(-(d - 1) * 1.1) * (.35 + .65 * max(0., math.sin(a * 9 + 3 * math.sin(a * 4 + i))) ** 3))

def blur(a, s):
    if a.ndim == 3: return np.stack([blur(a[..., c], s) for c in range(a.shape[-1])], -1)
    h, w = a.shape; b = np.concatenate([a, np.roll(a[::-1], w // 2, 1)], 0); fx, fy = np.fft.rfftfreq(w), np.fft.fftfreq(2 * h)
    return np.fft.irfft2(np.fft.rfft2(b, axes=(0, 1)) * np.exp(-2 * (math.pi * s) ** 2 * (fx[None, :] ** 2 + fy[:, None] ** 2)), s=(2 * h, w), axes=(0, 1))[:h].astype(np.float32)

def soft(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return (t * t * (3 - 2 * t)).astype(np.float32)

mix = lambda a, b, t: a + (np.asarray(b, np.float32) - a) * np.asarray(t, np.float32)[..., None]
light = lambda c: (c * np.array([.2126, .7152, .0722], np.float32)).sum(-1)

if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument('--out', type=Path, default=ASSETS / 'ring_planet.jpg'); o = p.parse_args()
    painting = Image.open(ASSETS / 'alien_planet_or_moon.png').convert('RGB')
    # (in logarithms: there detail is a share of the colour it lies on)
    read = lambda w, h: np.log(np.asarray(painting.resize((w, h), Image.LANCZOS), np.float32) / 255 * .985 + .015)
    picture = read(W, H); broad = blur(picture, 12)
    def smaller(k, shift):
        """its relief k times as small, from the middle latitudes, which are not stretched"""
        q = read(W // k, H // k); q = (q - blur(q, 12 / k)).mean(-1); band = q[H // k // 5: H // k * 4 // 5]
        return np.roll(np.tile(np.concatenate([band, band[::-1]], 0), (math.ceil(H / (2 * band.shape[0])), k))[:H], shift, 1)
    half, quarter = smaller(2, 700), smaller(4, 1900); rugged, wide = lands(); much = (.45 + .85 * soft(-.35, .30, rugged + .4 * wide))[..., None]
    rng = np.random.default_rng(4); n = 1500; r = np.minimum(.0050 * (1 - rng.random(n)) ** (-1 / 1.9), .105); height, floor, rays = (np.zeros((H, W), np.float32) for _ in range(3))
    craters(height, floor, rays, np.stack([rng.uniform(0, 2 * math.pi, n), np.arcsin(rng.uniform(-1, 1, n)), r, .30 + .7 * rng.random(n), np.where(rng.random(n) < .035, .8, 0) * (r > .008)], 1))
    c = np.exp(broad + (broad - blur(picture, 70)) * .45 + (picture - broad) * .78 + (half[..., None] * .62 + quarter[..., None] * .36) * much + (height * .40)[..., None])
    l = light(c)[..., None]; c = np.clip(l + (c - l) * 1.30, 0, 1) ** 2.2
    c = mix(c, c * np.array([.62, .80, 1.12], np.float32), floor * .55); c = mix(c, [.62, .55, .47], np.clip(rays * .55, 0, 1))
    pole = np.abs((np.arange(H) + .5) / H - .5)[:, None] * 180; c = mix(c, [.62, .66, .70], soft(72, 84, pole + 13 * rugged + 5 * np.clip(half * 4, -1, 1)) * .8)
    Image.fromarray((np.clip(c, 0, 1).astype(np.float32) ** (1 / 2.2) * 255).astype(np.uint8)).save(o.out, quality=90, subsampling=0, optimize=True); print(o.out, o.out.stat().st_size // 1024, 'KB')
