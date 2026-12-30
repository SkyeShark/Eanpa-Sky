"""The destroyed moon of Shieldworld, worked out beforehand; engine/shattered_moon.js draws it.

Our own moon, its near side towards us: real relief and the colours of assets/moon_color_4k.jpg outside, layers and a dying
core inside; every plate wears the piece of the map it broke out of. Two maps make the body: the old surface, seen from the
middle (r(direction)), and the broken face, seen straight on (height(u, v) along B). What lies below both is rock.
Meshes, normal pictures and horizons (for shadows from any side) are simple sums then.
Lengths in radii of the moon. +Z is towards the viewer, +X right, +Y up.

  python qa/bake-moon.py heights ldem_16_uint.tif   once: the relief of the real moon, from NASA's CGI Moon Kit (public domain)
  python qa/bake-moon.py body 2048                  the old surface and the broken face                       half a minute
  python qa/bake-moon.py chunks 256                 plates and boulders                                       half a minute
  python qa/bake-moon.py dust 100 2048 256          the dust, lit from six sides                              three minutes
  python qa/bake-moon.py scene 2048 256 160 early   a drawing without the engine, to judge the shapes by      a minute
  python qa/bake-moon.py paths 2048 256             an orbit for every piece, so that none ever touches another   three minutes
  python qa/bake-moon.py bake 2048 256 256          pictures of everything                                    three to ten minutes
  python qa/bake-moon.py bake 2048 256 256 pieces   ... of the pieces only                                    half a minute
  python qa/bake-moon.py write assets/moon          the files the engine loads

Between the steps it keeps its numbers in .artifacts/moon. Needs numpy, numba, scipy and Pillow."""
import os, sys, time, math
os.environ.setdefault('NUMBA_NUM_THREADS', '3'); os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
import numpy as np, numba as nb
W = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '.artifacts', 'moon').replace('\\', '/'); os.makedirs(W, exist_ok=True)
MOON = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'assets', 'moon_color_4k.jpg')
jit = nb.njit(fastmath=True, cache=True); fast = nb.njit(fastmath=True, cache=True, inline='always'); wide = nb.njit(fastmath=True, cache=True, parallel=True)

# ---------------------------------------------------------------- noise
@fast
def hsh(i, j, k, s):
    n = (i * 374761393 + j * 668265263 + k * 1274126177 + s * 974634777) & 0xffffffff
    n = ((n ^ (n >> 13)) * 1103515245) & 0xffffffff; n = ((n ^ (n >> 16)) * 2246822519) & 0xffffffff
    return ((n ^ (n >> 13)) & 0xffffff) / 16777216.0
@fast
def fade(t): return t * t * t * (t * (t * 6 - 15) + 10)
@fast
def smooth(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)
@jit
def noise(x, y, z, s):
    i, j, k = math.floor(x), math.floor(y), math.floor(z); u, v, w = fade(x - i), fade(y - j), fade(z - k); i, j, k = int(i), int(j), int(k)
    a = hsh(i, j, k, s) * (1 - u) + hsh(i + 1, j, k, s) * u; b = hsh(i, j + 1, k, s) * (1 - u) + hsh(i + 1, j + 1, k, s) * u
    c = hsh(i, j, k + 1, s) * (1 - u) + hsh(i + 1, j, k + 1, s) * u; d = hsh(i, j + 1, k + 1, s) * (1 - u) + hsh(i + 1, j + 1, k + 1, s) * u
    return ((a * (1 - v) + b * v) * (1 - w) + (c * (1 - v) + d * v) * w) * 2 - 1
@jit
def fbm(x, y, z, octaves, s):
    a, t = 0.5, 0.0
    for o in range(octaves):
        x, y, z = 0.36 * x + 0.48 * y - 0.80 * z, -0.80 * x + 0.60 * y, 0.48 * x + 0.64 * y + 0.60 * z          # (every octave turned against the one before, or a grid would show)
        t += a * noise(x, y, z, s + o); x, y, z, a = x * 2.03 + 1.7, y * 2.03 - 3.1, z * 2.03 + 0.6, a * 0.5
    return t
@jit
def cells(x, y, z, s):
    """nearest and second nearest seed, and a number of the nearest"""
    i, j, k = int(math.floor(x)), int(math.floor(y)), int(math.floor(z)); f1 = f2 = 9.0; own = 0.0
    for a in range(-1, 2):
        for b in range(-1, 2):
            for c in range(-1, 2):
                X, Y, Z = i + a, j + b, k + c; dx = X + hsh(X, Y, Z, s) - x; dy = Y + hsh(X, Y, Z, s + 1) - y; dz = Z + hsh(X, Y, Z, s + 2) - z
                d = dx * dx + dy * dy + dz * dz
                if d < f1: f2 = f1; f1 = d; own = hsh(X, Y, Z, s + 3)
                elif d < f2: f2 = d
    return math.sqrt(f1), math.sqrt(f2), own

# ---------------------------------------------------------------- what is solid
def unit(*v): v = np.array(v, float); return v / np.linalg.norm(v)
B = unit(0.90, 0.22, 0.38)                                        # towards the bite
V = unit(*np.cross([0, 0, 1.0], B)); U = np.cross(B, V)           # across it
SPAN = 1.12                                                       # the broken face's map reaches from -SPAN to SPAN
# (one broad break, a pit down to the core, and three pieces out of its rim, so that its outline is no circle)
BITES = np.array([[*(B * 2.62), 2.27], [*(B * 0.53 - V * 0.03), 0.37], [*(B * 0.93 + V * 0.86 + U * 0.16), 0.55], [*(B * 0.98 - V * 0.78 + U * 0.42), 0.50], [*(B * 1.06 - U * 0.80 - V * 0.10), 0.53]])
A0, A1, A2 = math.radians(14), math.radians(-5), math.radians(14)      # it is our own moon: its near side looks at us, turned a little
@jit
def on_map(x, y, z):
    """place on the real moon's maps (longitude 0 in the middle, north on top) of what we see in this direction"""
    c, s = math.cos(A2), math.sin(A2); x, y = x * c + y * s, -x * s + y * c; c, s = math.cos(A1), math.sin(A1); y, z = y * c - z * s, y * s + z * c
    return ((math.atan2(x, z) + A0) / (2 * math.pi) + 0.5) % 1.0, 0.5 - math.asin(max(-1.0, min(1.0, y))) / math.pi
@jit
def face_of(skin, x, y, z):
    """colour of the real moon there (linear)"""
    u, v = on_map(x, y, z); h, w = skin.shape[0], skin.shape[1]; u = u * w - 0.5; v = v * h - 0.5; i, j = math.floor(u), math.floor(v); a, b = u - i, v - j; i, j = int(i), int(j)
    j0, j1 = min(h - 1, max(0, j)), min(h - 1, max(0, j + 1)); i0, i1 = i % w, (i + 1) % w; r = [0.0, 0.0, 0.0]
    for q in range(3): r[q] = (skin[j0, i0, q] * (1 - a) + skin[j0, i1, q] * a) * (1 - b) + (skin[j1, i0, q] * (1 - a) + skin[j1, i1, q] * a) * b
    return r[0], r[1], r[2]
@jit
def relief(km, x, y, z):
    """height of the real moon in this direction (km)"""
    u, v = on_map(x, y, z); h, w = km.shape
    u = u * w - 0.5; v = v * h - 0.5; i, j = math.floor(u), math.floor(v); a, b = u - i, v - j; i, j = int(i), int(j)
    j0, j1 = min(h - 1, max(0, j)), min(h - 1, max(0, j + 1)); i0, i1 = i % w, (i + 1) % w
    return (km[j0, i0] * (1 - a) + km[j0, i1] * a) * (1 - b) + (km[j1, i0] * (1 - a) + km[j1, i1] * a) * b
@jit
def broad(x, y, z, bites):
    """metres (radii) to the removed part, its large shape only"""
    d = 9.0
    for q in range(bites.shape[0]):
        e = math.sqrt((x - bites[q, 0]) ** 2 + (y - bites[q, 1]) ** 2 + (z - bites[q, 2]) ** 2) - bites[q, 3]
        k = 0.05; h = max(k - abs(d - e), 0.0) / k; d = min(d, e) - h * h * k * 0.25
    return d
@jit
def blocks(x, y, z, s, sharp):
    """heights of blocks, each tilted its own way, that meet in steep slopes; -0.5 .. 0.5 or so"""
    i, j, k = int(math.floor(x)), int(math.floor(y)), int(math.floor(z)); total = weight = 0.0; least = 9.0
    for a in range(-1, 2):
        for b in range(-1, 2):
            for c in range(-1, 2):
                X, Y, Z = i + a, j + b, k + c; dx = X + hsh(X, Y, Z, s) - x; dy = Y + hsh(X, Y, Z, s + 1) - y; dz = Z + hsh(X, Y, Z, s + 2) - z
                least = min(least, dx * dx + dy * dy + dz * dz)
    least = math.sqrt(least)
    for a in range(-1, 2):
        for b in range(-1, 2):
            for c in range(-1, 2):
                X, Y, Z = i + a, j + b, k + c; dx = X + hsh(X, Y, Z, s) - x; dy = Y + hsh(X, Y, Z, s + 1) - y; dz = Z + hsh(X, Y, Z, s + 2) - z
                w = math.exp(-sharp * (math.sqrt(dx * dx + dy * dy + dz * dz) - least))
                if w > 1e-4: total += w * (hsh(X, Y, Z, s + 3) - 0.5 + 0.9 * ((hsh(X, Y, Z, s + 4) - 0.5) * dx + (hsh(X, Y, Z, s + 5) - 0.5) * dy + (hsh(X, Y, Z, s + 6) - 0.5) * dz)); weight += w
    return total / weight
@jit
def crust(dx, dy, dz, km, bites):
    """height of the old surface over the plain ball: the real moon's relief, cracks, and plates that have shifted beside the break"""
    near = math.exp(-max(broad(dx, dy, dz, bites), 0.0) / 0.21); e = 0.17
    ax, ay, az = dx + e * fbm(dx * 3.7, dy * 3.7, dz * 3.7, 5, 71), dy + e * fbm(dx * 3.7, dy * 3.7, dz * 3.7, 5, 76), dz + e * fbm(dx * 3.7, dy * 3.7, dz * 3.7, 5, 171)
    wide_ = smooth(-0.35, 0.55, noise(dx * 2.6 + 4, dy * 2.6, dz * 2.6, 176) + 0.9 * near)
    f1, f2, own = cells(ax / 0.40, ay / 0.40, az / 0.40, 81); gap = f2 - f1; g1, g2, small = cells(ax / 0.16, ay / 0.16, az / 0.16, 91); fine = g2 - g1
    top = relief(km, dx, dy, dz) / 1737.4 * 3.0 + near * (own - 0.42) * 0.13 + near * near * (small - 0.5) * 0.05
    return top - (0.006 + 0.24 * near) * wide_ * (1 - smooth(0.0, 0.016 + 0.11 * near * wide_, gap)) - 0.11 * near * near * (1 - smooth(0.0, 0.09, fine))
