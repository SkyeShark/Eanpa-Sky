"""Makes the land of the ringworld: assets/ringworld/ring_ground.jpg, ring_height.jpg, ring_relief.jpg, ring_waters.png, ring_heights.bin.gz

  python qa/bake-ring-land.py [--out folder] [--keep folder] [--look picture.png]

One picture holds a third of the ring: 10,472 m along it (left and right join) and 966 m across, from the rim at
-x (first row) to the one at +x. The land is not painted: ranges rise, rivers cut them down until both are in
balance, then the sea rises into the valleys. Everything else follows from that: lakes stand in the hollows and
run over, rain falls on the windward side of the ranges, plants grow where it is wet and not too high or steep,
sand lies in the bays, people live at the mouths of rivers.

  ring_ground   r plants, g tone of the ground or of the sea floor (b is not used: it repeats g)
  ring_height   below 0.35 water, its depth; above it land. By itself, because a picture that shares its file with grainy
                ones comes back grainy, and sand begins and ends within a metre
  ring_relief   r, g slope around and across, 0.5 = level (as sine of the angle), b openness to the sky
  ring_waters   r cover of water, g lights of settlements
  ring_heights  half floats for the triangles, a quarter as fine

Needs numpy, numba and Pillow; about ten minutes on one core. --keep: a folder for the stages in between, so that a
change to the later ones does not begin at the first. --look: also draws the result from straight above.
"""
import argparse, gzip, hashlib, json, math, os, struct, sys, time
os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
from pathlib import Path
import numpy as np
from numba import njit
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
RADIUS, REPEAT = 5000, 3
LX, LY = 2 * math.pi * RADIUS / REPEAT, 966.0            # metres along and across
W, H = 8192, 768
SHORE, TOP = 0.35, 72.0                                 # how ring_height tells water from land, and the metres it ends at


# ---------------------------------------------------------------- noise and filters

def spectrum(w, h, seed, long, short, slope, stretch=1.0):
    """Noise of all wavelengths between `long` and `short` metres, the longer the higher; mean 0, spread 1; joins on all sides."""
    white = np.fft.rfft2(np.random.default_rng(seed).standard_normal((h, w)).astype(np.float32))
    fx, fy = np.fft.rfftfreq(w, LX / w), np.fft.fftfreq(h, LY / h)
    f = np.hypot(fx[None, :] * stretch, fy[:, None] / stretch).astype(np.float32); f[0, 0] = 1
    gain = f ** -slope / (1 + (f * short) ** 6) * (1 - 1 / (1 + (f * long) ** 6)); gain[0, 0] = 0
    out = np.fft.irfft2(white * gain, s=(h, w)).astype(np.float32)
    return out / out.std()

def blur(a, metres):
    """Gaussian blur; closed along the ring, mirrored at the rims."""
    h, w = a.shape; b = np.concatenate([a, a[::-1]], 0)
    fx, fy = np.fft.rfftfreq(w, LX / w), np.fft.fftfreq(2 * h, LY / h)
    g = np.exp(-2 * (math.pi * metres) ** 2 * (fx[None, :] ** 2 + fy[:, None] ** 2)).astype(np.float32)
    return np.fft.irfft2(np.fft.rfft2(b) * g, s=b.shape).astype(np.float32)[:h]