@jit
def broken(x, y, z):
    """relief of the broken face: blocks of three sizes, the layers the moon was built of, rubble"""
    wx, wy, wz = x + 0.06 * fbm(x * 3.1, y * 3.1, z * 3.1, 3, 11), y + 0.06 * fbm(x * 3.1, y * 3.1, z * 3.1, 3, 14), z + 0.06 * fbm(x * 3.1, y * 3.1, z * 3.1, 3, 17); rho = math.sqrt(x * x + y * y + z * z)
    layer = rho * 11 + 1.1 * noise(x * 2.4, y * 2.4, z * 2.4, 51) + 0.3 * noise(x * 9, y * 9, z * 9, 52); q = layer - math.floor(layer); hard = hsh(int(math.floor(layer)), 5, 7, 111)
    ridge = 1 - abs(noise(wx * 9, wy * 9, wz * 9, 53)) * 2
    return 0.24 * blocks(wx / 0.30, wy / 0.30, wz / 0.30, 21, 16.0) + 0.105 * blocks(wx / 0.125, wy / 0.125, wz / 0.125, 31, 13.0) + 0.045 * blocks(wx / 0.052, wy / 0.052, wz / 0.052, 41, 11.0) \
        + 0.035 * (hard - 0.3) * (smooth(0.0, 0.10, q) - smooth(0.70, 0.98, q)) + 0.012 * ridge + 0.022 * fbm(x * 17, y * 17, z * 17, 4, 61)
@jit
def face_at(u, v, b, bu, bv, bites):
    """height of the broken face (along b) at (u, v), and how much of its relief counts along b"""
    t = 1.3; gx = 0.0
    def at(t): return broad(b[0] * t + bu[0] * u + bv[0] * v, b[1] * t + bu[1] * u + bv[1] * v, b[2] * t + bu[2] * u + bv[2] * v, bites)
    # from outside through what is gone, down to the first rock
    while t > -1.2 and at(t) > 0: t -= 0.02
    for _ in range(400):
        f = at(t)
        if f > -1e-4 or t < -1.2: break
        t += f * 0.9
    x, y, z = b[0] * t + bu[0] * u + bv[0] * v, b[1] * t + bu[1] * u + bv[1] * v, b[2] * t + bu[2] * u + bv[2] * v
    return t + broken(x, y, z)

# ---------------------------------------------------------------- directions <-> a square picture (octahedron, its +Z point in the middle)
@fast
def to_dir(u, v):
    x, y = u * 2 - 1, v * 2 - 1; z = 1 - abs(x) - abs(y)
    if z < 0: x, y = (1 - abs(y)) * (1 if x >= 0 else -1), (1 - abs(x)) * (1 if y >= 0 else -1)
    l = math.sqrt(x * x + y * y + z * z); return x / l, y / l, z / l
@fast
def to_uv(x, y, z):
    l = abs(x) + abs(y) + abs(z); x, y = x / l, y / l
    if z < 0: x, y = (1 - abs(y)) * (1 if x >= 0 else -1), (1 - abs(x)) * (1 if y >= 0 else -1)
    return x * 0.5 + 0.5, y * 0.5 + 0.5
@wide
def radii(n, km, bites):
    r = np.empty((n, n), np.float32)
    for j in nb.prange(n):
        for i in range(n): dx, dy, dz = to_dir((i + 0.5) / n, (j + 0.5) / n); r[j, i] = 1 + crust(dx, dy, dz, km, bites)
    return r
@wide
def heights(n, span, b, bu, bv, bites):
    h = np.empty((n, n), np.float32)
    for j in nb.prange(n):
        for i in range(n): h[j, i] = face_at(((i + 0.5) / n * 2 - 1) * span, ((j + 0.5) / n * 2 - 1) * span, b, bu, bv, bites)
    return h
@jit
def tapped(h, u, v, span):
    n = h.shape[0]; u, v = (u / span * 0.5 + 0.5) * n - 0.5, (v / span * 0.5 + 0.5) * n - 0.5; u, v = min(max(u, 0.0), n - 1.001), min(max(v, 0.0), n - 1.001); i, j = int(u), int(v); a, b = u - i, v - j
    return (h[j, i] * (1 - a) + h[j, i + 1] * a) * (1 - b) + (h[j + 1, i] * (1 - a) + h[j + 1, i + 1] * a) * b
@jit
def tap(r, x, y, z):
    n = r.shape[0]; u, v = to_uv(x, y, z); u, v = u * n - 0.5, v * n - 0.5; i, j = math.floor(u), math.floor(v); a, b = u - i, v - j; i, j = int(i), int(j)
    def at(i, j):          # (over the border the picture goes on folded)
        if i < 0: i, j = -1 - i, n - 1 - j
        elif i >= n: i, j = 2 * n - 1 - i, n - 1 - j
        if j < 0: i, j = n - 1 - i, -1 - j
        elif j >= n: i, j = n - 1 - i, 2 * n - 1 - j
        return r[j, i]
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b

# ---------------------------------------------------------------- drawing (parallel rays from +Z)
@fast
def frame(x, y, z):
    """two directions across (x, y, z), steady everywhere but at -Z"""
    a = 1 / (1 + max(z, -0.9999)); b = -x * y * a; return 1 - x * x * a, b, -x, b, 1 - y * y * a, -y
@jit
def outside(r, h, x, y, z, b, bu, bv, span):
    """> 0 outside; which of the two maps says so (0 the old surface, 1 the broken face)"""
    l = math.sqrt(x * x + y * y + z * z) + 1e-9; a = l - tap(r, x / l, y / l, z / l); u, v = x * bu[0] + y * bu[1] + z * bu[2], x * bv[0] + y * bv[1] + z * bv[2]
    c = x * b[0] + y * b[1] + z * b[2] - tapped(h, u, v, span)
    return (a, 0) if a > c else (c, 1)
@jit
def hit(r, h, px, py, b, bu, bv, span):
    z = last = math.sqrt(max(1.24 - px * px - py * py, 0.0))
    while z > -1.2:
        f, k = outside(r, h, px, py, z, b, bu, bv, span)
        if f < 0:
            lo, hi = z, last
            for _ in range(10):
                m = (lo + hi) / 2
                if outside(r, h, px, py, m, b, bu, bv, span)[0] < 0: lo = m
                else: hi = m
            return hi, outside(r, h, px, py, hi, b, bu, bv, span)[1]
        last = z; z -= min(max(f * 0.45, 0.006), 0.1)
    return -9.0, 0
ROUND = np.array([0.0, 0.0, 1.0, 1.0])
@jit
def normal(r, dx, dy, dz, e, flat):
    a = frame(dx, dy, dz)
    def at(s, t):
        x, y, z = dx + a[0] * s + a[3] * t, dy + a[1] * s + a[4] * t, dz + a[2] * s + a[5] * t; l = math.sqrt(x * x + y * y + z * z); x, y, z = x / l, y / l, z / l
        k = tap(r, x, y, z); return squeezed(x * k, y * k, z * k, flat)
    p, q, s, t = at(e, 0.0), at(-e, 0.0), at(0.0, e), at(0.0, -e); ax, ay, az, bx, by, bz = p[0] - q[0], p[1] - q[1], p[2] - q[2], s[0] - t[0], s[1] - t[1], s[2] - t[2]
    x, y, z = ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx; l = math.sqrt(x * x + y * y + z * z) + 1e-12; return x / l, y / l, z / l
@jit
def sees(r, h, x, y, z, sun, soft, side, b, bu, bv, span):
    """0..1: how much of the sun this place sees over the horizon of its own map"""
    best = -9.0
    if side == 0:
        l0 = math.sqrt(x * x + y * y + z * z); ux, uy, uz = x / l0, y / l0, z / l0
    else: ux, uy, uz = b[0], b[1], b[2]
    up = sun[0] * ux + sun[1] * uy + sun[2] * uz; ax, ay, az = sun[0] - up * ux, sun[1] - up * uy, sun[2] - up * uz; l = math.sqrt(ax * ax + ay * ay + az * az) + 1e-9; ax, ay, az = ax / l, ay / l, az / l
    if side == 0:
        q = 0.004
        while q < 1.6:
            cs, sn = math.cos(q), math.sin(q); k = tap(r, ux * cs + ax * sn, uy * cs + ay * sn, uz * cs + az * sn); best = max(best, math.atan2(k * cs - l0, k * sn)); q += 0.004 + q * 0.06
    else:
        u, v, t = x * bu[0] + y * bu[1] + z * bu[2], x * bv[0] + y * bv[1] + z * bv[2], x * b[0] + y * b[1] + z * b[2]; du, dv = ax * bu[0] + ay * bu[1] + az * bu[2], ax * bv[0] + ay * bv[1] + az * bv[2]; q = 0.004
        while q < 2.1:
            U, V = u + du * q, v + dv * q; w = tapped(h, U, V, span); rr = 1.03 - U * U - V * V          # (only as far as the ball reaches)
            if rr <= 0: break
            best = max(best, math.atan2(min(w, math.sqrt(rr)) - t, q)); q += 0.004 + q * 0.06
    return smooth(-soft, soft, math.asin(max(-1.0, min(1.0, up))) - best)
@jit
def line(out, cover, depth, j, r, h, look, glow, sun, x0, y0, scale, soft, km, bites, b, bu, bv, span, skin):
    for i in range(cover.shape[1]):
        px, py = x0 + (i + 0.5) / scale, y0 - (j + 0.5) / scale
        if px * px + py * py > 1.35: continue
        z, side = hit(r, h, px, py, b, bu, bv, span)
        if z < -8: continue
        rho = math.sqrt(px * px + py * py + z * z)
        if side == 0: nx, ny, nz = normal(r, px / rho, py / rho, z / rho, 0.0016, ROUND)
        else:
            u, v, e = px * bu[0] + py * bu[1] + z * bu[2], px * bv[0] + py * bv[1] + z * bv[2], 0.0016; gu, gv = (tapped(h, u + e, v, span) - tapped(h, u - e, v, span)) / (2 * e), (tapped(h, u, v + e, span) - tapped(h, u, v - e, span)) / (2 * e)
            nx, ny, nz = b[0] - gu * bu[0] - gv * bv[0], b[1] - gu * bu[1] - gv * bv[1], b[2] - gu * bu[2] - gv * bv[2]; l = math.sqrt(nx * nx + ny * ny + nz * nz); nx, ny, nz = nx / l, ny / l, nz / l
        mu0, mu = max(nx * sun[0] + ny * sun[1] + nz * sun[2], 0.0), max(nz, 0.0); vis = sees(r, h, px, py, z, sun, soft, side, b, bu, bv, span) if mu0 > 0 else 0.0
        lit = (mu0 / max(mu0 + mu, 0.05) * 0.75 + mu0 * 0.25) * vis
        a = colour(px, py, z, rho, nx, ny, nz, side, km, bites, skin); g = a[3]; heat = (g, g * math.sqrt(g), g * g)
        cool = 0.25 + 0.75 * max(0.30 * nx + 0.42 * ny + 0.86 * nz, 0.0)
        for q in range(3): out[j, i, q] = a[q] * (lit * look[q] + look[3 + q] * cool) + glow[q] * heat[q]
        cover[j, i] = 1; depth[j, i] = z
@wide
def picture(r, h, look, glow, sun, size, x0, y0, scale, soft, km, bites, b, bu, bv, span, skin):
    H, w = size; out = np.zeros((H, w, 3), np.float32); cover = np.zeros((H, w), np.float32); depth = np.full((H, w), -99.0, np.float32)
    for j in nb.prange(H): line(out, cover, depth, j, r, h, look, glow, sun, x0, y0, scale, soft, km, bites, b, bu, bv, span, skin)
    return out, cover, depth
@jit
def colour(x, y, z, rho, nx, ny, nz, side, km, bites, skin):
    """what the place is made of: r g b and how much it still glows"""
    dx, dy, dz = x / rho, y / rho, z / rho; face = 1.0 if side == 0 else 0.0          # 1 on the old surface, 0 on broken rock
    t = fbm(x * 6, y * 6, z * 6, 5, 101); m0, m1, m2 = face_of(skin, dx, dy, dz); worn = 0.97 + 0.10 * t
    layer = rho * 11 + 1.1 * noise(x * 2.4, y * 2.4, z * 2.4, 51) + 0.3 * noise(x * 9, y * 9, z * 9, 52); q = layer - math.floor(layer); band = hsh(int(math.floor(layer)), 5, 7, 111)
    flat = max(nx * dx + ny * dy + nz * dz, 0.0)                                                # dust lies where it is level
    base = 0.065 + 0.10 * band + 0.035 * t + 0.045 * flat
    warm = 0.5 + 0.5 * noise(x * 3.3 + 7, y * 3.3, z * 3.3, 121)
    r0, g0, b0 = base * (1.10 + 0.16 * warm), base * (0.98 + 0.02 * warm), base * (0.92 - 0.12 * warm)
    r1, g1, b1 = m0 * worn, m1 * worn, m2 * worn
    # its core has not gone cold: in the deepest cracks it still glows
    wx, wy, wz = x + 0.045 * fbm(x * 8, y * 8, z * 8, 4, 131), y + 0.045 * fbm(x * 8, y * 8, z * 8, 4, 135), z + 0.045 * fbm(x * 8, y * 8, z * 8, 4, 139)
    f1, f2, own = cells(wx / 0.13, wy / 0.13, wz / 0.13, 141); e1, e2, one = cells(wx / 0.045, wy / 0.045, wz / 0.045, 151)
    vein = (1 - smooth(0.0, 0.10, f2 - f1)) + 0.45 * (1 - smooth(0.0, 0.14, e2 - e1)) * smooth(0.35, 0.9, one)
    deep = smooth(0.60, 0.13, rho + 0.10 * noise(x * 5, y * 5, z * 5, 161)); heat = deep * deep
    glow = (1 - face) * (heat * vein * (0.4 + 0.6 * own) + 0.07 * heat * heat); glow = max(glow, 0.0)
    k = face; return r0 * (1 - k) + r1 * k, g0 * (1 - k) + g1 * k, b0 * (1 - k) + b1 * k, glow

# ---------------------------------------------------------------- what has broken off: plates of the crust, and boulders
@jit
def chunk_reach(dx, dy, dz, k, c, planes, thick, km):
    """how far piece k reaches from its middle c in this direction, and 1 where it still wears the old surface.
    A plate is what lies between the planes to its neighbours, the old surface and an inner shell; a boulder only between planes."""
    t = 9.0; old = 0.0
    for q in range(planes.shape[1]):
        a = planes[k, q, 0] * dx + planes[k, q, 1] * dy + planes[k, q, 2] * dz
        if planes[k, q, 3] > 0 and a > 1e-4: t = min(t, planes[k, q, 3] / a)
    if thick[k] > 0:
        b = c[0] * dx + c[1] * dy + c[2] * dz; cc = c[0] ** 2 + c[1] ** 2 + c[2] ** 2; out = -b + math.sqrt(b * b + 1 - cc)
        if out < t: t = out; old = 1.0
        down = -b / math.sqrt(cc)
        if down > 1e-3 and thick[k] * 0.5 / down < t: t = thick[k] * 0.5 / down; old = 0.0
    x, y, z = c[0] + dx * t, c[1] + dy * t, c[2] + dz * t
    if old > 0:
        l = math.sqrt(x * x + y * y + z * z); f1, f2, own = cells(x / 0.34, y / 0.34, z / 0.34, 91 + k)
        return t + (relief(km, x / l, y / l, z / l) / 1737.4 * 3.0 - 0.012 * (1 - smooth(0.0, 0.05, f2 - f1))) / max((x * dx + y * dy + z * dz) / l, 0.45), old
    o = 13.7 * k                                                            # (boulders are not cut from one place)
    return max(t + 0.055 * blocks(x / 0.13 + o, y / 0.13, z / 0.13, 31, 12.0) + 0.026 * blocks(x / 0.055 + o, y / 0.055, z / 0.055, 41, 10.0) + 0.03 * fbm(x * 9 + o, y * 9, z * 9, 5, 61), 0.03), old
@wide
def chunk_maps(n, c, planes, thick, km):
    m = c.shape[0]; r = np.empty((m, n, n), np.float32); old = np.empty((m, n, n), np.float32)
    for k in nb.prange(m):
        for j in range(n):
            for i in range(n): dx, dy, dz = to_dir((i + 0.5) / n, (j + 0.5) / n); r[k, j, i], old[k, j, i] = chunk_reach(dx, dy, dz, k, c[k], planes, thick, km)
    return r, old
@fast
def squeezed(dx, dy, dz, flat):
    """A plate is laid out as flat as it is: seen from its middle as from the middle of a ball, its rim would get a handful of corners and pixels."""
    k = (dx * flat[0] + dy * flat[1] + dz * flat[2]) * (flat[3] - 1); return dx + flat[0] * k, dy + flat[1] * k, dz + flat[2] * k
@wide
def flat_maps(n, c, planes, thick, km, flat):
    """like chunk_maps, for the pictures and corners the engine gets: a piece reaches to squeezed(direction) * r"""
    m = c.shape[0]; r = np.empty((m, n, n), np.float32); old = np.empty((m, n, n), np.float32)
    for k in nb.prange(m):
        for j in range(n):
            for i in range(n):
                dx, dy, dz = to_dir((i + 0.5) / n, (j + 0.5) / n); x, y, z = squeezed(dx, dy, dz, flat[k]); l = math.sqrt(x * x + y * y + z * z); t, old[k, j, i] = chunk_reach(x / l, y / l, z / l, k, c[k], planes, thick, km); r[k, j, i] = t / l
    return r, old