def soft(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return (t * t * (3 - 2 * t)).astype(np.float32)

@njit(cache=True)
def warp(a, dx, dy):
    """The picture read at places shifted by (dx, dy) cells."""
    h, w = a.shape; out = np.empty_like(a)
    for y in range(h):
        for x in range(w):
            fx = x + dx[y, x]; fy = min(max(y + dy[y, x], 0.), h - 1.001)
            ix = int(math.floor(fx)); iy = int(fy); tx = fx - ix; ty = fy - iy; jx = (ix + 1) % w; ix %= w
            out[y, x] = (a[iy, ix] * (1 - tx) + a[iy, jx] * tx) * (1 - ty) + (a[iy + 1, ix] * (1 - tx) + a[iy + 1, jx] * tx) * ty
    return out

@njit(cache=True)
def resize(a, w1, h1):
    """Cubic enlargement."""
    h, w = a.shape; out = np.empty((h1, w1), np.float32)
    def k(t): return (0.5 * ((-t + 2) * t - 1) * t, 0.5 * ((3 * t - 5) * t * t + 2), 0.5 * ((-3 * t + 4) * t + 1) * t, 0.5 * (t - 1) * t * t)
    for y in range(h1):
        fy = (y + .5) * h / h1 - .5; iy = int(math.floor(fy)); ky = k(fy - iy)
        for x in range(w1):
            fx = (x + .5) * w / w1 - .5; ix = int(math.floor(fx)); kx = k(fx - ix); s = 0.
            for j in range(4):
                yy = min(max(iy + j - 1, 0), h - 1); r = 0.
                for i in range(4): r += kx[i] * a[yy, (ix + i - 1) % w]
                s += r * ky[j]
            out[y, x] = s
    return out

@njit(cache=True)
def distance(mask, cell):
    """Metres to the nearest True cell."""
    h, w = mask.shape; d = np.where(mask, np.float32(0), np.float32(1e9)); a, b = cell, cell * 1.41421356
    for _ in range(2):
        for y in range(h):
            for x in range(w):
                v = d[y, x]; l, r = (x - 1) % w, (x + 1) % w; v = min(v, d[y, l] + a)
                if y: v = min(v, d[y - 1, x] + a, d[y - 1, l] + b, d[y - 1, r] + b)
                d[y, x] = v
        for y in range(h - 1, -1, -1):
            for x in range(w - 1, -1, -1):
                v = d[y, x]; l, r = (x - 1) % w, (x + 1) % w; v = min(v, d[y, r] + a)
                if y < h - 1: v = min(v, d[y + 1, x] + a, d[y + 1, l] + b, d[y + 1, r] + b)
                d[y, x] = v
    return d

@njit(cache=True)
def tame(a, cell, most, rounds=3):
    """No slope steeper than `most`: what stands too high over its neighbours is worn down."""
    h, w = a.shape
    for _ in range(rounds):
        for way in (1, -1):
            for yy in range(h):
                y = yy if way == 1 else h - 1 - yy
                for xx in range(w):
                    x = xx if way == 1 else w - 1 - xx; v = a[y, x]
                    for oy in (-1, 0, 1):
                        if y + oy < 0 or y + oy >= h: continue
                        for ox in (-1, 0, 1):
                            if ox or oy: v = min(v, a[y + oy, (x + ox) % w] + most * cell * (1.41421356 if ox and oy else 1.))
                    a[y, x] = v
    return a


# ---------------------------------------------------------------- rivers

@njit(cache=True)
def lowest_neighbours(a, fixed, cell, to, far):
    h, w = a.shape
    for y in range(h):
        for x in range(w):
            i = y * w + x; to[i] = i; far[i] = cell
            if fixed[y, x]: continue
            best = 0.
            for oy in (-1, 0, 1):
                yy = y + oy
                if yy < 0 or yy >= h: continue
                for ox in (-1, 0, 1):
                    if ox == 0 and oy == 0: continue
                    xx = (x + ox) % w; d = cell * (1.41421356 if ox and oy else 1.); s = (a[y, x] - a[yy, xx]) / d
                    if s > best: best = s; to[i] = yy * w + xx; far[i] = d

@njit(cache=True)
def upstream_order(to, stack, count, start, sources):
    """All cells from the mouths upstream: each comes after the one it flows to."""
    n = to.size; count[:] = 0
    for i in range(n):
        if to[i] != i: count[to[i]] += 1
    s = 0
    for i in range(n): start[i] = s; s += count[i]
    start[n] = s; count[:] = 0
    for i in range(n):
        r = to[i]
        if r != i: sources[start[r] + count[r]] = i; count[r] += 1
    top = 0; k = 0
    for i in range(n):
        if to[i] == i:
            stack[top] = i; top += 1
            while k < top:
                c = stack[k]; k += 1
                for j in range(start[c], start[c + 1]): stack[top] = sources[j]; top += 1

@njit(cache=True)
def gather(to, stack, own, area):
    area[:] = own
    for k in range(to.size - 1, -1, -1):
        i = stack[k]
        if to[i] != i: area[to[i]] += area[i]

@njit(cache=True)
def cut(a, lift, force, power, to, stack, far, area, steepest):
    """The land rises by `lift` and its rivers cut down by force x area^power x slope, solved from the mouth upstream."""
    f = a.ravel(); u = lift.ravel(); k = force.ravel()
    for q in range(f.size):
        i = stack[q]; r = to[i]
        if r == i: f[i] += u[i]; continue
        c = k[i] * area[i] ** power / far[i]
        f[i] = min((f[i] + u[i] + c * f[r]) / (1 + c), f[r] + steepest * far[i])

@njit(cache=True)
def creep(a, fixed, k):
    h, w = a.shape; out = a.copy()
    for y in range(h):
        up, down = max(y - 1, 0), min(y + 1, h - 1)
        for x in range(w):
            if not fixed[y, x]: out[y, x] = a[y, x] + k * (a[y, (x - 1) % w] + a[y, (x + 1) % w] + a[up, x] + a[down, x] - 4 * a[y, x])
    return out

class Landscape:
    def __init__(self, height, fixed, cell):
        n = height.size; self.h, self.fixed, self.cell = height.astype(np.float32), fixed, cell
        self.to, self.stack, self.count, self.sources = (np.empty(n, np.int32) for _ in range(4))
        self.start, self.far, self.area = np.empty(n + 1, np.int32), np.empty(n, np.float32), np.empty(n, np.float32)
    def route(self):
        lowest_neighbours(self.h, self.fixed, self.cell, self.to, self.far); upstream_order(self.to, self.stack, self.count, self.start, self.sources)
        gather(self.to, self.stack, np.float32(self.cell ** 2), self.area)
    def erode(self, steps, lift, force, steepest, soil):
        for _ in range(steps):
            self.route(); cut(self.h, lift, force, .45, self.to, self.stack, self.far, self.area, steepest); self.h = creep(self.h, self.fixed, soil)
        self.route()

@njit(cache=True)
def fill(a, drains):
    """The level at which water would stand if every hollow were full to its brim, with a hint of slope toward the way out."""
    h, w = a.shape; n = h * w; level = np.full(n, np.float32(1e9)); f = a.ravel(); done = np.zeros(n, np.uint8); o = drains.ravel()
    key = np.empty(n * 2, np.float32); cell = np.empty(n * 2, np.int32); m = 0
    for i in range(n):
        if o[i]:
            level[i] = f[i]; done[i] = 1; j = m; m += 1
            while j > 0 and key[(j - 1) >> 1] > f[i]: key[j] = key[(j - 1) >> 1]; cell[j] = cell[(j - 1) >> 1]; j = (j - 1) >> 1
            key[j] = f[i]; cell[j] = i
    while m > 0:
        k = key[0]; i = cell[0]; m -= 1
        if m > 0:
            lk = key[m]; li = cell[m]; j = 0
            while True:
                c = 2 * j + 1
                if c >= m: break
                if c + 1 < m and key[c + 1] < key[c]: c += 1
                if key[c] >= lk: break
                key[j] = key[c]; cell[j] = cell[c]; j = c
            key[j] = lk; cell[j] = li
        y = i // w; x = i - y * w
        for oy in (-1, 0, 1):
            yy = y + oy
            if yy < 0 or yy >= h: continue
            for ox in (-1, 0, 1):
                e = yy * w + (x + ox) % w
                if done[e]: continue
                done[e] = 1; v = max(f[e], k + np.float32(1e-4)); level[e] = v; j = m; m += 1
                while j > 0 and key[(j - 1) >> 1] > v: key[j] = key[(j - 1) >> 1]; cell[j] = cell[(j - 1) >> 1]; j = (j - 1) >> 1
                key[j] = v; cell[j] = e
    return level.reshape(h, w)

@njit(cache=True)
def draw_rivers(area, to, wet, cell, least, scale):
    """How much of each cell a river covers; each is as wide as its water needs."""
    h, w = wet.shape; out = np.zeros((h, w), np.float32)
    for i in range(h * w):
        if area[i] < least or to[i] == i: continue
        y = i // w; x = i - y * w
        if wet[y, x]: continue
        r = .5 * scale * (area[i] / 3e4) ** .4 / cell; R = int(r + 1.5); j = to[i]; yy = j // w; dx = (j - yy * w) - x; dy = yy - y
        if dx > 1: dx -= w
        if dx < -1: dx += w
        for oy in range(-R, R + 2):
            if y + oy < 0 or y + oy >= h: continue
            for ox in range(-R - 1, R + 2):
                t = min(1., max(0., (ox * dx + oy * dy) / max(1, dx * dx + dy * dy))); d = math.hypot(ox - t * dx, oy - t * dy)
                k = min(1., max(0., r + .5 - d)) * min(1., 2 * r)
                if k > out[y + oy, (x + ox) % w]: out[y + oy, (x + ox) % w] = k
    return out

@njit(cache=True)
def rainfall(a, sea, cell):
    """Moist wind blows toward smaller x. It takes up water over the sea, rains where it climbs and arrives dry behind the ranges."""
    h, w = a.shape; out = np.zeros_like(a)
    for y in range(h):
        q = .6
        for turn in range(2):
            for i in range(w):
                x = w - 1 - i
                if sea[y, x]: q += (1. - q) * .006; r = .22 * q
                else: r = q * (.16 + 2.6 * max(0., (a[y, x] - a[y, (x + 6) % w]) / (6 * cell))); q = max(.02, q - r * .0075 * cell)
                if turn: out[y, x] = r
    return out


# ---------------------------------------------------------------- the stages

def rising_land():
    """Where land may be is composed along the band (`c`: from the viewer up the arc toward -z, 60 degrees of height = 1); the rest is chance."""
    w, h = W // 2, H // 2; cell = LX / w; c = (.01336955472227162 - (np.arange(w) + .5) / w) % 1.0; y = np.abs((np.arange(h) + .5) / h * 2 - 1)[:, None] * LY / 2
    along = [(0, .55), (.05, .75), (.10, .50), (.145, .10), (.20, -.35), (.27, -.28), (.335, .25), (.40, .95), (.50, 1.0), (.575, .55), (.625, -.12),
        (.70, -.35), (.76, -.75), (.86, -1.05), (.93, -.70), (.975, .05), (1, .55)]
    plan = blur(np.tile(np.interp(c, *zip(*along)).astype(np.float32), (h, 1)), 120)
    noise = lambda *a: spectrum(w, h, *a)
    bend = noise(21, 420, 60, 2.4) * 34 / cell, noise(22, 420, 60, 2.4) * 34 / cell
    broad, middle, fine = warp(noise(11, 1500, 220, 2.2), bend[0] * .6, bend[1] * .6), warp(noise(12, 520, 30, 2.05), *bend), noise(13, 90, 6, 1.75)
    base = plan * 1.05 + broad * .55 + middle * .34 + fine * .07; land = base > -.16; off = distance(~land, cell)
    ranges = np.exp(-(warp(noise(31, 1500, 260, 2.3), *bend) / .30) ** 2) * soft(.1, 1.0, base) * soft(20, 130, off)
    hills = np.exp(-(warp(noise(32, 620, 120, 2.3), *bend) / .28) ** 2) * soft(-.1, .6, base) * soft(10, 70, off) * .42
    lift = (.055 + 1.15 * np.maximum(ranges, hills) * soft(-1.6, .6, noise(33, 900, 200, 2)) + .05 * soft(0, 1.2, base)) * (.25 + .75 * (1 - soft(LY / 2 - 95, LY / 2, y)))
    force = (.128 / np.exp(.45 * warp(noise(34, 300, 20, 1.6), *bend))).astype(np.float32)
    ground = Landscape(np.where(land, .3 + .1 * (fine - fine.min()) + np.minimum(off, 60) * .02, 0), ~land, cell)
    ground.erode(150, (lift * .95 * land).astype(np.float32), force, .75, .035)
    return dict(height=ground.h, land=land, lift=lift.astype(np.float32), force=force)

def small_valleys(a):
    cell = LX / W; land = resize(a['land'].astype(np.float32), W, H) > .5; h = resize(a['height'], W, H); gy, gx = np.gradient(blur(h, 4), cell)
    h = np.where(land, np.maximum(h + spectrum(W, H, 51, 40, 3, 1.5) * (.10 + 1.6 * np.minimum(np.hypot(gx, gy), .5)), .02), 0)
    ground = Landscape(h, ~land, cell); ground.erode(16, (resize(a['lift'], W, H) * .5 * land).astype(np.float32), (resize(a['force'], W, H) * .55).astype(np.float32), .72, .05)
    return dict(height=ground.h)

def maps(b):
    noise = lambda *a: spectrum(W, H, *a)
    cell = LX / W; y = np.abs((np.arange(H) + .5) / H * 2 - 1)[:, None] * LY / 2; h = b['height']
    # ---- the sea rises 2.7 m into the valleys; some coasts are of sand and mud, smooth and shallow, the others rocky
    bay = soft(.15, 1.25, noise(71, 900, 260, 2)); g = h - 2.7
    g = g + (blur(h, 13) - 2.45 - g) * np.exp(-(g / 3.4) ** 2) * bay * .85
    g = np.where(g > 0, g * (1 - .72 * soft(LY / 2 - 46, LY / 2 - 6, y)), g); g = np.where(g > 0, g * (1 + .34 * soft(4, 26, g)), g)
    g = tame(np.maximum(g, -3).astype(np.float32), cell, 1.0); g = np.where(g > 0, g + (np.maximum(blur(g, 6), .1) - g) * soft(5, .8, g), g)
    sea = blur(g, 1.2) + blur(g, 4.5) <= 0; g = np.where(sea, np.minimum(g, -.05), np.maximum(g, .06)).astype(np.float32)
    # ---- water finds its way: hollows fill to their brim and run over
    level = fill(g, sea); full = (level - g > .30) & ~sea; lake = full & (blur(full.astype(np.float32), 7) > .30)
    ground = Landscape(level, sea, cell); ground.route(); area = ground.area; wet = sea | lake
    river = draw_rivers(area, ground.to, wet, cell, 2.6e3, 2.6 * 3.75 ** .4)
    # ---- depth: shelves off the sandy coasts, banks of sand in the warm seas, else blue water at once
    off = distance(~sea, cell); shelf = np.exp(.55 * noise(81, 1400, 240, 2)) * (.20 + 1.75 * bay); ripple = noise(85, 60, 9, 1.4, 1.6)
    z = np.clip(-g, 0, 3) * .8 + 30 * (1 - np.exp(-(off / (62 * shelf)) ** 1.35))
    bank = noise(82, 620, 70, 2.1) + .30 * noise(83, 90, 14, 1.8); on = soft(.72, 1.12, bank) * soft(-.1, .8, noise(84, 2600, 700, 2)) * soft(420, 60, off)
    z = z * (1 - on) + np.maximum(3.0 - 1.6 * soft(.2, 1.6, bank) + .8 * ripple + 1.3 * noise(86, 200, 40, 1.8), .3) * on
    # ---- plants (over the sea: what clouds the water, most of it at the mouths of rivers)
    rain = blur(rainfall(blur(g, 7), sea, cell), 22); rain /= np.percentile(rain[~sea], 85); near_water = blur(np.maximum(river, wet * .5), 10)
    gy, gx = np.gradient(np.maximum(g, 0), cell); steep = blur(np.hypot(gx, gy), 5); high = np.clip(g / TOP, 0, 1)
    n1, n2, n3, n4 = noise(91, 700, 120, 2), noise(92, 160, 22, 1.8), noise(93, 34, 5, 1.3), noise(94, 9, 2.6, .8)
    plants = np.clip(.60 + .30 * (np.clip(rain, 0, 1.6) - .8) + .50 * np.clip(near_water * 2.4, 0, .8) + .26 * n1 + .08 * n2 + .06 * n3 - .95 * soft(.32, .74, high) - .28 * soft(.42, .72, steep), 0, 1)
    plants *= 1 + .15 * n4 * soft(.25, .7, plants)
    mouths = blur(draw_rivers(area, ground.to, wet, cell, 9e3, 3.) * soft(40, 6, distance(sea, cell)), 9); plume = np.clip(blur(mouths * 9, 14) + mouths * 5, 0, 1) * soft(150, 10, off)
    plants = np.where(sea, .10 + .55 * plume + .13 * soft(120, 0, off) + .10 * noise(97, 700, 60, 1.9), plants)
    # ---- tone of the ground: old and young rock, layers in the slopes, dark valleys, pale sand; of the sea floor: weed or sand
    drain = np.clip(np.log(np.maximum(area.reshape(H, W), 1) / 120) / 6, 0, 1)
    tone = .5 + .17 * noise(95, 900, 60, 1.9) + .09 * n2 + .07 * n3 + .05 * n4 + .12 * np.sin(g * 1.7 + 2.2 * n2) * soft(.18, .5, steep) - .16 * drain * soft(.02, .2, steep)
    tone += (.18 + .75 * bay + .08 * n3 - tone) * soft(4, 0, np.abs(g)) * .8
    tone = np.where(sea, .16 + .72 * np.maximum(bay * soft(200, 30, off), on) + .13 * ripple + .10 * n3, tone)
    # ---- how much of the sky a place sees
    land = np.maximum(g, 0); open_ = np.ones_like(g)
    for metres, weight in ((4, 1.0), (10, .85), (26, .55)): open_ -= weight * np.clip((blur(land, metres) - land) / metres, 0, .6)
    # ---- settlements: many small, few large; in bays, at mouths, along the great rivers
    rng = np.random.default_rng(5); coast = (distance(sea, cell) < 11) & ~wet & (steep < .24) & (y < LY / 2 - 40)
    want = coast * (.25 + 3 * near_water + bay) + (~wet & (steep < .12) & (river < .2)) * soft(.25, .6, near_water) * .30; want *= .10 + soft(-.3, 1.2, noise(96, 1500, 300, 2))
    count = 760; lights = np.zeros((H, W), np.float32); places = rng.choice(H * W, count, replace=False, p=want.ravel() / want.sum()); size = np.minimum(rng.pareto(1.25, count) + .25, 9)
    for row, column, s in zip(places // W, places % W, size):
        for _ in range(int(2 + 9 * s)):
            r = abs(rng.normal(0, 3.1 * s ** .62)); a = rng.uniform(0, 6.283); x1, y1 = int(column + r * math.cos(a) * 1.5) % W, int(row + r * math.sin(a))
            if 0 <= y1 < H and not wet[y1, x1]: lights[y1, x1] += rng.uniform(.25, 1.0) * (1.8 if r < 2 else .8)
    lights = np.clip(blur(lights, .8) * 3.4 + blur(lights, 4.5) * 2.2, 0, 1.6); lights = np.where(sea, lights * .35, lights)
    # ---- water ran to eight directions only: bend everything a little
    bend = (noise(61, 70, 14, 2.0) * 2.6 / cell).astype(np.float32), (noise(62, 70, 14, 2.0) * 2.6 / cell).astype(np.float32); bent = lambda a: warp(a.astype(np.float32), *bend)
    return dict(height=bent(np.where(sea, -np.minimum(z, 3) * .4, g + .05)), plants=bent(np.clip(plants, 0, 1)), tone=bent(np.clip(tone, 0, 1)), depth=bent(np.sqrt(np.clip(z, 0, 30) / 30)),
        cover=np.clip(bent(np.maximum(wet.astype(np.float32), river)), 0, 1), sea=bent(sea.astype(np.float32)), open=bent(np.clip(open_, .25, 1)), lights=np.clip(bent(lights), 0, 1.6))

def write(c, out):
    cell = LX / W; byte = lambda a: np.rint(np.clip(a, 0, 1) * 255).astype(np.uint8); h, sea, cover = c['height'], c['sea'] > .5, c['cover']
    number = np.where(sea, SHORE * (1 - c['depth']), SHORE + (1 - SHORE) * np.clip(h / TOP, 0, 1) ** .7)
    number = np.where(~sea & (cover > .25), np.maximum(number, SHORE + .062), number)       # lakes and rivers have a dark water of their own, not that of a shore
    land = np.maximum(h, 0); gx = (np.roll(land, -1, 1) - np.roll(land, 1, 1)) / (2 * cell); gy = np.gradient(land, cell, axis=0); n = (1 - np.clip(cover, 0, 1)) / np.sqrt(1 + gx * gx + gy * gy)
    picture = lambda name, planes, **k: Image.fromarray(np.stack(planes, -1)).save(out / name, optimize=True, **k)
    picture('ring_ground.jpg', [byte(c['plants']), byte(c['tone']), byte(c['tone'])], quality=88, subsampling=0)
    Image.fromarray(byte(number)).save(out / 'ring_height.jpg', optimize=True, quality=94)
    picture('ring_relief.jpg', [byte(.5 + .5 * gx * n), byte(.5 + .5 * gy * n), byte(c['open'])], quality=91, subsampling=0)
    picture('ring_waters.png', [byte(cover), byte(c['lights'] / 1.6), np.zeros((H, W), np.uint8)])
    q, metres = 4, 85.0; pick = lambda a: a[q // 2::q, q // 2::q]
    a = pick(blur(np.where(sea, -2., np.maximum(h, .15)), 2.2)); a = np.where(pick(blur(sea.astype(np.float32), 1.)) > .9, -2., a); a = tame(np.ascontiguousarray(a, np.float32), cell * q, .95)
    half = np.clip((a + 2) / metres, 0, 1).astype('<f2'); raw = struct.pack('<4sIII', b'RNGH', 1, half.shape[1], half.shape[0]) + half.tobytes()
    (out / 'ring_heights.bin.gz').write_bytes(gzip.compress(raw, 9, mtime=0))
    (out / 'ring_heights.json').write_text(json.dumps(dict(version=1, width=half.shape[1], height=half.shape[0], heightMeters=metres, seaFloorMeters=2, tileMeters=LX, widthMeters=LY, repeat=REPEAT,
        heightFormat='r16float', sha256=hashlib.sha256(raw).hexdigest(), picture=[W, H], shore=SHORE, topMeters=TOP, peakMeters=float(h.max()), landShare=float((~sea).mean())), indent=2) + '\n')

def look(c, file):
    """The land in its mild climate from straight above, lit from the upper left."""
    mix = lambda a, b, t: a + (np.array(b, np.float32) - a) * t[..., None]; flat = lambda *v: np.broadcast_to(np.array(v, np.float32), (H, W, 3))
    h, v, t = c['height'], c['plants'], c['tone']; gy, gx = np.gradient(np.maximum(h, 0), LX / W); n = 1 / np.sqrt(1 + gx * gx + gy * gy); high = np.clip(h / TOP, 0, 1)
    a = mix(flat(.10, .076, .055), [.17, .118, .075], soft(.25, .7, t)); a = mix(a, [.225, .196, .082], soft(.08, .32, v)); a = mix(a, [.082, .138, .034], soft(.30, .56, v)); a = mix(a, [.024, .056, .021], soft(.52, .80, v))
    a = mix(a, [.15, .14, .12], np.clip(soft(.5, .72, np.hypot(gx, gy)) * .6 + soft(.56, .8, high) * .85, 0, 1)); a = mix(a, [.8, .84, .9], soft(.50, .62, high))
    z = c['depth'] ** 2 * 39 + .3; bottom = mix(flat(.045, .07, .05), [.56, .56, .43], soft(.15, .8, t)); water = np.array([.0035, .018, .05]) + (bottom - np.array([.0035, .018, .05])) * np.exp(-np.array([.60, .115, .085]) * z[..., None])
    water = np.where((c['sea'] > .5)[..., None], water, np.array([.01, .032, .044])); light = np.clip((gx * .55 + gy * .35 + .76) * n, 0, 1) * (.55 + .45 * c['open']) + .12
    x = (a * light[..., None] * (1 - c['cover'][..., None]) + water * c['cover'][..., None]) * 1.5
    Image.fromarray((np.clip((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)).save(file)

if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--out', type=Path, default=ROOT / 'assets/ringworld'); p.add_argument('--keep', type=Path); p.add_argument('--look', type=Path)
    o = p.parse_args(); began = time.time(); made = None
    for name, make in (('rising_land', rising_land), ('small_valleys', small_valleys), ('maps', maps)):
        kept = o.keep and o.keep / f'{name}.npz'
        if kept and kept.exists() and name != 'maps': made = dict(np.load(kept)); print(f'{name}: from {kept}', flush=True); continue
        made = make(*([made] if made else []))
        if kept: o.keep.mkdir(parents=True, exist_ok=True); np.savez(kept, **made)
        print(f'{name}: {time.time() - began:.0f} s', flush=True)
    write(made, o.out)
    if o.look: look(made, o.look)
    print('done after', round(time.time() - began), 's')