PLATES, BOULDERS = 14, 6
def flatness(c, thick): return np.array([[*(a / np.linalg.norm(a)), 0.35] if t > 0 else [0, 0, 1, 1] for a, t in zip(c, thick)], float)
def pieces():
    """middles, planes to the neighbours and thickness of all pieces; the plates tile what is gone from the ball"""
    g = np.random.default_rng(11); seeds = []
    while len(seeds) < PLATES + 26:                                         # (some lie on the crust that stands: they only cut the plates' outer sides)
        d = g.normal(size=3); d /= np.linalg.norm(d)
        gone = broad(*d, BITES) < 0.02
        if all(np.linalg.norm(d - e) > 0.40 for e, _ in seeds) and (gone or broad(*d, BITES) < 0.45): seeds.append((d, gone))
        if len(seeds) >= PLATES and not gone and g.random() < 0.02: break
    inner = [d for d, gone in seeds if gone][:PLATES]; every = [d for d, _ in seeds]; m = len(inner) + BOULDERS
    c, planes, thick = np.zeros((m, 3)), np.zeros((m, 24, 4)), np.zeros(m)
    for k, d in enumerate(inner):
        thick[k] = 0.11 + 0.10 * g.random(); c[k] = d * (1 - thick[k] * 0.5); q = 0
        for e in every:
            if e is d or q >= 24: continue
            a = e - d; l = np.linalg.norm(a)
            if l < 1.1: a = a / l + 0.10 * g.normal(size=3); a /= np.linalg.norm(a); planes[k, q] = [*a, l * 0.5 * (0.86 + 0.2 * g.random())]; q += 1
    for k in range(len(inner), m):
        # (six of them stand like the sides of a box, so that no boulder runs on for ever)
        box = np.linalg.qr(g.normal(size=(3, 3)))[0]; long_ = 0.20 + 0.16 * g.random(3)
        for q in range(6): planes[k, q] = [*(box[q // 2] * (1 if q % 2 else -1)), long_[q // 2]]
        for q in range(6, 17): a = g.normal(size=3); a /= np.linalg.norm(a); planes[k, q] = [*a, 0.19 + 0.12 * g.random()]
    return c, planes, thick, np.array(inner)
def turn(axis, a):
    x, y, z = axis; c, s = math.cos(a), math.sin(a); t = 1 - c
    return np.array([[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]])
# The debris has spread along the moon's old path: a thin sheet, seen a little from above. ALONG it, ACROSS it (in the sheet), OVER it.
BEND = 9.0
def way(q):
    """middle of the stream q radii along from the moon, + right; it bends down on both sides"""
    a = q / BEND; return np.array([BEND * math.sin(a), -BEND * (1 - math.cos(a)) + 0.05 * q, 0.22 * q if q > 0 else 0.10 * q])
ACROSS = unit(0.0, -0.40, 0.92); OVER = unit(0.0, 0.92, 0.40)
def scatter(c, inner, far):
    """where every piece floats now: kind, place, size, turning. The large ones keep clear of each other and of the moon."""
    g = np.random.default_rng(5); big = []; n = len(inner)
    for k, d in enumerate(inner):                                           # the plates, flung off along the break, the middle ones farthest
        mid = max(0.0, d @ B); f = 0.16 + 1.15 * mid ** 3 * (0.7 + 0.6 * g.random()); axis = g.normal(size=3); axis /= np.linalg.norm(axis)
        big.append([k, c[k] + (d * 0.62 + B * 0.55) * f + np.array([0.06, -0.16, 0.0]) * f, 1.0, turn(axis, (0.12 + 0.6 * f) * (g.random() * 0.8 + 0.4))])
    def stray(q, size, spread):
        w = (0.16 + 0.17 * abs(q)) * spread; p = way(q) + ACROSS * g.normal() * w + OVER * g.normal() * w * 0.34; axis = g.normal(size=3); axis /= np.linalg.norm(axis)
        return [n + int(g.integers(BOULDERS)) if g.random() < 0.65 else int(g.integers(n)), p, size, turn(axis, g.random() * 6.28)]
    for size, q, spread in [(0.95, 2.15, 0.5), (0.72, 2.75, 0.8), (0.60, 1.75, 1.1), (0.55, 3.5, 0.6), (0.46, 2.45, 1.2), (0.42, -1.55, 0.7), (0.40, 3.05, 1.1), (0.36, 4.3, 0.6), (0.33, 1.55, 1.3), (0.30, -2.2, 0.6), (0.28, 3.9, 1.0), (0.27, 2.0, 1.4)]: big.append(stray(q, size, spread))
    reach_ = lambda e: far[e[0]] * e[2] * 0.80
    for _ in range(300):                                                    # pushed apart until nothing touches
        for i, a in enumerate(big):
            v = a[1]; l = np.linalg.norm(v); need = 1.02 + reach_(a) * 0.75 if v @ B < 0.30 else 0.0
            if l < need: a[1] = v / l * need
            pit = v - B * max(v @ B, 0.0); near = np.linalg.norm(pit - np.array([0.05, 0.10, 0.0]))
            if v @ B > 0.3 and v[2] > 0.25 and np.linalg.norm(v[:2] - np.array([0.62, 0.16])) < 0.42 + reach_(a) * 0.55: w = v[:2] - np.array([0.62, 0.16]); a[1] = v + np.array([*(w / (np.linalg.norm(w) + 1e-6) * 0.02), 0.0])      # (the view into the glowing pit stays free)
            for b in big[i + 1:]:
                flat = b[1][:2] - a[1][:2]; l = np.linalg.norm(flat) + 1e-9; room = (reach_(a) + reach_(b)) * 0.72
                if l < room and b[2] < 1.0: b[1] = b[1] + np.array([*(flat / l * (room - l) * 0.3), 0.0])
                d = b[1] - a[1]; l = np.linalg.norm(d) + 1e-9; need = reach_(a) + reach_(b)
                if l < need: push = d / l * (need - l) * 0.5; a[1] = a[1] - push * (b[2] / (a[2] + b[2])) * 1.2; b[1] = b[1] + push * (a[2] / (a[2] + b[2])) * 1.2
    out = [tuple(e) for e in big]
    clumps = [1.35, 1.9, 2.3, 2.9, 3.35, 4.1, 4.7]
    for count, small, large, right in ((70, 0.05, 0.22, 0.78), (330, 0.018, 0.075, 0.76), (900, 0.008, 0.028, 0.72)):
        for _ in range(count):
            for _ in range(40):
                q = (1.0 + 4.6 * g.random() ** 1.5 if g.random() < 0.45 else clumps[int(g.integers(len(clumps)))] + g.normal() * 0.16) if g.random() < right else -1.0 - 3.0 * g.random() ** 1.3
                e = stray(q, small * (large / small) ** (g.random() ** 2.2), 0.9)
                if np.linalg.norm(e[1]) > 1.03 + e[2] * 0.4 or e[1] @ B > 0.62: break
            out.append(tuple(e))
    return out
@jit
def draw_chunk(out, depth, r, old, p, size, R, middle, far, look, sun, x0, y0, scale, k, skin):
    """draws one piece into the picture; R turns its own directions into the moon's"""
    H, w = depth.shape; reach_ = far * size; i0, i1 = max(0, int((p[0] - reach_ - x0) * scale)), min(w - 1, int((p[0] + reach_ - x0) * scale) + 1); j0, j1 = max(0, int((y0 - p[1] - reach_) * scale)), min(H - 1, int((y0 - p[1] + reach_) * scale) + 1)
    for j in range(j0, j1 + 1):
        for i in range(i0, i1 + 1):
            X, Y = (x0 + (i + 0.5) / scale - p[0]) / size, (y0 - (j + 0.5) / scale - p[1]) / size; q = far * far - X * X - Y * Y
            if q <= 0: continue
            z = last = math.sqrt(q); low = -z; found = False
            def inside(z):
                l = math.sqrt(X * X + Y * Y + z * z) + 1e-9; a, b, c = X / l, Y / l, z / l
                return l - tap(r, R[0, 0] * a + R[1, 0] * b + R[2, 0] * c, R[0, 1] * a + R[1, 1] * b + R[2, 1] * c, R[0, 2] * a + R[1, 2] * b + R[2, 2] * c)
            while z > low:
                f = inside(z)
                if f < 0: found = True; break
                last = z; z -= min(max(f * 0.45, 0.008), 0.08)
            if not found: continue
            lo, hi = z, last
            for _ in range(8):
                m = (lo + hi) / 2
                if inside(m) < 0: lo = m
                else: hi = m
            z = hi; deep = p[2] + z * size
            if deep <= depth[j, i]: continue
            l = math.sqrt(X * X + Y * Y + z * z); a, b, c = X / l, Y / l, z / l; ox, oy, oz = R[0, 0] * a + R[1, 0] * b + R[2, 0] * c, R[0, 1] * a + R[1, 1] * b + R[2, 1] * c, R[0, 2] * a + R[1, 2] * b + R[2, 2] * c
            mx, my, mz = normal(r, ox, oy, oz, 0.012, ROUND); nx, ny, nz = R[0, 0] * mx + R[0, 1] * my + R[0, 2] * mz, R[1, 0] * mx + R[1, 1] * my + R[1, 2] * mz, R[2, 0] * mx + R[2, 1] * my + R[2, 2] * mz
            mu0, mu = max(nx * sun[0] + ny * sun[1] + nz * sun[2], 0.0), max(nz, 0.0)
            # the moon's own shadow lies on what floats behind it
            gx, gy, gz = p[0] + X * size, p[1] + Y * size, deep; along = gx * sun[0] + gy * sun[1] + gz * sun[2]; off = math.sqrt(max(gx * gx + gy * gy + gz * gz - along * along, 0.0)); free = 1.0 if along > 0 else smooth(0.90, 1.02, off)
            lit = (mu0 / max(mu0 + mu, 0.05) * 0.75 + mu0 * 0.25) * free; crust_ = tap(old, ox, oy, oz); t = fbm(ox * 4 + k, oy * 4, oz * 4, 4, 201)
            base = 0.115 + 0.05 * t; X_, Y_, Z_ = middle[0] + ox * l, middle[1] + oy * l, middle[2] + oz * l; l_ = math.sqrt(X_ * X_ + Y_ * Y_ + Z_ * Z_) + 1e-9; m = face_of(skin, X_ / l_, Y_ / l_, Z_ / l_); col = (base * 1.10 * (1 - crust_) + m[0] * crust_, base * 0.985 * (1 - crust_) + m[1] * crust_, base * 0.86 * (1 - crust_) + m[2] * crust_); cave = 1.0
            cool = 0.25 + 0.75 * max(0.30 * nx + 0.42 * ny + 0.86 * nz, 0.0)
            for q_ in range(3): out[j, i, q_] = col[q_] * (lit * look[q_] + look[3 + q_] * cool)
            depth[j, i] = deep

# ---------------------------------------------------------------- the paths: every loose piece is in an orbit of its own
# Seen from the wreck, which goes round the Earth itself, a loose piece moves as Hill's equations say. q along the old path (+ right, the
# side it comes from), u towards the Earth (ACROSS), v over the plane of the orbit (OVER), o how far the orbit has gone on (radians):
#   q = q0 - 1.5 u0 o - 2 A sin(o + a)     u = u0 + A cos(o + a)     v = v0 + V cos(o + b)
# So what is nearer to the Earth runs ahead (to the left), what is farther falls behind, and each swings once in an orbit. What drifts comes
# back at the beginning of its way when it has reached the end; its length is a whole number of laps in ORBITS orbits. So the whole wreck
# repeats itself exactly, and that nothing ever touches anything can be proved once and for all: closest() leaves no moment out.
# (What stays near the moon is held by it: it may stand off the plane or nearer to the Earth and still not drift.)
ORBITS = 12; TAU = 2 * math.pi
@fast
def spot(q, u, v):
    a = q / BEND; return BEND * math.sin(a), -BEND * (1 - math.cos(a)) + 0.05 * q + u * ACROSS[1] + v * OVER[1], 0.16 * q + 0.06 * (math.sqrt(q * q + 0.25) - 0.5) + u * ACROSS[2] + v * OVER[2]
def unspot(p):
    q = BEND * math.asin(max(-0.99, min(0.99, p[0] / BEND))); w = spot(q, 0.0, 0.0); y, z = p[1] - w[1], p[2] - w[2]; return q, y * ACROSS[1] + z * ACROSS[2], y * OVER[1] + z * OVER[2]
# (a path: 0 q0 or the beginning of the way, 1 u0, 2 v0, 3 length of the way, 4 how much of it is done at the start, 5 laps, 6 A, 7 a, 8 V, 9 b, 10 reach of the piece)
@fast
def moment(e, orbits):
    o = TAU * orbits; q = e[0]; size = 1.0
    if e[5] != 0:
        s = e[4] + e[5] * orbits / ORBITS; s -= math.floor(s); q += e[3] * s; size = smooth(0.0, 0.06, s) * (1 - smooth(0.90, 1.0, s))
    x, y, z = spot(q - 2 * e[6] * math.sin(o + e[7]), e[1] + e[6] * math.cos(o + e[7]), e[2] + e[8] * math.cos(o + e[9])); return x, y, z, size
@fast
def pace(e): return 1.06 * (abs(e[3] * e[5]) / ORBITS + TAU * 2 * e[6]) + TAU * math.sqrt(e[6] ** 2 + e[8] ** 2)          # (never farther than that in an orbit)
@fast
def anew(e, orbits):
    """when it next begins its way"""
    if e[5] == 0: return 1e9
    s = e[4] + e[5] * orbits / ORBITS; s -= math.floor(s); return orbits + (1 - s if e[5] > 0 else s) / abs(e[5]) * ORBITS + 1e-7
@jit
def off_body(d, half, x, y, z):
    n = d.shape[0]; g = half * (1 - 1.01 / n)
    if max(abs(x), abs(y), abs(z)) > g: return math.sqrt(x * x + y * y + z * z) - 1.11
    a, b, c = (x / half * 0.5 + 0.5) * n - 0.5, (y / half * 0.5 + 0.5) * n - 0.5, (z / half * 0.5 + 0.5) * n - 0.5; i, j, k = min(int(a), n - 2), min(int(b), n - 2), min(int(c), n - 2); a -= i; b -= j; c -= k
    return ((d[k, j, i] * (1 - a) + d[k, j, i + 1] * a) * (1 - b) + (d[k, j + 1, i] * (1 - a) + d[k, j + 1, i + 1] * a) * b) * (1 - c) + ((d[k + 1, j, i] * (1 - a) + d[k + 1, j, i + 1] * a) * (1 - b) + (d[k + 1, j + 1, i] * (1 - a) + d[k + 1, j + 1, i + 1] * a) * b) * c
@jit
def closest(a, b, body, d, half, gap, stop):
    """how near two pieces (body: a piece and the body) come to each other in all the time there is. Goes from moment to moment by the distance over the greatest speed. stop: at the first touch"""
    m, n = int(abs(a[5])), int(abs(b[5]))
    while n: m, n = n, m % n
    end = ORBITS / m if m else 1.0; speed = pace(a) + (0.0 if body else pace(b)); t = 0.0; best = 9.0; ta, tb = anew(a, 0.0), 1e9 if body else anew(b, 0.0)
    while t < end:
        x, y, z, s = moment(a, t)
        if body: free = off_body(d, half, x, y, z) - a[10] * s - gap
        else: X, Y, Z, S = moment(b, t); free = math.sqrt((x - X) ** 2 + (y - Y) ** 2 + (z - Z) ** 2) - a[10] * s - b[10] * S - gap
        best = min(best, free)
        if stop and free < 0: return best
        t = min(t + max(free / speed, 2e-4), ta if ta > t else 1e9, tb if tb > t else 1e9)
        if t >= ta: ta = anew(a, t)
        if t >= tb: tb = anew(b, t)
    return best
@jit
def fits(e, others, n, d, half, gap):
    if closest(e, e, True, d, half, 0.02, True) < 0: return False
    for i in range(n):
        if closest(e, others[i], False, d, half, gap, True) < 0: return False
    return True
@fast
def net(g, s, t):
    """the corners of a map's grid, and flat between them, as the engine draws it"""
    n = g.shape[0] - 1; x, y = min(max((s * 0.5 + 0.5) * n, 0.0), n - 1e-6), min(max((t * 0.5 + 0.5) * n, 0.0), n - 1e-6); i, j = int(x), int(y); a, b = x - i, y - j
    return (g[j, i] * (1 - a) + g[j, i + 1] * a) * (1 - b) + (g[j + 1, i] * (1 - a) + g[j + 1, i + 1] * a) * b
@jit
def nets(n, r, h, b, bu, bv, span, far):
    """how far the old surface and the broken face reach at the corners of their grids"""
    a, c = np.empty((n + 1, n + 1)), np.empty((n + 1, n + 1))
    for j in range(n + 1):
        for i in range(n + 1): s, t = i / n * 2 - 1, j / n * 2 - 1; x, y, z = place(0, s, t, r, h, b, bu, bv, span, far); a[j, i] = math.sqrt(x * x + y * y + z * z); x, y, z = place(1, s, t, r, h, b, bu, bv, span, far); c[j, i] = x * b[0] + y * b[1] + z * b[2]
    return a, c
@wide
def filled(n, half, r, h, b, bu, bv, span, far, near_, over_):
    """what is solid: the body as it was worked out, and as it is drawn"""
    s = np.zeros((n, n, n), np.bool_)
    for k in nb.prange(n):
        for j in range(n):
            for i in range(n):
                x, y, z = ((i + 0.5) / n * 2 - 1) * half, ((j + 0.5) / n * 2 - 1) * half, ((k + 0.5) / n * 2 - 1) * half
                l = math.sqrt(x * x + y * y + z * z)
                if l > 1.14: continue
                flat = math.sqrt(x * x + y * y) + 1e-9; round_ = math.atan2(flat, z) / far; w = round_ / flat; up = max(tap(r, x / (l + 1e-9), y / (l + 1e-9), z / (l + 1e-9)), net(near_, x * w, y * w) if round_ < 1 else 0.0)
                u, v = x * bu[0] + y * bu[1] + z * bu[2], x * bv[0] + y * bv[1] + z * bv[2]; s[k, j, i] = l < up and x * b[0] + y * b[1] + z * b[2] < max(tapped(h, u, v, span), net(over_, u / span, v / span))
    return s
STEPS = 36
@jit
def around(e, way):
    for j in range(STEPS): way[j, 0], way[j, 1], way[j, 2], _ = moment(e, j / STEPS); o = TAU * j / STEPS; way[j, 3], way[j, 4] = e[1] + e[6] * math.cos(o + e[7]), e[2] + e[8] * math.cos(o + e[9])
@jit
def price(i, e, way, ways, E, start, want, plate, d, half, gap, hard):
    """what is wrong with the path of a large piece: it touches something, has left its place in the picture, hides the glowing pit, stands in the way of the small ones that drift off behind, hardly moves"""
    sx, sy, sz = start[i]; dx, dy, dz = way[0, 0] - sx, way[0, 1] - sy, way[0, 2] - sz; bad = (dx * dx + dy * dy) * (1.6 if plate[i] else 0.6) + dz * dz * 0.12; mx = my = 0.0
    for j in range(STEPS):
        x, y, z, u, v = way[j]; mx += (x - sx) / STEPS; my += (y - sy) / STEPS; o = e[10] + gap - off_body(d, half, x, y, z); bad += max(o, 0.0) ** 2 * hard + 3 * max(z - 1.75, 0.0) ** 2 + 3 * max(-1.15 - z, 0.0) ** 2
        if z > 0.25: bad += 1.2 * max(0.40 + e[10] * 0.55 - math.sqrt((x - 0.62) ** 2 + (y - 0.16) ** 2), 0.0) ** 2
        if x > 0.9: bad += 0.5 * max(e[10] + 0.17 - math.sqrt((u + 0.42) ** 2 + 0.5 * v * v), 0.0) ** 2
        for k in range(E.shape[0]):
            if k == i: continue
            need = e[10] + E[k, 10] + gap; l = (x - ways[k, j, 0]) ** 2 + (y - ways[k, j, 1]) ** 2 + (z - ways[k, j, 2]) ** 2
            if l < need * need: bad += (need - math.sqrt(l)) ** 2 * hard
    a, v = e[6] / want[i, 0], e[8] / want[i, 1]; return bad + (mx * mx + my * my) * (9.0 if plate[i] else 5.0) + 0.30 * max(1 - a, 0.0) ** 2 + 0.10 * max(1 - v, 0.0) ** 2 + 0.6 * max(a - 1.6, 0.0) ** 2 + 0.6 * max(v - 1.8, 0.0) ** 2
@jit
def settle(E, start, want, plate, d, half, gap, steps, seed):
    """the large pieces find paths beside each other: many small changes, each kept if it is better, at first also some that are worse"""
    np.random.seed(seed); n = E.shape[0]; ways = np.empty((n, STEPS, 5)); way = np.empty((STEPS, 5)); g = np.random.normal
    for i in range(n): around(E[i], ways[i])
    for s in range(steps):
        f = min(s / steps / 0.8, 1.0); heat = 0.02 * (1 - f) ** 3; hard = 4.0 + 200 * f * f if f < 1 else 4000.0; size = 0.25 * (1 - f) ** 1.5 + 0.004; i = np.random.randint(n); e = E[i].copy(); m = np.random.random()
        if m < 0.5: e[0] += g() * size; e[1] += g() * size; e[2] += g() * size
        elif m < 0.7: e[6] = abs(e[6] + g() * size * 0.5); e[8] = abs(e[8] + g() * size * 0.5)
        elif m < 0.9: a, b = e[7], e[9]; e[7] += g() * size * 6; e[9] += g() * size * 6; e[0] += 2 * e[6] * (math.sin(e[7]) - math.sin(a)); e[1] += e[6] * (math.cos(a) - math.cos(e[7])); e[2] += e[8] * (math.cos(b) - math.cos(e[9]))          # (another phase, the same place at the start)
        else: e[1] += g() * size * 2
        around(e, way); a, b = price(i, E[i], ways[i], ways, E, start, want, plate, d, half, gap, hard), price(i, e, way, ways, E, start, want, plate, d, half, gap, hard)
        if b < a or np.random.random() < math.exp((a - b) / max(heat, 1e-9)): E[i] = e; ways[i] = way
    return E
def bodies_of(r, rf, flat):
    """of every kind of piece: its middle of mass, its long axis, how much harder it is to turn over than to roll about that and than to turn in its plane (from its moments of inertia), and how far its corners reach from its middle"""
    n = r.shape[1]; D = np.array([[to_dir((i + 0.5) / n, (j + 0.5) / n) for i in range(n)] for j in range(n)]); g = (np.arange(n) + 0.5) / n * 2 - 1; w = (abs(g)[:, None] + abs(g) <= 1) * 1.0; X, Y = np.meshgrid(g, g); X, Y = np.where(w > 0, X, 1 - abs(Y)), np.where(w > 0, Y, 1 - abs(X)); w = (X * X + Y * Y + (1 - abs(X) - abs(Y)) ** 2) ** -1.5; w *= 4 * np.pi / w.sum(); out = []
    for k in range(len(r)):
        a = r[k].astype(float); v = (a ** 3 / 3 * w).sum(); m = (D * (a ** 4 / 4 * w)[..., None]).sum((0, 1)) / v; M = np.einsum('ija,ijb,ij->ab', D, D, a ** 5 / 5 * w) / v - np.outer(m, m); I, axes = np.linalg.eigh(np.trace(M) * np.eye(3) - M)
        out.append(dict(middle=m, long=axes[:, 0], slim=(I[1] + I[2]) / 2 / I[0] - 1, wide=(I[0] + I[1]) / 2 / I[2] - 1, reach=max(np.linalg.norm(np.array(p) - m) for p in corners(rf[k], flat[k]))))
    return out
def corners(r, flat): return [np.array(squeezed(*(np.array(d) * tap(r, *d)), flat)) for j in range(PER + 1) for i in range(PER + 1) for d in [to_dir(min(max(i / PER, 1e-6), 1 - 1e-6), min(max(j / PER, 1e-6), 1 - 1e-6))]]
def cover(start, plates): return int(np.argmin(np.linalg.norm(np.array(start)[:plates, :2] - np.array([0.78, -0.52]), axis=1)))          # the plate that lies before the most ragged part of the rim
def paths(floating, plates, reach, d, half):
    """a path for every piece of scatter(): at the start each is where it was, and from there it goes round, swings or drifts, always clear of all others"""
    t = time.time(); g = np.random.default_rng(3); kind = np.array([a[0] for a in floating]); start = np.array([a[1] for a in floating]); size = np.array([a[2] for a in floating]); r = reach[kind] * size; plate = np.arange(len(floating)) < plates; large = np.where(plate | (size > 0.24))[0]; best = None
    want = np.where(plate[large][:, None], [[0.22, 0.13]], [[0.36, 0.20]]); lid = cover(start, plates); start[lid] += [0.13, 0.03, 0.0]; want[list(large).index(lid)] = [0.09, 0.05]          # (it stays over the rim)
    for seed in range(8):
        if best is not None and best[0] > 0 and seed > 2: break
        E = settle(np.array([[*unspot(p), 0, 0, 0, 0.15, g.random() * TAU, 0.08, g.random() * TAU, a] for p, a in zip(start[large], r[large])]), start[large], want, plate[large], d, half, 0.04, 2000000, seed)
        free = min(min(closest(a, a, True, d, half, 0.0, False) for a in E), min(closest(a, b, False, d, half, 0.0, False) for i, a in enumerate(E) for b in E[:i])); score = E[:, 6].mean() - 40 * max(0.015 - free, 0); print(f'  the large ones, try {seed}: always {free:.3f} apart, swing {2 * E[:, 6].mean():.2f}; {time.time() - t:.0f} s', flush=True)
        if best is None or score > best[0]: best = (score, E)
    n = len(large); E = np.zeros((len(floating), 11)); E[:n] = best[1]; order = [*large]; rest = [i for i in np.argsort(-r) if i not in set(order)]; told = dict(swings=0, drifts=0, goes_round=0, no_room=0)
    going_round = {rest[j] for j in (2, 5, 9, 14, 20, 27, 35, 44)}                                 # (some stones for the eye, and a share of the grains)
    for i in rest:
        q, u, v = unspot(start[i]); right = q > 0; chance = g.random(); does = 'goes_round' if i in going_round or size[i] <= 0.030 and chance < 0.045 else 'swings' if size[i] > 0.06 or chance < (0.45 if size[i] > 0.030 else 0.25) else 'drifts'; found = False
        for attempt in range(1600):
            if attempt == 1100 and does == 'drifts': does = 'swings'
            much = 0.9 if attempt < 150 else 0.5 if attempt < 300 else 0.9 if attempt < 1000 else 0.4; off = 0.0 if attempt < 60 else 0.12 if attempt < 150 else 0.3
            if attempt >= 300 and attempt % 10 == 0:                                                # (no room near its place: another one in the stream)
                f = g.random(); q = 1.0 + 4.6 * f ** 1.4 if right else -1.1 - 3.0 * f ** 1.3; w = (0.16 + 0.17 * abs(q)) * 0.9; u, v = g.normal() * w, g.normal() * w * 0.34
            Q, U, H = q + g.normal() * off, u + g.normal() * off * 0.6, v + g.normal() * off * 0.4; b = g.random() * TAU
            if does == 'goes_round': e = [0, 0, 0, 0, 0, 0, 1.18 + r[i] + 0.75 * g.random() ** 1.5, b, 0.15 + 0.9 * g.random(), g.random() * TAU, r[i]]
            else:
                c = math.cos(b); V = max(min(abs(H / c) if abs(c) > 0.05 else 9, 0.62 * much + 0.05), 0.04 + 0.10 * g.random())
                if does == 'swings':
                    A = (0.06 + 0.42 * g.random()) * much; a = g.random() * TAU
                    if abs(U) < A * 0.95 and g.random() < 0.8: a = math.acos(U / A) * (1 if g.random() < 0.5 else -1)
                    e = [Q + 2 * A * math.sin(a), U - A * math.cos(a), H - V * c, 0, 0, 0, A, a, V, b, r[i]]
                else:
                    laps = int(g.choice([2, 3, 4, 6, 12], p=[0.08, 0.15, 0.22, 0.35, 0.20] if right else [0.22, 0.30, 0.27, 0.17, 0.04])); A = (0.05 + 0.45 * g.random() ** 1.5) * much
                    if right: first = 0.95 + 0.6 * g.random() ** 2; last = max(2.0 + 3.7 * g.random() ** 0.8, min(Q + 0.5, 5.7))
                    else: first = min(-(2.2 + 2.2 * g.random()), max(Q - 0.5, -4.4)); last = -1.12 - 0.3 * g.random() ** 2; laps = -laps
                    way = last - first; u0 = -way * laps / (3 * math.pi * ORBITS); c0 = (U - u0) / A
                    if abs(V * c - H) > 0.10 + off or abs(U - u0) > A + 0.12 + off: continue
                    a = math.acos(max(-0.98, min(0.98, c0))) * (1 if g.random() < 0.5 else -1); done = (Q + 2 * A * math.sin(a) - first) / way
                    if not 0.02 < done < 0.97: continue
                    e = [first, u0, 0, way, done, laps, A, a, V, b, r[i]]
            e = np.array(e, float)
            if fits(e, E, n, d, half, 0.012 if r[i] > 0.012 else 0.006): found = True; break
        told[does if found else 'no_room'] += 1
        if found: E[n] = e; order.append(i); n += 1
    print(' ', n, 'pieces:', told, f'{time.time() - t:.0f} s'); return E[:n], np.array(order)

# ---------------------------------------------------------------- the dust among it
DX0, DX1, DY0, DY1, DZ0, DZ1 = -3.6, 5.6, -2.5, 1.9, -1.3, 1.5
@jit
def dust(x, y, z, big, bend, across, over, b):
    """how much dust there is: a thin sheet of long lanes along the old path, a churned cloud before the break, veils round the large pieces"""
    a = math.asin(max(-0.999, min(0.999, x / bend))); q = a * bend; cy, cz = -bend * (1 - math.cos(a)) + 0.05 * q, 0.22 * q if q > 0 else 0.10 * q
    dy, dz = y - cy, z - cz; u, v = dy * across[1] + dz * across[2], dy * over[1] + dz * over[2]; w = 0.20 + 0.19 * abs(q)
    wob = 0.10 * noise(q * 0.9, u * 2, 3.0, 301); v2 = v + wob * w
    amount = smooth(0.5, 1.3, q) * math.exp(-max(q - 1.2, 0.0) / 1.9) * smooth(5.5, 3.8, q) + 0.45 * smooth(0.7, 1.4, -q) * math.exp(-max(-q - 1.2, 0.0) / 1.1) * smooth(3.5, 2.4, -q)
    sheet = amount * math.exp(-0.9 * (u / w) ** 2 - (v2 / (0.13 * w)) ** 2); d = 0.0
    if sheet > 0.004:
        t = u / w * 3.2 + 0.55 * noise(q * 1.3, u * 3, v * 5, 303); lane = fbm(q * 0.42, t * 2.3, v2 / w * 4, 6, 305); mix = fbm(q * 4.3, u * 7 + 9, v * 11, 6, 315)
        d += sheet * max(0.0, 0.10 + 1.9 * lane + 1.0 * mix) * 1.15
    bx, by, bz = x - b[0] * 1.20, y - b[1] * 1.20 + 0.10, z - b[2] * 1.05; r2 = (bx * bx * 0.8 + by * by * 1.5 + bz * bz) / 0.34
    if r2 < 6:
        c = 0.10; wx, wy, wz = x + c * noise(x * 3, y * 3, z * 3, 321), y + c * noise(x * 3, y * 3, z * 3, 322), z + c * noise(x * 3, y * 3, z * 3, 323); f = fbm(wx * 3.9, wy * 3.9, wz * 3.9, 7, 325); ridge = 1 - abs(noise(wx * 6.5, wy * 6.5, wz * 6.5, 331)) * 2.4
        # flung out of the break: long rays from its middle, stirred by the smaller eddies
        ex, ey, ez = wx - b[0] * 0.12, wy - b[1] * 0.12, wz - b[2] * 0.12; far = math.sqrt(ex * ex + ey * ey + ez * ez) + 1e-6; ex, ey, ez = ex / far, ey / far, ez / far
        ray = fbm(ex * 6.5 + far * 0.35, ey * 6.5 - far * 0.30, ez * 6.5 + 4, 6, 351); fine = 1 - abs(noise(ex * 21 + far * 0.6, ey * 21, ez * 21, 361)) * 2
        d += math.exp(-r2) * max(0.0, -0.13 + 1.05 * f + 1.45 * ray + 0.10 * ridge + 0.13 * fine) * 0.95 * (0.55 + 0.75 * math.exp(-far * 0.9))
    veil = 0.0
    for k in range(big.shape[0]):
        ex, ey, ez = x - big[k, 0], y - big[k, 1], z - big[k, 2]; e = (ex * ex + ey * ey + ez * ez) / (big[k, 3] ** 2)
        if e < 7: veil += math.exp(-e * 0.9) * big[k, 4]
    if veil > 0.01: d += 0.6 * veil * max(0.0, -0.04 + 1.6 * fbm(x * 5.1, y * 5.1, z * 5.1, 6, 341))
    return d
@wide
def dust_grid(n, big, bend, across, over, b, box):
    nx, ny, nz = n; g = np.empty((nz, ny, nx), np.float32)
    for k in nb.prange(nz):
        for j in range(ny):
            for i in range(nx): g[k, j, i] = dust(box[0] + (i + 0.5) / nx * (box[1] - box[0]), box[3] - (j + 0.5) / ny * (box[3] - box[2]), box[4] + (k + 0.5) / nz * (box[5] - box[4]), big, bend, across, over, b)
    return g
@wide
def along_view(g, light, depth, box, sigma):
    """what of it the viewer sees, once for every light: front to back, only as far as something solid"""
    m, nz, ny, nx = light.shape; out = np.zeros((m, ny, nx), np.float32); through = np.ones((ny, nx), np.float32); dz = (box[5] - box[4]) / nz
    for j in nb.prange(ny):
        for i in range(nx):
            t = 1.0
            for k in range(nz - 1, -1, -1):
                if box[4] + (k + 0.5) * dz < depth[j, i]: break
                a = 1 - math.exp(-g[k, j, i] * sigma * dz)
                for q in range(m): out[q, j, i] += t * a * light[q, k, j, i]
                t *= 1 - a
            through[j, i] = t
    return out, through

# ---------------------------------------------------------------- pictures for the engine
FAR = math.radians(118); SIDES = 8; GRID = 96; PER = 24; EDGE = 0.04             # the old surface's map reaches so far round; horizons; cells of the body's two grids and of a piece's; range of the cut
@jit
def polar(s, t, far):
    """a round map of the side turned to us: how far from its middle = how far round"""
    l = math.sqrt(s * s + t * t); a = min(l, 1.0) * far
    if l < 1e-9: return 0.0, 0.0, 1.0
    return math.sin(a) * s / l, math.sin(a) * t / l, math.cos(a)
@jit
def place(side, s, t, r, h, b, bu, bv, span, far):
    if side == 0: x, y, z = polar(s, t, far); k = tap(r, x, y, z); return x * k, y * k, z * k
    u, v = s * span, t * span; k = tapped(h, u, v, span); return b[0] * k + bu[0] * u + bv[0] * v, b[1] * k + bu[1] * u + bv[1] * v, b[2] * k + bu[2] * u + bv[2] * v
@jit
def rises(side, x, y, z, ax, ay, az, r, h, b, bu, bv, span):
    """height of the horizon (radians) from (x, y, z) in the level direction a"""
    best = -1.2; q = 0.005
    if side == 0:
        l0 = math.sqrt(x * x + y * y + z * z); ux, uy, uz = x / l0, y / l0, z / l0
        while q < 1.6: cs, sn = math.cos(q), math.sin(q); k = tap(r, ux * cs + ax * sn, uy * cs + ay * sn, uz * cs + az * sn); best = max(best, math.atan2(k * cs - l0, k * sn)); q += 0.004 + q * 0.05
        return best
    u, v, t = x * bu[0] + y * bu[1] + z * bu[2], x * bv[0] + y * bv[1] + z * bv[2], x * b[0] + y * b[1] + z * b[2]; du, dv = ax * bu[0] + ay * bu[1] + az * bu[2], ax * bv[0] + ay * bv[1] + az * bv[2]
    while q < 2.1:
        U_, V_ = u + du * q, v + dv * q; rr = 1.03 - U_ * U_ - V_ * V_
        if rr <= 0: break
        best = max(best, math.atan2(min(tapped(h, U_, V_, span), math.sqrt(rr)) - t, q)); q += 0.004 + q * 0.05
    return best
@wide
def bake_body(n, r, h, km, bites, b, bu, bv, span, far, edge, skin):
    col, nor, sky = np.zeros((n, 2 * n, 4), np.float32), np.zeros((n, 2 * n, 4), np.float32), np.zeros((n, 2 * n, 8), np.float32)
    for j in nb.prange(n):
        for i in range(2 * n):
            side = 0 if i < n else 1; s, t = ((i % n) + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1; e = 1.0 / n
            x, y, z = place(side, s, t, r, h, b, bu, bv, span, far); p = place(side, s + e, t, r, h, b, bu, bv, span, far); q = place(side, s - e, t, r, h, b, bu, bv, span, far); f = place(side, s, t + e, r, h, b, bu, bv, span, far); g = place(side, s, t - e, r, h, b, bu, bv, span, far)
            ax, ay, az, cx, cy, cz = p[0] - q[0], p[1] - q[1], p[2] - q[2], f[0] - g[0], f[1] - g[1], f[2] - g[2]; nx, ny, nz = ay * cz - az * cy, az * cx - ax * cz, ax * cy - ay * cx; l = math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-12; nx, ny, nz = nx / l, ny / l, nz / l
            rho = math.sqrt(x * x + y * y + z * z); ux, uy, uz = (x / rho, y / rho, z / rho) if side == 0 else (b[0], b[1], b[2])
            if nx * ux + ny * uy + nz * uz < 0: nx, ny, nz = -nx, -ny, -nz
            a = colour(x, y, z, rho, nx, ny, nz, side, km, bites, skin); u, v = x * bu[0] + y * bu[1] + z * bu[2], x * bv[0] + y * bv[1] + z * bv[2]
            free = tapped(h, u, v, span) - (x * b[0] + y * b[1] + z * b[2]) if side == 0 else tap(r, x / rho, y / rho, z / rho) - rho
            col[j, i, 0], col[j, i, 1], col[j, i, 2], col[j, i, 3] = a[0], a[1], a[2], min(max(0.5 + free / (2 * edge), 0.0), 1.0); nor[j, i, 0], nor[j, i, 1], nor[j, i, 2], nor[j, i, 3] = nx, ny, nz, a[3]
            fr = frame(ux, uy, uz) if side == 0 else (bu[0], bu[1], bu[2], uy * bu[2] - uz * bu[1], uz * bu[0] - ux * bu[2], ux * bu[1] - uy * bu[0])
            for k in range(8):
                w = k * math.pi / 4; cs, sn = math.cos(w), math.sin(w); sky[j, i, k] = rises(side, x, y, z, fr[0] * cs + fr[3] * sn, fr[1] * cs + fr[4] * sn, fr[2] * cs + fr[5] * sn, r, h, b, bu, bv, span)
    return col, nor, sky
@jit
def rough(x, y, z, nx, ny, nz, much):
    """a normal with the relief of the broken face of the moon on it, and how high the place lies"""
    e = 0.006; h = broken(x, y, z); gx, gy, gz = (broken(x + e, y, z) - h) / e, (broken(x, y + e, z) - h) / e, (broken(x, y, z + e) - h) / e
    much *= min(1.0, 1.5 / (math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-9)); g = gx * nx + gy * ny + gz * nz; nx, ny, nz = nx - much * (gx - g * nx), ny - much * (gy - g * ny), nz - much * (gz - g * nz); l = math.sqrt(nx * nx + ny * ny + nz * nz); return nx / l, ny / l, nz / l, h
@wide
def bake_chunks(n, gutter, r, old, middle, skin, flat):
    m = r.shape[0]; col, nor = np.zeros((4 * n, 4 * n, 4), np.float32), np.zeros((4 * n, 4 * n, 4), np.float32)
    for k in nb.prange(m):
        for j in range(n):
            for i in range(n):
                u, v = (i + 0.5 - gutter) / (n - 2 * gutter), (j + 0.5 - gutter) / (n - 2 * gutter)
                if u < 0: u, v = -u, 1 - v
                elif u > 1: u, v = 2 - u, 1 - v
                if v < 0: u, v = 1 - u, -v
                elif v > 1: u, v = 1 - u, 2 - v
                x, y, z = to_dir(u, v); a = normal(r[k], x, y, z, 0.014, flat[k]); c = tap(old[k], x, y, z); k_ = tap(r[k], x, y, z); px, py, pz = squeezed(x * k_, y * k_, z * k_, flat[k]); l = math.sqrt(px * px + py * py + pz * pz) + 1e-9; dx, dy, dz = px / l, py / l, pz / l; t = fbm(dx * 4 + k, dy * 4, dz * 4, 5, 201); w = 0.5 + 0.5 * noise(dx * 2 + k, dy * 2, dz * 2, 211); base = 0.115 + 0.06 * t; X, Y, Z = middle[k, 0] + px, middle[k, 1] + py, middle[k, 2] + pz; l = math.sqrt(X * X + Y * Y + Z * Z) + 1e-9; m0, m1, m2 = face_of(skin, X / l, Y / l, Z / l); rise = 0.0
                if flat[k, 3] < 1 and c < 0.99: a0, a1, a2, rise = rough(X, Y, Z, a[0], a[1], a[2], 0.42 * (1 - c)); a = (a0, a1, a2); rise = min(max(rise * 1.5, -0.32), 0.22) * (1 - c)          # (the back of a plate has broken off like the face it left behind)
                # what lies deeper than its surroundings is darker
                e = 0.09; f = frame(x, y, z); mean = 0.0
                for q in range(8): g = q * math.pi / 4; cs, sn = math.cos(g) * e, math.sin(g) * e; X, Y, Z = x + f[0] * cs + f[3] * sn, y + f[1] * cs + f[4] * sn, z + f[2] * cs + f[5] * sn; l = math.sqrt(X * X + Y * Y + Z * Z); mean += tap(r[k], X / l, Y / l, Z / l) / 8
                cave = min(max(1 - (mean / tap(r[k], x, y, z) - 1) * 7, 0.35), 1.12) * (1 + rise); J, I = (k // 4) * n + j, (k % 4) * n + i
                col[J, I, 0], col[J, I, 1], col[J, I, 2], col[J, I, 3] = (base * (1.10 + 0.05 * w) * (1 - c) + m0 * c) * cave, (base * 0.985 * (1 - c) + m1 * c) * cave, (base * (0.86 - 0.05 * w) * (1 - c) + m2 * c) * cave, c; nor[J, I, 0], nor[J, I, 1], nor[J, I, 2], nor[J, I, 3] = a[0], a[1], a[2], 1.0
    return col, nor
def quaternion(R):
    w = math.sqrt(max(0, 1 + R[0, 0] + R[1, 1] + R[2, 2])) / 2; x = math.copysign(math.sqrt(max(0, 1 + R[0, 0] - R[1, 1] - R[2, 2])) / 2, R[2, 1] - R[1, 2]); y = math.copysign(math.sqrt(max(0, 1 - R[0, 0] + R[1, 1] - R[2, 2])) / 2, R[0, 2] - R[2, 0]); z = math.copysign(math.sqrt(max(0, 1 - R[0, 0] - R[1, 1] + R[2, 2])) / 2, R[1, 0] - R[0, 1])
    q = np.array([x, y, z, w]); return q / np.linalg.norm(q)

def tone(c, exposure=1.0):
    """the engine's film curve (ACES as three.js fits it) and sRGB"""
    c = np.maximum(c * exposure / 0.6, 0); a = np.array([[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]]); b = np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]])
    c = c @ a.T; c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081); c = np.clip(c @ b.T, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)

if __name__ == '__main__':
    t = time.time(); what = sys.argv[1] if len(sys.argv) > 1 else sys.exit(__doc__)
    if what == 'heights':
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = None; km = np.asarray(Image.open(sys.argv[2])).astype(np.float32) / 2000 - 10; np.save(W + '/heights.npy', km); sys.exit(print(f'{km.shape}, {km.min():.1f} to {km.max():.1f} km'))          # (half metres above -10 km)
    km = np.load(W + '/heights.npy')
    vec = lambda a: np.ascontiguousarray(a, np.float64)
    # the very texture of the Earth's moon, made linear. Its mosaic is too bright towards the poles; highlands come out at
    # about 0.3, the seas at a third of that or less, and the brightest rays stay below 0.48 (the pictures hold up to 0.5)
    from PIL import Image as Image_
    skin = np.asarray(Image_.open(MOON).convert('RGB').resize((2048, 1024), Image_.LANCZOS)).astype(np.float32) / 255; skin = np.where(skin <= 0.04045, skin / 12.92, ((skin + 0.055) / 1.055) ** 2.4)
    pole = np.clip((np.abs(np.linspace(90, -90, 1024)) - 42) / 30, 0, 1)[:, None, None]; skin = skin / (1 + 0.32 * pole * pole * (3 - 2 * pole)); grey = np.maximum(skin.mean(axis=2, keepdims=True), 1e-4)
    want = 0.31 * (grey / 0.36) ** 1.30; want = np.where(want > 0.32, 0.32 + 0.15 * (1 - np.exp(-(want - 0.32) / 0.15)), want); skin = (skin / grey * want).astype(np.float32)
    if what == 'body':
        n = int(sys.argv[2]); r = radii(n, km, BITES); h = heights(n, SPAN, vec(B), vec(U), vec(V), BITES); np.savez(f'{W}/body_{n}.npz', r=r, h=h); print(f'body {n}: {time.time() - t:.1f} s, surface {r.min():.3f} to {r.max():.3f}, break {h.min():.3f} to {h.max():.3f}')
    if what == 'chunks':
        n = int(sys.argv[2]); c, planes, thick, inner = pieces(); r, old = chunk_maps(n, c, planes, thick, km); flat = flatness(c, thick); rf, of = flat_maps(n, c, planes, thick, km, flat); np.savez(f'{W}/chunks_{n}.npz', r=r, old=old, c=c, inner=inner, flat=flat, rf=rf, of=of); print(f'{len(c)} pieces, {len(inner)} of them plates: {time.time() - t:.1f} s, reach', r.max(axis=(1, 2)).round(2))
    if what == 'scene':
        from PIL import Image
        n, m, scale = int(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4]); q = np.load(f'{W}/body_{n}.npz'); e = np.load(f'{W}/chunks_{m}.npz'); where = scatter(e['c'], e['inner'], e['r'].max(axis=(1, 2))); star = np.array([1.0, 0.56, 0.30]) * 4.2; look = np.concatenate([star, [0.034, 0.078, 0.120]])
        lights = {'early': (-0.41, -0.90, 0.12), 'middle': (-0.01, -0.88, 0.47), 'late': (0.58, -0.47, 0.66)}; x0, x1, y0, y1 = -3.4, 5.0, 1.75, -2.35
        for name in (sys.argv[5].split(',') if len(sys.argv) > 5 else lights):
            sun = unit(*lights[name]); size = (int((y0 - y1) * scale), int((x1 - x0) * scale))
            col, cover, depth = picture(q['r'], q['h'], look, np.array([4.2, 1.7, 0.62]), sun, size, x0, y0, scale, math.radians(4), km, BITES, vec(B), vec(U), vec(V), SPAN, skin); body = depth > -50
            for i, (k, p, big, R) in enumerate(where): draw_chunk(col, depth, e['r'][k], e['old'][k], vec(p), big, vec(R), vec(e['c'][k]), float(e['r'][k].max()) * 1.02, look, sun, x0, y0, scale, i, skin)
            col = col + np.array([0.006, 0.007, 0.011]) * (depth < -50)[..., None]
            if os.path.exists(f'{W}/dust.npz') and 'plain' not in sys.argv:
                from scipy.ndimage import zoom
                d = np.load(f'{W}/dust.npz'); per = d['maps'].shape[2] / (DX1 - DX0); X, Y = np.meshgrid((x0 + (np.arange(size[1]) + 0.5) / scale - DX0) * per - 0.5, (DY1 - y0 + (np.arange(size[0]) + 0.5) / scale) * per - 0.5)
                from scipy.ndimage import map_coordinates
                tap2 = lambda a, fill=0.0: map_coordinates(a, [Y, X], order=1, cval=fill); w = sun * sun; m = [tap2(a) for a in d['maps']]; lit = w[0] * (m[0] if sun[0] > 0 else m[1]) + w[1] * (m[2] if sun[1] > 0 else m[3]) + w[2] * (m[4] if sun[2] > 0 else m[5])
                PX, PY = x0 + (np.arange(size[1]) + 0.5) / scale, y0 - (np.arange(size[0]) + 0.5) / scale; PX, PY = np.meshgrid(PX, PY); PZ = 0.2 * PX; al = PX * sun[0] + PY * sun[1] + PZ * sun[2]; off = np.sqrt(np.maximum(PX ** 2 + PY ** 2 + PZ ** 2 - al ** 2, 0)); free = np.where(al > 0, 1, np.clip((off - 0.80) / 0.35, 0, 1)); free = free * free * (3 - 2 * free)
                col = col * tap2(d['through'], 1.0)[..., None] + (lit * free)[..., None] * star * np.array([0.215, 0.215, 0.225]) + (0.5 * (m[2] + m[4]))[..., None] * np.array([0.034, 0.078, 0.120]) * 0.30 + m[6][..., None] * np.array([4.2, 1.1, 0.25]) * 0.9
            Image.fromarray((tone(col) * 255 + 0.5).astype(np.uint8)).save(f'{W}/scene_{name}.jpg', quality=93); print(name, f'{time.time() - t:.1f} s', len(where), 'pieces')
    if what == 'paths':                                                     # paths <body> <pieces>
        from scipy.ndimage import distance_transform_edt
        n, m = int(sys.argv[2]), int(sys.argv[3]); q = np.load(f'{W}/body_{n}.npz'); e = dict(np.load(f'{W}/chunks_{m}.npz')); of = bodies_of(e['r'], e['rf'], e['flat']); floating = scatter(e['c'], e['inner'], e['r'].max(axis=(1, 2))); half, cells_ = 1.25, 200
        inside = filled(cells_, half, q['r'], q['h'], vec(B), vec(U), vec(V), SPAN, FAR, *nets(GRID, q['r'], q['h'], vec(B), vec(U), vec(V), SPAN, FAR)); d = (distance_transform_edt(~inside) - distance_transform_edt(inside)).astype(np.float32) * (2 * half / cells_); print(f'the space round the body: {time.time() - t:.0f} s')
        E, order = paths(floating, len(e['inner']), np.array([a['reach'] for a in of]), d, half); np.savez(f'{W}/paths.npz', E=E, order=order, **{a: np.array([k[a] for k in of]) for a in of[0]})
    if what == 'dust':
        per = int(sys.argv[2]); n = int(sys.argv[3]); m = int(sys.argv[4]); q = np.load(f'{W}/body_{n}.npz'); e = np.load(f'{W}/chunks_{m}.npz'); far = e['r'].max(axis=(1, 2)); where = scatter(e['c'], e['inner'], far)
        box = np.array([DX0, DX1, DY0, DY1, DZ0, DZ1]); size = (round((DX1 - DX0) * per), round((DY1 - DY0) * per), round((DZ1 - DZ0) * per * 0.55))
        big = np.array([[*w[1], far[w[0]] * w[2] * 0.95 + 0.05, 0.55] for w in where if w[2] > 0.2 or w[0] < len(e['inner']) and w[2] == 1.0]); g = dust_grid(size, vec(big), BEND, vec(ACROSS), vec(OVER), vec(B), vec(box)); print('grid', g.shape, f'{time.time() - t:.0f} s', 'most', g.max(), 'mean', g.mean())
        sigma = 3.0; step = [(DX1 - DX0) / size[0], (DY1 - DY0) / size[1], (DZ1 - DZ0) / size[2]]; light = np.empty((6, *g.shape), np.float32)
        for a, (axis, flip) in enumerate([(2, True), (2, False), (1, False), (1, True), (0, True), (0, False)]):          # light from +x -x +y -y +z -z (y runs down in the picture)
            h = np.flip(g, axis) if flip else g; c = np.cumsum(h, axis=axis, dtype=np.float32) - h * 0.5; c = np.flip(c, axis) if flip else c; o = c * sigma * step[2 - axis]
            light[a] = 0.80 * np.exp(-o) + 0.20 * np.exp(-o * 0.22)          # (light goes round in thick dust and comes out again)
        _, _, solid = picture(q['r'], q['h'], np.zeros(6), np.zeros(3), unit(0, 0, 1), (size[1], size[0]), DX0, DY1, float(per), 0.07, km, BITES, vec(B), vec(U), vec(V), SPAN, skin)
        core = np.empty((1, *g.shape), np.float32); z, y, x = np.meshgrid(*[np.linspace(a, b, c, dtype=np.float32) for a, b, c in ((DZ0, DZ1, size[2]), (DY1, DY0, size[1]), (DX0, DX1, size[0]))], indexing='ij'); at = B * 0.24; r2 = (x - at[0]) ** 2 + (y - at[1]) ** 2 + (z - at[2]) ** 2; core[0] = 0.05 / (0.05 + r2) * np.clip(((x - at[0]) * B[0] + (y - at[1]) * B[1] + (z - at[2]) * B[2]) / np.sqrt(r2 + 1e-4) * 1.6, 0, 1); del x, y, z, r2
        maps, through = along_view(g, np.concatenate([light, core]), solid, vec(box), sigma); np.savez(f'{W}/dust.npz', maps=maps, through=through); print(f'dust {time.time() - t:.0f} s', 'thickest', 1 - through.min())
    if what == 'bake':                                                      # bake <body> <pieces> <pixels of a piece>: the slow part, kept in work/baked.npz
        n, m, tile = int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]); q = np.load(f'{W}/body_{n}.npz'); r, h = q['r'], q['h']; e = np.load(f'{W}/chunks_{m}.npz')
        last = dict(np.load(f'{W}/baked.npz')) if 'pieces' in sys.argv else None; col, nor, sky = (last[a] for a in ('col', 'nor', 'sky')) if last else bake_body(1024, r, h, km, BITES, vec(B), vec(U), vec(V), SPAN, FAR, EDGE, skin); cc, cn = bake_chunks(tile, 6, e['rf'], e['of'], e['c'], skin, e['flat']); np.savez(f'{W}/baked.npz', col=col, nor=nor, sky=sky, cc=cc, cn=cn, n=n, m=m); print(f'baked in {time.time() - t:.0f} s')
    if what == 'write':                                                     # write <folder>: pictures without a fourth channel (loaders spoil the colour where that is thin), and the numbers
        import json, base64
        from PIL import Image
        from scipy.ndimage import zoom
        out = sys.argv[2]; os.makedirs(out, exist_ok=True); k = np.load(f'{W}/baked.npz'); col, nor, sky, cc, cn = (k[a] for a in ('col', 'nor', 'sky', 'cc', 'cn')); q = np.load(f'{W}/body_{int(k["n"])}.npz'); r, h = q['r'], q['h']; e = dict(np.load(f'{W}/chunks_{int(k["m"])}.npz'))          # (dict: or every look would read the file again)
        srgb = lambda a: np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(np.maximum(a, 0), 1 / 2.4) - 0.055); two = lambda a: a.reshape(512, 2, 1024, 2, -1).mean(axis=(1, 3))
        def save(a, name, quality=93):
            im = Image.fromarray(np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8)); im.save(f'{out}/{name}', **(dict(quality=quality, subsampling=0, optimize=True) if name.endswith('jpg') else dict(optimize=True))); print(name, a.shape, f'{os.path.getsize(out + "/" + name) / 1e6:.2f} MB')
        save(srgb(col[..., :3] * 2), 'body_color.jpg', 91); save(nor[..., :3] * 0.5 + 0.5, 'body_normal.jpg', 91); save(srgb(cc[..., :3] * 2), 'pieces_color.jpg', 91); save(cn[..., :3] * 0.5 + 0.5, 'pieces_normal.jpg', 91)
        half = two(sky) / math.pi + 0.5; marks = two(np.dstack([col[..., 3], np.sqrt(np.clip(nor[..., 3], 0, 1))]))
        save(np.vstack([half[..., 0:3], half[..., 3:6], np.dstack([half[..., 6:8], marks[..., :1]])]), 'body_horizons.png')          # eight horizons, and where the two maps cut each other
        d = np.load(f'{W}/dust.npz'); maps, through = d['maps'], d['through']; f = (512 / maps.shape[1], 1024 / maps.shape[2]); fit = lambda a: np.clip(zoom(a, f, order=1), 0, None); most = float(maps[:6].max()); core = float(maps[6].max()); lay = lambda a: np.sqrt(np.clip(fit(a) / most, 0, 1))
        heat = marks[..., 1]; save(np.vstack([np.dstack([lay(maps[0]), lay(maps[1]), lay(maps[2])]), np.dstack([lay(maps[3]), lay(maps[4]), lay(maps[5])]), np.dstack([np.sqrt(np.clip(1 - fit(through), 0, 1)), np.sqrt(np.clip(fit(maps[6]) / core, 0, 1)), heat])]), 'dust.png')          # light from +x -x +y, -y +z -z; cover, the core's light in the dust, and how hot the body itself is
        # corners of the two maps' grids, and of every piece
        N = GRID; grid = [[place(side, i / N * 2 - 1, j / N * 2 - 1, r, h, vec(B), vec(U), vec(V), SPAN, FAR) for j in range(N + 1) for i in range(N + 1)] for side in (0, 1)]
        spokes = [[tap(e['rf'][k], *to_dir(min(max(i / PER, 1e-6), 1 - 1e-6), min(max(j / PER, 1e-6), 1 - 1e-6))) for j in range(PER + 1) for i in range(PER + 1)] for k in range(len(e['c']))]
        o = dict(np.load(f'{W}/paths.npz')); floating = scatter(e['c'], e['inner'], e['r'].max(axis=(1, 2))); plates = len(e['inner']); lid = cover([a[1] for a in floating], plates); rows = []          # (rank: 3 the plate over the rim, 2 a plate, 1 a boulder, 0 all others)
        for a, i in zip(o['E'], o['order']): k_, _, size, R = floating[i]; rows.append([k_, size, 3 if i == lid else 2 if i < plates else 1 if size > 0.24 else 0, *a[:6], a[6] * math.cos(a[7]), a[6] * math.sin(a[7]), a[8] * math.cos(a[9]), a[8] * math.sin(a[9]), *quaternion(R)])
        kinds = [dict(flat=[*e['flat'][i]], middle=[*o['middle'][i]], long=[*o['long'][i]], slim=o['slim'][i], wide=o['wide'][i]) for i in range(len(e['c']))]
        pack = lambda a, kind='<f4': base64.b64encode(np.asarray(a, kind).tobytes()).decode()
        info = dict(grid=N, bodies=pack(grid), pieceGrid=PER, pieces=len(e['c']), spokes=pack(spokes), kinds=kinds, stride=len(rows[0]), floating=len(rows), places=pack(rows), breakTo=[*B], breakAcross=[*U], span=SPAN, round=FAR, dust=dict(box=[DX0, DX1, DY0, DY1], most=most, core=core), stream=dict(bend=BEND, across=[*ACROSS], over=[*OVER], orbits=ORBITS))
        open(out + '/moon.json', 'w').write(json.dumps(info, separators=(',', ':'), default=float)); print('moon.json', f'{os.path.getsize(out + "/moon.json") / 1e6:.2f} MB; all together {sum(os.path.getsize(out + "/" + x) for x in os.listdir(out)) / 1e6:.1f} MB')
