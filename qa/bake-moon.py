"""The destroyed moon of Shieldworld, worked out beforehand; engine/shattered_moon.js draws it.

Our own moon, its near side towards us: real relief and the colours of assets/moon_color_4k.jpg outside, layers and a dying
core inside; every plate wears the piece of the map it broke out of. Two maps make the body: the old surface, seen from the
middle (r(direction)), and the broken face, seen straight on (height(u, v) along B). What lies below both is rock.
Meshes, normal pictures and horizons (for shadows from any side) are simple sums then.
Lengths in radii of the moon. +Z is towards the viewer, +X right, +Y up.

  python qa/bake-moon.py heights ldem_16_uint.tif   once: the relief of the real moon, from NASA's CGI Moon Kit (public domain)
  python qa/bake-moon.py body 2048                  the old surface and the broken face                       half a minute
  python qa/bake-moon.py chunks 256                 plates and boulders                                       half a minute
  python qa/bake-moon.py dust 100 256               the dust, lit from six sides                              five minutes
  python qa/bake-moon.py scene 2048 256 160 early   a drawing without the engine, to judge the shapes by      a minute
  python qa/bake-moon.py sheets 256 1728            corners, charts and pictures of the pieces                three minutes
  python qa/bake-moon.py paths 2048 256             an orbit for every piece, so that none ever touches another   three minutes
  python qa/bake-moon.py bake 2048                  pictures of the body                                      three to ten minutes
  python qa/bake-moon.py write assets/moon          the files the engine loads (write assets/moon pieces: only those of the pieces)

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
@jit
def normal(r, dx, dy, dz, e):
    a = frame(dx, dy, dz)
    def at(s, t):
        x, y, z = dx + a[0] * s + a[3] * t, dy + a[1] * s + a[4] * t, dz + a[2] * s + a[5] * t; l = math.sqrt(x * x + y * y + z * z); x, y, z = x / l, y / l, z / l
        k = tap(r, x, y, z); return x * k, y * k, z * k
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
        if side == 0: nx, ny, nz = normal(r, px / rho, py / rho, z / rho, 0.0016)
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
PLATES, BOULDERS = 14, 6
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
            mx, my, mz = normal(r, ox, oy, oz, 0.012); nx, ny, nz = R[0, 0] * mx + R[0, 1] * my + R[0, 2] * mz, R[1, 0] * mx + R[1, 1] * my + R[1, 2] * mz, R[2, 0] * mx + R[2, 1] * my + R[2, 2] * mz
            mu0, mu = max(nx * sun[0] + ny * sun[1] + nz * sun[2], 0.0), max(nz, 0.0)
            # the moon's own shadow lies on what floats behind it
            gx, gy, gz = p[0] + X * size, p[1] + Y * size, deep; along = gx * sun[0] + gy * sun[1] + gz * sun[2]; off = math.sqrt(max(gx * gx + gy * gy + gz * gz - along * along, 0.0)); free = 1.0 if along > 0 else smooth(0.90, 1.02, off)
            lit = (mu0 / max(mu0 + mu, 0.05) * 0.75 + mu0 * 0.25) * free; crust_ = tap(old, ox, oy, oz); t = fbm(ox * 4 + k, oy * 4, oz * 4, 4, 201)
            base = 0.115 + 0.05 * t; X_, Y_, Z_ = middle[0] + ox * l, middle[1] + oy * l, middle[2] + oz * l; l_ = math.sqrt(X_ * X_ + Y_ * Y_ + Z_ * Z_) + 1e-9; m = face_of(skin, X_ / l_, Y_ / l_, Z_ / l_); col = (base * 1.10 * (1 - crust_) + m[0] * crust_, base * 0.985 * (1 - crust_) + m[1] * crust_, base * 0.86 * (1 - crust_) + m[2] * crust_); cave = 1.0
            cool = 0.25 + 0.75 * max(0.30 * nx + 0.42 * ny + 0.86 * nz, 0.0)
            for q_ in range(3): out[j, i, q_] = col[q_] * (lit * look[q_] + look[3 + q_] * cool)
            depth[j, i] = deep

# ---------------------------------------------------------------- the pieces laid out flat: front, back, and the rim in four parts
# Every chart lies nearly true to length in one picture, so many pixels to a radius of the moon as the body beside it has (DENSE), whatever the
# size of a piece: large kinds get large charts. What is much smaller than others of its kind gets charts of its own (a copy). A place on a piece is
# (azimuth, way from the front pole along the surface); each pixel is found through the very triangle the engine draws, and worked out there from the
# real relief and the real map, a little beyond every edge as well: so front, rim and back meet without a line, in small mip levels too.
AROUND, ROWS, RINGS, OUT, PARTS = 80, 5, (80, 40, 20, 10), (1.0, 0.74, 0.47, 0.22), 4; EACH = AROUND // PARTS; DISC = sum(RINGS) + 1; STRIP = ROWS * (EACH + 1); CORNERS = 2 * DISC + PARTS * STRIP          # corners round a piece, rows of the rim, rings of front and back and how far out they lie
DENSE, BORDER, RASTER, AZ, FINE = 445.0, 8, 4, 384, 512; TAU = 2 * math.pi          # pixels to a radius; border of a chart; raster of the packing (pixels); how finely a shape is followed, round it and along it
@jit
def plain(dx, dy, dz, planes, c, thick):
    """a piece without relief: how far it reaches in this direction, and the side met there: -1 the old surface, -2 the inner shell, else the number of a plane"""
    t, side = 9.0, -9
    for q in range(planes.shape[0]):
        a = planes[q, 0] * dx + planes[q, 1] * dy + planes[q, 2] * dz
        if planes[q, 3] > 0 and a > 1e-4 and planes[q, 3] / a < t: t, side = planes[q, 3] / a, q
    if thick > 0:
        b = c[0] * dx + c[1] * dy + c[2] * dz; cc = c[0] ** 2 + c[1] ** 2 + c[2] ** 2; out = -b + math.sqrt(b * b + 1 - cc); down = -b / math.sqrt(cc)
        if out < t: t, side = out, -1
        if down > 1e-3 and thick * 0.5 / down < t: t, side = thick * 0.5 / down, -2
    return t, side
@jit
def facing(px, py, pz, planes, c, thick, soft):
    """the direction a place of the plain shape faces, rounded over its edges, and how much of it is old surface"""
    nx = ny = nz = whole = old = 0.0
    for q in range(planes.shape[0]):
        if planes[q, 3] <= 0: continue
        d = (planes[q, 3] - planes[q, 0] * px - planes[q, 1] * py - planes[q, 2] * pz) / soft
        if d < 3: w = math.exp(-d * d); nx += planes[q, 0] * w; ny += planes[q, 1] * w; nz += planes[q, 2] * w; whole += w
    if thick > 0:
        x, y, z = c[0] + px, c[1] + py, c[2] + pz; l = math.sqrt(x * x + y * y + z * z); d = (1 - l) / soft; cc = math.sqrt(c[0] ** 2 + c[1] ** 2 + c[2] ** 2)
        if d < 3: w = math.exp(-d * d); nx += x / l * w; ny += y / l * w; nz += z / l * w; whole += w; old = w
        d = (thick * 0.5 + (c[0] * px + c[1] * py + c[2] * pz) / cc) / soft
        if d < 3: w = math.exp(-d * d); nx -= c[0] / cc * w; ny -= c[1] / cc * w; nz -= c[2] / cc * w; whole += w
    l = math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-12; return nx / l, ny / l, nz / l, old / (whole + 1e-12)
@jit
def follow(planes, c, thick, n, e, f, flat):
    """down AZ meridians from the front pole to the back pole: the angle after every part of the way, and the ways to the front edge, to the back edge and in all. (A round piece has no edges: they are drawn at 52 degrees from its poles)"""
    many = 4000; angle, edge, met = np.empty((AZ, FINE + 1)), np.empty((AZ, 3)), np.empty(AZ, np.int64); way_, top = np.empty(many + 1), np.empty(many + 1)
    for a in range(AZ):
        w = TAU * a / AZ; cw, sw = math.cos(w), math.sin(w); ex, ey, ez = e[0] * cw + f[0] * sw, e[1] * cw + f[1] * sw, e[2] * cw + f[2] * sw; lx = ly = lz = total = 0.0; first = last = -1.0; met[a] = -9; j = 0
        for i in range(many + 1):
            g = math.pi * i / many
            if 0 < i < many: g = math.atan2(math.sin(g), math.cos(g) * flat)          # (seen from its middle a flat piece is nearly all rim: finer steps there)
            ct, st = math.cos(g), math.sin(g); dx, dy, dz = n[0] * ct + ex * st, n[1] * ct + ey * st, n[2] * ct + ez * st; t, side = plain(dx, dy, dz, planes, c, thick); x, y, z = dx * t, dy * t, dz * t
            if i: total += math.sqrt((x - lx) ** 2 + (y - ly) ** 2 + (z - lz) ** 2)
            top[i], way_[i], lx, ly, lz = g, total, x, y, z
            if thick > 0:
                if side == -1: first = total
                elif side == -2 and last < 0: last = total
            else:
                if g <= math.radians(52): first = total
                if g <= math.radians(128): last = total
            if side >= 0 and (thick > 0 or g <= math.pi / 2): met[a] = side
        edge[a, 0], edge[a, 1], edge[a, 2] = first, max(last if last >= 0 else total, first), total
        for k in range(FINE + 1):
            want = total * k / FINE
            while j < many - 1 and way_[j + 1] < want: j += 1
            angle[a, k] = top[j] + (top[j + 1] - top[j]) * min(max((want - way_[j]) / max(way_[j + 1] - way_[j], 1e-12), 0.0), 1.0)
    return angle, edge, met
@fast
def ring(v, w): x = w / TAU % 1.0 * v.shape[0]; i = int(x) % v.shape[0]; g = x - int(x); return v[i] * (1 - g) + v[(i + 1) % v.shape[0]] * g
@jit
def at_way(angle, edge, w, s, n, e, f, planes, c, thick):
    """the place of the plain shape in azimuth w, s along the way"""
    x = w / TAU % 1.0 * AZ; a = int(x) % AZ; g = x - int(x); t = 0.0
    for k in range(2): m = (a + k) % AZ; q = min(max(s / edge[m, 2], 0.0), 1.0) * FINE; i = min(int(q), FINE - 1); t += (angle[m, i] + (angle[m, i + 1] - angle[m, i]) * (q - i)) * (g if k else 1 - g)
    cw, sw, ct, st = math.cos(w), math.sin(w), math.cos(t), math.sin(t); dx, dy, dz = n[0] * ct + (e[0] * cw + f[0] * sw) * st, n[1] * ct + (e[1] * cw + f[1] * sw) * st, n[2] * ct + (e[2] * cw + f[2] * sw) * st; r = plain(dx, dy, dz, planes, c, thick)[0]; return dx * r, dy * r, dz * r
@jit
def lumps(x, y, z, k): o = 13.7 * k; return 0.050 * blocks(x / 0.13 + o, y / 0.13, z / 0.13, 31, 12.0) + 0.024 * fbm(x * 9 + o, y * 9, z * 9, 2, 61)          # (what the corners themselves follow)
@jit
def cracks(x, y, z, k):
    """Cracks in the old surface of piece k, 0 to 1, of the same kind as those of the body (crust): they wander down to a few pixels, swell and peter out, their rims crumble, and finer ones branch off."""
    o = 3.1 * k; e = 0.15; ax, ay, az = x + e * fbm(x * 3.7 + o, y * 3.7, z * 3.7, 7, 71), y + e * fbm(x * 3.7 + o, y * 3.7, z * 3.7, 7, 76), z + e * fbm(x * 3.7 + o, y * 3.7, z * 3.7, 7, 171)
    crumbs = max(1 + 1.0 * noise(x * 31 + o, y * 31, z * 31, 181) + 0.7 * noise(x * 83 + o, y * 83, z * 83, 182), 0.25); much = smooth(-0.62, 0.42, noise(x * 2.9 + 4 + o, y * 2.9, z * 2.9, 176))
    f1, f2, own = cells(ax / 0.34, ay / 0.34, az / 0.34, 91 + k); wide_ = much * (1 - smooth(0.0, (0.010 + 0.055 * much) * crumbs, f2 - f1))
    g1, g2, small = cells(ax / 0.125, ay / 0.125, az / 0.125, 291 + k); thin = smooth(0.18, 0.70, noise(x * 4.3 + 9 + o, y * 4.3, z * 4.3, 186)); return max(wide_, 0.45 * thin * (1 - smooth(0.0, 0.040 * crumbs, g2 - g1)))
@jit
def strata(x, y, z):
    """The layers it was built of: which one, counted from its middle. Their edges wander, down to the finest grain (bent by broad waves only they ran over a boulder like a weld)."""
    return math.sqrt(x * x + y * y + z * z) * 11 + 1.1 * noise(x * 2.4, y * 2.4, z * 2.4, 51) + 0.3 * noise(x * 9, y * 9, z * 9, 52) + 0.75 * fbm(x * 12, y * 12, z * 12, 6, 63)
@jit
def rock(x, y, z):
    """height of broken rock: as broken(), the face of the body, but for its largest blocks. So both have the same grain. A layer ends in a steep step here and in a slope there"""
    a = strata(x, y, z); q = a - math.floor(a); hard = hsh(int(math.floor(a)), 5, 7, 111); wx, wy, wz = x + 0.06 * fbm(x * 3.1, y * 3.1, z * 3.1, 3, 11), y + 0.06 * fbm(x * 3.1, y * 3.1, z * 3.1, 3, 14), z + 0.06 * fbm(x * 3.1, y * 3.1, z * 3.1, 3, 17); steep = smooth(-0.35, 0.45, noise(x * 7, y * 7, z * 7, 64))
    return 0.105 * blocks(wx / 0.125, wy / 0.125, wz / 0.125, 31, 13.0) + 0.045 * blocks(wx / 0.052, wy / 0.052, wz / 0.052, 41, 11.0) + (0.010 + 0.025 * steep) * (hard - 0.3) * (smooth(0.0, 0.42 - 0.30 * steep, q) - smooth(0.62, 0.98, q)) + 0.012 * (1 - abs(noise(wx * 9, wy * 9, wz * 9, 53)) * 2) + 0.022 * fbm(x * 17, y * 17, z * 17, 4, 61)
@jit
def look_at(p, n, old, k, size, c, turned, e, km, skin, out):
    """normal and colour of a place of the plain shape. Lengths as they are on the moon, whatever the size of the piece. e: half a pixel"""
    nx, ny, nz = n; ax, ay, az = (ny, -nx, 0.0) if abs(nz) < 0.9 else (0.0, nz, -ny); l = math.sqrt(ax * ax + ay * ay + az * az); ax, ay, az = ax / l, ay / l, az / l; bx, by, bz = ny * az - nz * ay, nz * ax - nx * az, nx * ay - ny * ax; gx = gy = gz = r = g = b = 0.0; loose = c[0] == 0 and c[1] == 0 and c[2] == 0; X, Y, Z = c[0] + p[0] * size + (1.7 * k if loose else 0.0), c[1] + p[1] * size, c[2] + p[2] * size
    if old > 0.002:
        # the old surface: the very place it broke out of, relief and colour (a copy shows another place)
        def spot_(s, t): x, y, z = X + (ax * s + bx * t) * e, Y + (ay * s + by * t) * e, Z + (az * s + bz * t) * e; l = math.sqrt(x * x + y * y + z * z); x, y, z = x / l, y / l, z / l; return turned[0, 0] * x + turned[0, 1] * y + turned[0, 2] * z, turned[1, 0] * x + turned[1, 1] * y + turned[1, 2] * z, turned[2, 0] * x + turned[2, 1] * y + turned[2, 2] * z
        def high(q): return relief(km, *q) / 1737.4 * 3.0 - 0.012 * cracks(*q, k)
        q = spot_(0.0, 0.0); h = high(q); s, t = (high(spot_(2.0, 0.0)) - h) / (2 * e) * old, (high(spot_(0.0, 2.0)) - h) / (2 * e) * old; gx, gy, gz = ax * s + bx * t, ay * s + by * t, az * s + bz * t; worn = (0.97 + 0.10 * fbm(q[0] * 6, q[1] * 6, q[2] * 6, 5, 101)) * (1 - 0.62 * cracks(*q, k)) * old * 0.25
        for i in range(4): m0, m1, m2 = face_of(skin, *spot_(-0.5 + (i & 1), -0.5 + (i >> 1))); r += m0 * worn; g += m1 * worn; b += m2 * worn
    if old < 0.998:
        # broken rock: where the relief cuts into the layers their outlines show, dust lies where it is level, hollows are darker
        h = rock(X, Y, Z); s, t = (rock(X + ax * 2 * e, Y + ay * 2 * e, Z + az * 2 * e) - h) / (2 * e) * 0.62, (rock(X + bx * 2 * e, Y + by * 2 * e, Z + bz * 2 * e) - h) / (2 * e) * 0.62; w = 1 - old; gx += w * (ax * s + bx * t); gy += w * (ay * s + by * t); gz += w * (az * s + bz * t); level = 1 / (1 + s * s + t * t); X, Y, Z = X + nx * 0.62 * h, Y + ny * 0.62 * h, Z + nz * 0.62 * h
        band = hsh(int(math.floor(strata(X, Y, Z))), 5, 7, 111); warm = 0.5 + 0.5 * noise(X * 3.3 + 7, Y * 3.3, Z * 3.3, 121); base = (0.050 + 0.10 * band + 0.035 * fbm(X * 6, Y * 6, Z * 6, 5, 101) + 0.060 * level) * (1 + min(max(h * 3.0, -0.35), 0.20)) * w; r += base * (1.10 + 0.16 * warm); g += base * (0.98 + 0.02 * warm); b += base * (0.92 - 0.12 * warm)
    x, y, z = nx - gx, ny - gy, nz - gz; l = math.sqrt(x * x + y * y + z * z); out[0], out[1], out[2], out[3], out[4], out[5] = x / l, y / l, z / l, r, g, b
class Piece:
    """one kind: parent gives its shape; size: the largest it is used at; turned: a copy wears another place of the moon"""
    def __init__(self, parent, size, planes, c, thick, long_, short, turned):
        self.parent, self.size, self.turned = parent, size, turned; self.planes, self.c, self.thick = np.ascontiguousarray(planes[parent], float), np.ascontiguousarray(c[parent], float), float(thick[parent]); self.plate = self.thick > 0; n = self.c / np.linalg.norm(self.c) if self.plate else short; e = long_ - n * (long_ @ n); e /= np.linalg.norm(e); self.n, self.e, self.f = n, e, np.cross(n, e)
        self.angle, self.edge, met = follow(self.planes, self.c, self.thick, self.n, self.e, self.f, 0.3 if self.plate else 1.0); w = np.arange(AZ) * TAU / AZ; self.w = np.arange(AZ + 1) * TAU / AZ
        # columns at equal lengths along the rim, the nearest moved into every corner of a plate's outline; self.round: the length of the rim up to every azimuth
        rows = [self.edge[:, 0], self.edge[:, 1]] + ([] if self.plate else [self.edge[:, :2].mean(1)]); steps = [np.linalg.norm(np.roll(q, -1, 0) - q, axis=1) for q in (np.array([self.at(a, s) for a, s in zip(w, r)]) for r in rows)]; self.round = np.concatenate([[0], np.cumsum(np.mean(steps, 0))]); self.columns = np.interp(np.arange(AROUND) / AROUND * self.round[-1], self.round, self.w)
        for a in np.nonzero(met != np.roll(met, -1))[0] if self.plate else []: q = (a + 0.5) * TAU / AZ; j = int(np.argmin(np.abs((self.columns - q + math.pi) % TAU - math.pi))); self.columns[j] = q if j else self.columns[j]
        self.columns = np.sort(self.columns)
    def at(self, w, s): return at_way(self.angle, self.edge, w, s, self.n, self.e, self.f, self.planes, self.c, self.thick)
    def far(self, w, k): return np.interp(np.asarray(w) % TAU, self.w, np.append(self.edge[:, k], self.edge[0, k]))
    def lengths(self, part): a, b = np.interp(self.columns[[part * EACH, (part + 1) * EACH % AROUND]], self.w, self.round); return a, b + (self.round[-1] if part == PARTS - 1 else 0)
    def corners(self):
        """all corners as (azimuth, way), and where they lie in their charts: round a pole as x and y, on the rim as length round it and way"""
        out, chart = [], []
        for back in (0, 1):
            for m, q in zip(RINGS, OUT): w = self.columns[np.arange(m) * AROUND // m]; r = (self.far(w, 2) - self.far(w, 1) if back else self.far(w, 0)) * q; out += zip(w, self.far(w, 2) - r if back else r); chart += zip(r * np.cos(w), r * np.sin(w))
            out.append((0.0, float(self.far(0.0, 2)) if back else 0.0)); chart.append((0.0, 0.0))
        for p in range(PARTS): w = self.columns[(p * EACH + np.arange(EACH + 1)) % AROUND]; u = np.interp(w, self.w, self.round); u[-1] = self.lengths(p)[1]; a, b = self.far(w, 0), self.far(w, 1); s = [a + (b - a) * j / (ROWS - 1) for j in range(ROWS)]; out += [q for r in s for q in zip(w, r)]; chart += [q for r in s for q in zip(u, r)]
        return np.array(out), np.array(chart)
    def solid(self, at):
        """those corners in space, with their lumps"""
        out = np.empty((len(at), 3))
        for i, (w, s) in enumerate(at): p = self.at(w, s); *n, old = facing(*p, self.planes, self.c, self.thick, 0.02); h = lumps(*p, self.parent) * (1 - old) * (0.9 if not self.plate else 0.35 if np.dot(n, self.n) < -0.7 else 0.8); out[i] = np.array(p) + np.array(n) * h
        return out
def triangles(coarse=False):
    """the net that all kinds share, against the clock seen from outside; coarse: the one for rubble"""
    t = []; first = np.cumsum([0, *RINGS])
    for back in (0, 1):
        o = back * DISC; rings = [[o + first[r] + i * 5 for i in range(m // 5)] for r, m in enumerate(RINGS[:2])] if coarse else [[o + first[r] + i for i in range(m)] for r, m in enumerate(RINGS)]; put = lambda a, b, c: t.append((a, c, b) if back else (a, b, c))
        for a, b in zip(rings, rings[1:]):
            for i in range(len(b)): p, q, r, x, y = a[2 * i], a[2 * i + 1], a[(2 * i + 2) % len(a)], b[i], b[(i + 1) % len(b)]; put(p, q, x); put(q, y, x); put(q, r, y)
        for a, b in zip(rings[-1], rings[-1][1:] + rings[-1][:1]): put(a, b, o + DISC - 1)
    for p in range(PARTS):
        o = 2 * DISC + p * STRIP; g = 5 if coarse else 1; rows = [0, ROWS - 1] if coarse else list(range(ROWS))
        for j, l in zip(rows, rows[1:]):
            for i in range(0, EACH, g): a, b, c, d = (o + r * (EACH + 1) + i + s for r in (j, l) for s in (0, g)); t += [(a, c, b), (b, c, d)]
    return np.array(t, np.int64)
PART = [slice(p * DISC, (p + 1) * DISC) for p in (0, 1)] + [slice(2 * DISC + p * STRIP, 2 * DISC + (p + 1) * STRIP) for p in range(PARTS)]          # (the corners of each chart)
def lay_flat(P, tri, uv, rounds):
    """lays triangles flat as rigidly as can be: each is only turned, and they agree about their corners"""
    from scipy.sparse import coo_matrix
    from scipy.sparse.linalg import splu
    a, b, c = (P[tri[:, k]] for k in range(3)); l = np.maximum(np.linalg.norm(b - a, axis=1), 1e-12); u = (b - a) / l[:, None]; x = ((c - a) * u).sum(1); own = np.zeros((len(tri), 3, 2)); own[:, 1, 0], own[:, 2, 0], own[:, 2, 1] = l, x, np.linalg.norm(c - a - x[:, None] * u, axis=1); n = len(P); I, J, V, cot = [], [], [], np.zeros((len(tri), 3)); side = [((k + 1) % 3, (k + 2) % 3) for k in range(3)]
    for k, (i, j) in enumerate(side): p, q = own[:, i] - own[:, k], own[:, j] - own[:, k]; w = cot[:, k] = np.clip((p * q).sum(1) / np.maximum(np.abs(p[:, 0] * q[:, 1] - p[:, 1] * q[:, 0]), 1e-12), 0.02, 20); i, j = tri[:, i], tri[:, j]; I += [i, j, i, j]; J += [j, i, i, j]; V += [-w, -w, w, w]
    M = coo_matrix((np.concatenate(V), (np.concatenate(I), np.concatenate(J))), (n, n)).tocsc(); solve = splu((M + coo_matrix(([M.diagonal().mean()], ([0], [0])), (n, n))).tocsc())
    for _ in range(rounds):
        S = sum(cot[:, k, None, None] * (uv[tri[:, i]] - uv[tri[:, j]])[:, :, None] * (own[:, i] - own[:, j])[:, None, :] for k, (i, j) in enumerate(side)); w = np.arctan2(S[:, 1, 0] - S[:, 0, 1], S[:, 0, 0] + S[:, 1, 1]); R = np.stack([np.stack([np.cos(w), -np.sin(w)], -1), np.stack([np.sin(w), np.cos(w)], -1)], 1); right = np.zeros((n, 2))
        for k, (i, j) in enumerate(side): d = cot[:, k, None] * np.einsum('tab,tb->ta', R, own[:, i] - own[:, j]); np.add.at(right, tri[:, i], d); np.add.at(right, tri[:, j], -d)
        uv = solve.solve(right)
    return uv
def evenness(P, tri, uv):
    """of every triangle: its surface, pixels to a length, how much longer a pixel is one way than the other"""
    a, b, c = (P[tri[:, k]] for k in range(3)); l = np.maximum(np.linalg.norm(b - a, axis=1), 1e-12); u = (b - a) / l[:, None]; x = ((c - a) * u).sum(1); y = np.maximum(np.linalg.norm(c - a - x[:, None] * u, axis=1), 1e-12); j1 = (uv[tri[:, 1]] - uv[tri[:, 0]]) / l[:, None]; j2 = (uv[tri[:, 2]] - uv[tri[:, 0]] - j1 * x[:, None]) / y[:, None]
    A, B_, C = (j1 ** 2).sum(1), (j1 * j2).sum(1), (j2 ** 2).sum(1); r = np.sqrt((A - C) ** 2 / 4 + B_ * B_); big, small = np.sqrt((A + C) / 2 + r), np.sqrt(np.maximum((A + C) / 2 - r, 1e-18)); return l * y / 2, np.sqrt(big * small), big / small
def unfold(k):
    """the charts of one kind, in pixels. A plate is flat already: round its poles by azimuth and way, its rim by length and way. A boulder is unfolded, first a fine net over it, then the triangles that are drawn"""
    from scipy.interpolate import LinearNDInterpolator
    at, chart = k.corners(); P = k.solid(at); uv = chart.copy(); tri = triangles(); grid = np.linspace(-1, 1, 61); more = (BORDER + 4) / (DENSE * k.size)
    if k.plate:
        for p in range(PARTS): q = PART[2 + p]; uv[q, 1] -= k.far(at[q, 0], 0)
        return at, chart, P, uv * DENSE * k.size
    for part, own in enumerate(PART):
        if part < 2: X, Y = np.meshgrid(grid, grid); X, Y = X * np.sqrt(1 - Y * Y / 2), Y * np.sqrt(1 - X * X / 2); w = np.arctan2(Y, X).ravel(); r = np.hypot(X, Y).ravel() * ((k.far(w, 2) - k.far(w, 1) if part else k.far(w, 0)) + more); net_ = np.stack([r * np.cos(w), r * np.sin(w)], -1); s = k.far(w, 2) - r if part else r; start = net_
        else: a, b = k.lengths(part - 2); u, v = (q.ravel() for q in np.meshgrid(np.linspace(a - more, b + more, 61), grid * 0.5 + 0.5)); w = np.interp(u % k.round[-1], k.round, k.w); lo, hi = k.far(w, 0) - more, k.far(w, 1) + more; s = lo * (1 - v) + hi * v; net_ = np.stack([u, s], -1); start = np.stack([u, s - lo], -1)
        i, j = np.meshgrid(np.arange(60), np.arange(60)); o = (j * 61 + i).ravel(); flat = lay_flat(k.solid(np.stack([w, s], -1)), np.concatenate([np.stack([o, o + 1, o + 61], -1), np.stack([o + 1, o + 62, o + 61], -1)]), start, 80); q = LinearNDInterpolator(net_, flat)(chart[own]); t = tri[(tri >= own.start).all(1) & (tri < own.stop).all(1)] - own.start
        a, b, c = (q[t[:, m]] for m in range(3)); uv[own] = lay_flat(P[own], t if np.median((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]) > 0 else t[:, [0, 2, 1]], q, 400)
    return at, chart, P, uv * DENSE * k.size
def edge_of(uv, part):
    if part < 2: return uv[:AROUND]
    g = uv.reshape(ROWS, EACH + 1, 2); return np.concatenate([g[0], g[1:-1, -1], g[-1][::-1], g[1:-1, 0][::-1]])
def stencil(poly, degrees):
    """a chart with its border on the raster of the packing, turned"""
    from scipy.ndimage import distance_transform_edt
    a = math.radians(degrees); R = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]]); p = poly @ R.T; lo = p.min(0) - BORDER - 1; w, h = np.ceil((p.max(0) - lo + BORDER + 1) / RASTER).astype(int); p = p - lo; step = RASTER / 2; X, Y = np.meshgrid((np.arange(w * 2) + 0.5) * step, (np.arange(h * 2) + 0.5) * step); m = np.zeros(X.shape, bool)
    for (x0, y0), (x1, y1) in zip(p, np.roll(p, -1, 0)):
        if y0 != y1: m ^= ((y0 <= Y) != (y1 <= Y)) & (X < (x1 - x0) * (Y - y0) / (y1 - y0) + x0)
    return (distance_transform_edt(~m) * step <= BORDER + 1.5).reshape(h, 2, w, 2).any((1, 3)), lo, R
def pack_charts(charts, width):
    """a place for every chart, the largest first, each as low as it goes, turned as fits best"""
    from scipy.signal import fftconvolve
    full = np.zeros((2048 // RASTER, width // RASTER), np.float32); placed = {}
    for i in sorted(range(len(charts)), key=lambda i: -charts[i][0][0].sum()):
        best = None
        for t, (m, _, _) in enumerate(charts[i]):
            y, x = np.nonzero(fftconvolve(full, m[::-1, ::-1].astype(np.float32), mode='valid') < 0.5)
            if len(y): j = np.argmin(y * 4 + x * 0.02); best = min(best or (9e9,), (y[j] + m.shape[0], x[j], t, y[j]))
        if best is None: raise SystemExit('the charts do not fit: a wider picture')
        _, x, t, y = best; m = charts[i][t][0]; full[y:y + m.shape[0], x:x + m.shape[1]] += m; placed[i] = (x, y, t, y + m.shape[0])
    return placed, -(-max(q[3] for q in placed.values()) * RASTER // 64) * 64
@jit
def beside(x, y, ax, ay, bx, by): dx, dy = bx - ax, by - ay; t = min(max(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy + 1e-12), 0.0), 1.0); return math.sqrt((x - ax - dx * t) ** 2 + (y - ay - dy * t) ** 2)
@jit
def locate(tri, uv, at, chart, near, which, place_):
    """for every pixel the chart it belongs to and its place there, through the triangle in which or beside which it lies"""
    H, w_ = near.shape; g = BORDER + 2
    for t in range(tri.shape[0]):
        a, b, c = tri[t]; ax, ay, bx, by, cx, cy = uv[a, 0], uv[a, 1], uv[b, 0], uv[b, 1], uv[c, 0], uv[c, 1]; area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
        if abs(area) < 0.02: continue
        for j in range(max(0, int(min(ay, by, cy)) - g), min(H - 1, int(max(ay, by, cy)) + g) + 1):
            for i in range(max(0, int(min(ax, bx, cx)) - g), min(w_ - 1, int(max(ax, bx, cx)) + g) + 1):
                x, y = i + 0.5, j + 0.5; u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area; v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area; w = 1 - u - v; d = 0.0 if min(u, v, w) >= 0 else min(beside(x, y, ax, ay, bx, by), beside(x, y, bx, by, cx, cy), beside(x, y, cx, cy, ax, ay))
                if d <= g and d < near[j, i]: near[j, i], which[j, i] = d, chart; place_[j, i, 0], place_[j, i, 1] = u * at[a, 0] + v * at[b, 0] + w * at[c, 0], u * at[a, 1] + v * at[b, 1] + w * at[c, 1]
@jit
def paint(img, which, place_, first, size, angle, edge, round_, n, e, f, planes, c, thick, k, turned, km, skin):
    out = np.empty(6)
    for j in range(which.shape[0]):
        for i in range(which.shape[1]):
            part = which[j, i] - first
            if part < 0 or part > 5: continue
            a, b = place_[j, i, 0], place_[j, i, 1]
            if part < 2:
                w, s = math.atan2(b, a), math.sqrt(a * a + b * b)
                if part == 1: s = ring(edge[:, 2], w) - s
            else: u = a % round_[-1]; m = min(max(np.searchsorted(round_, u) - 1, 0), AZ - 1); w, s = (m + (u - round_[m]) / max(round_[m + 1] - round_[m], 1e-12)) * TAU / AZ, b
            p = at_way(angle, edge, w, s, n, e, f, planes, c, thick); nx, ny, nz, old = facing(p[0], p[1], p[2], planes, c, thick, 0.007 / size); look_at(p, (nx, ny, nz), old, k, size, c, turned, 0.5 / DENSE, km, skin, out)
            for q in range(6): img[j, i, q] = out[q]
def kinds_of(floating, plates):
    """which kind every piece is of, and all kinds as (whose shape, largest size). A large piece much smaller than others of its shape is a kind of its own"""
    shape, size = np.array([a[0] for a in floating]), np.array([a[2] for a in floating]); large = (np.arange(len(floating)) < plates) | (size > 0.24); most = [size[shape == k].max() for k in range(shape.max() + 1)]; kinds = [(k, float(s)) for k, s in enumerate(most)]; kind = shape.copy()
    for i in np.nonzero(large)[0]:
        if size[i] < 0.8 * most[shape[i]]: kind[i] = len(kinds); kinds.append((int(shape[i]), float(size[i])))
    return kind, kinds
def bodies_of(r):
    """of every shape: its middle of mass, its long and its short axis, how much harder it is to turn over than to roll about the one and than to turn about the other (from its moments of inertia)"""
    n = r.shape[1]; D = np.array([[to_dir((i + 0.5) / n, (j + 0.5) / n) for i in range(n)] for j in range(n)]); g = (np.arange(n) + 0.5) / n * 2 - 1; w = (abs(g)[:, None] + abs(g) <= 1) * 1.0; X, Y = np.meshgrid(g, g); X, Y = np.where(w > 0, X, 1 - abs(Y)), np.where(w > 0, Y, 1 - abs(X)); w = (X * X + Y * Y + (1 - abs(X) - abs(Y)) ** 2) ** -1.5; w *= 4 * np.pi / w.sum(); out = []
    for k in range(len(r)): a = r[k].astype(float); v = (a ** 3 / 3 * w).sum(); m = (D * (a ** 4 / 4 * w)[..., None]).sum((0, 1)) / v; M = np.einsum('ija,ijb,ij->ab', D, D, a ** 5 / 5 * w) / v - np.outer(m, m); I, axes = np.linalg.eigh(np.trace(M) * np.eye(3) - M); out.append(dict(middle=m, long=axes[:, 0], short=axes[:, 2], slim=(I[1] + I[2]) / 2 / I[0] - 1, wide=(I[0] + I[1]) / 2 / I[2] - 1))
    return out

# ---------------------------------------------------------------- the paths: every loose piece is in an orbit of its own
# Seen from the wreck, which goes round the Earth itself, a loose piece moves as Hill's equations say. q along the old path (+ right, the
# side it comes from), u towards the Earth (ACROSS), v over the plane of the orbit (OVER), o how far the orbit has gone on (radians):
#   q = q0 - 1.5 u0 o - 2 A sin(o + a)     u = u0 + A cos(o + a)     v = v0 + V cos(o + b)
# So what is nearer to the Earth runs ahead (to the left), what is farther falls behind, and each swings once in an orbit. What drifts comes
# back at the beginning of its way when it has reached the end; its length is a whole number of laps in ORBITS orbits. So the whole wreck
# repeats itself exactly, and that nothing ever touches anything can be proved once and for all: closest() leaves no moment out.
# (What stays near the moon is held by it: it may stand off the plane or nearer to the Earth and still not drift.)
ORBITS = 12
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
                flat = math.sqrt(x * x + y * y) + 1e-9; round_ = on_round(math.atan2(flat, z), far); w = round_ / flat; up = max(tap(r, x / (l + 1e-9), y / (l + 1e-9), z / (l + 1e-9)), net(near_, x * w, y * w) if round_ < 1 else 0.0)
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
DX0, DX1, DY0, DY1, DZ0, DZ1 = -3.6, 5.6, -2.5, 1.9, -1.3, 1.5; DEPTHS = (0.9, 0.4, -0.1)          # the box; for these depths the picture knows how much of the dust lies nearer to us
@jit
def swirl(x, y, z, s):
    """as strong as noise(), but on tetrahedra: the cubes of the other showed through the dust like woven cloth"""
    f = (x + y + z) / 3; i, j, k = int(math.floor(x + f)), int(math.floor(y + f)), int(math.floor(z + f)); g = (i + j + k) / 6; x0, y0, z0 = x - i + g, y - j + g, z - k + g; t = 0.0
    if x0 >= y0: a, b = ((1, 0, 0), (1, 1, 0)) if y0 >= z0 else ((1, 0, 0), (1, 0, 1)) if x0 >= z0 else ((0, 0, 1), (1, 0, 1))
    else: a, b = ((0, 0, 1), (0, 1, 1)) if y0 < z0 else ((0, 1, 0), (0, 1, 1)) if x0 < z0 else ((0, 1, 0), (1, 1, 0))
    for c, (p, q, r) in enumerate(((0, 0, 0), a, b, (1, 1, 1))):
        X, Y, Z = x0 - p + c / 6, y0 - q + c / 6, z0 - r + c / 6; w = 0.6 - X * X - Y * Y - Z * Z
        if w > 0: h = hsh(i + p, j + q, k + r, s) * TAU; v = hsh(i + p, j + q, k + r, s + 77) * 2 - 1; l = math.sqrt(1 - v * v); t += w * w * w * w * (X * l * math.cos(h) + Y * l * math.sin(h) + Z * v)
    return t * 42.0
@jit
def haze(x, y, z, octaves, s):
    """fbm() out of it, with lumps of the same size"""
    a, t = 0.5, 0.0
    for o in range(octaves): x, y, z = 0.36 * x + 0.48 * y - 0.80 * z, -0.80 * x + 0.60 * y, 0.48 * x + 0.64 * y + 0.60 * z; t += a * swirl(x * 0.5, y * 0.5, z * 0.5, s + o); x, y, z, a = x * 2.03 + 1.7, y * 2.03 - 3.1, z * 2.03 + 0.6, a * 0.5
    return t
@jit
def dust(x, y, z, big, bend, across, over, b):
    """how much dust there is: a thin sheet of long lanes along the old path, a churned cloud before the break, veils where the large pieces are at home"""
    a = math.asin(max(-0.999, min(0.999, x / bend))); q = a * bend; cy, cz = -bend * (1 - math.cos(a)) + 0.05 * q, 0.22 * q if q > 0 else 0.10 * q
    dy, dz = y - cy, z - cz; u, v = dy * across[1] + dz * across[2], dy * over[1] + dz * over[2]; w = 0.20 + 0.19 * abs(q)
    wob = 0.10 * swirl(q * 0.9, u * 2, 3.0, 301); v2 = v + wob * w
    amount = smooth(0.5, 1.3, q) * math.exp(-max(q - 1.2, 0.0) / 1.9) * smooth(5.5, 3.8, q) + 0.45 * smooth(0.7, 1.4, -q) * math.exp(-max(-q - 1.2, 0.0) / 1.1) * smooth(3.5, 2.4, -q)
    sheet = amount * math.exp(-0.9 * (u / w) ** 2 - (v2 / (0.13 * w)) ** 2); d = 0.0
    if sheet > 0.004:
        t = u / w * 3.2 + 0.55 * swirl(q * 1.3, u * 3, v * 5, 303); lane = haze(q * 0.42, t * 2.3, v2 / w * 4, 6, 305); mix = haze(q * 4.3, u * 7 + 9, v * 11, 6, 315)
        d += sheet * max(0.0, 0.10 + 1.9 * lane + 1.0 * mix) * 1.15
    bx, by, bz = x - b[0] * 1.20, y - b[1] * 1.20 + 0.10, z - b[2] * 1.05; r2 = (bx * bx * 0.8 + by * by * 1.5 + bz * bz) / 0.34
    if r2 < 6:
        c = 0.34; wx, wy, wz = x + c * haze(x * 2.4, y * 2.4, z * 2.4, 3, 321), y + c * haze(x * 2.4, y * 2.4, z * 2.4, 3, 322), z + c * haze(x * 2.4, y * 2.4, z * 2.4, 3, 323); f = haze(wx * 1.9, wy * 1.9, wz * 1.9, 8, 325); ridge = 1 - abs(haze(wx * 4.2, wy * 4.2, wz * 4.2, 5, 331)) * 4.2
        # flung out of the break: long rays from its middle, stirred by the smaller eddies only (or they are lost among the billows)
        ex, ey, ez = x + 0.10 * swirl(x * 3, y * 3, z * 3, 361) - b[0] * 0.12, y + 0.10 * swirl(x * 3, y * 3, z * 3, 362) - b[1] * 0.12, z + 0.10 * swirl(x * 3, y * 3, z * 3, 363) - b[2] * 0.12; far = math.sqrt(ex * ex + ey * ey + ez * ez) + 1e-6; ex, ey, ez = ex / far, ey / far, ez / far
        ray = haze(ex * 8.0 + far * 0.35, ey * 8.0 - far * 0.30, ez * 8.0 + 4, 6, 351); fine = 1 - abs(swirl(ex * 21 + far * 0.6, ey * 21, ez * 21, 361)) * 2
        d += math.exp(-r2) * max(0.0, -0.17 + 0.80 * f + 1.75 * ray + 0.12 * ridge + 0.15 * fine) * 1.08 * (0.55 + 0.75 * math.exp(-far * 0.9))
    veil = 0.0
    for k in range(big.shape[0]):
        ex, ey, ez = x - big[k, 0], y - big[k, 1], z - big[k, 2]; e = (ex * ex + ey * ey + ez * ez) / (big[k, 3] ** 2)
        if e < 7: veil += math.exp(-e * 0.9) * big[k, 4]
    veil *= 0.25 + 0.75 * smooth(0.35, 1.15, math.sqrt((x - b[0] * 0.12) ** 2 + (y - b[1] * 0.12) ** 2 + (z - b[2] * 0.12) ** 2))          # (before the break the rays stand alone)
    if veil > 0.01:          # (folded, thin with dense folds, and drawn out along the path: noise of one size, cut off at nothing, stood in it like spots)
        c = 0.8; ax, ay, az = x + c * haze(x * 1.7, y * 1.7, z * 1.7, 4, 342), y + c * haze(x * 1.7, y * 1.7, z * 1.7, 4, 343), z + c * haze(x * 1.7, y * 1.7, z * 1.7, 4, 344)
        d += 1.05 * veil * max(0.0, 0.11 + haze(ax * 1.9, ay * 3.04, az * 3.04, 8, 341)) ** 1.7
    return d * smooth(DY1 - 0.05, DY1 - 0.40, y) * smooth(DY0 + 0.05, DY0 + 0.40, y)          # (or the cloud ends in a straight line where its picture does)
@wide
def dust_grid(n, big, bend, across, over, b, box):
    nx, ny, nz = n; g = np.empty((nz, ny, nx), np.float32)
    for k in nb.prange(nz):
        for j in range(ny):
            for i in range(nx): g[k, j, i] = dust(box[0] + (i + 0.5) / nx * (box[1] - box[0]), box[3] - (j + 0.5) / ny * (box[3] - box[2]), box[4] + (k + 0.5) / nz * (box[5] - box[4]), big, bend, across, over, b)
    return g
@wide
def along_view(g, light, box, sigma, depths):
    """what of it the viewer sees, once for every light, from front to back; and which share of it lies before each of the depths"""
    m, nz, ny, nx = light.shape; out = np.zeros((m, ny, nx), np.float32); through = np.ones((ny, nx), np.float32); before = np.zeros((len(depths) + 1, ny, nx), np.float32); dz = (box[5] - box[4]) / nz
    for j in nb.prange(ny):
        for i in range(nx):
            t = 1.0
            for k in range(nz - 1, -1, -1):
                z = box[4] + (k + 0.5) * dz; own = g[k, j, i] * sigma * dz; a = 1 - math.exp(-own)
                for q in range(m): out[q, j, i] += t * a * light[q, k, j, i]
                t *= 1 - a; before[len(depths), j, i] += own
                for q in range(len(depths)):
                    if z > depths[q]: before[q, j, i] += own
            through[j, i] = t
    return out, through, before

# ---------------------------------------------------------------- pictures for the engine
FAR = math.radians(118); SIDES = 8; GRID = 96; EDGE = 0.04             # the old surface's map reaches so far round; horizons; cells of the body's two grids; range of the cut
@jit
def polar(s, t, far):
    """A round map of the side turned to us. It always is, so up to 64 degrees from its middle every pixel covers as much of what we see (some 390 on a radius);
    farther out they stand as far apart on the surface as there."""
    l = math.sqrt(s * s + t * t); even = 1.117; rim = math.sin(even); q = min(l, 1.0) * (rim + math.cos(even) * (far - even)); a = math.asin(q) if q < rim else even + (q - rim) / math.cos(even)
    if l < 1e-9: return 0.0, 0.0, 1.0
    return math.sin(a) * s / l, math.sin(a) * t / l, math.cos(a)
@jit
def on_round(a, far):
    """how far from the middle of that map, 0 to 1, lies what is so far round"""
    even = 1.117; rim = math.sin(even); return (math.sin(a) if a < even else rim + (a - even) * math.cos(even)) / (rim + math.cos(even) * (far - even))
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
@jit
def longest(a, b, c, x, y, z):
    """how long the longer side of the patch is that these two edges span"""
    E, F, G = a * a + b * b + c * c, a * x + b * y + c * z, x * x + y * y + z * z; return math.sqrt((E + G) / 2 + math.sqrt((E - G) * (E - G) / 4 + F * F))
@jit
def shape_of(grid, span, far, normals, walls):
    """for every corner of the body's two nets: which way it faces, and how far the cells round it are drawn out over a cliff (0: not at all, 1: more than three times as long)"""
    n = grid.shape[1] - 1; normals[:] = 0; walls[:] = 0
    for side in range(2):
        for j in range(n):
            for i in range(n):
                s, t, e = (i + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1, 1.0 / n
                if side == 0:
                    if s * s + t * t > 1: continue
                    p, q, f, g = polar(s + e, t, far), polar(s - e, t, far), polar(s, t + e, far), polar(s, t - e, far); plain = longest(p[0] - q[0], p[1] - q[1], p[2] - q[2], f[0] - g[0], f[1] - g[1], f[2] - g[2])
                else: plain = 2 * span / n
                a, b, c, d = grid[side, j, i], grid[side, j, i + 1], grid[side, j + 1, i], grid[side, j + 1, i + 1]
                for half in range(2):
                    u, v = (b - a, d - b) if half == 0 else (d - c, c - a); w = smooth(1.7, 3.0, longest(u[0], u[1], u[2], v[0], v[1], v[2]) / plain); x, y, z = v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]
                    for J, I in ((j, i), (j, i + 1), (j + 1, i + 1)) if half == 0 else ((j, i), (j + 1, i + 1), (j + 1, i)): normals[side, J, I, 0] += x; normals[side, J, I, 1] += y; normals[side, J, I, 2] += z; walls[side, J, I] = max(walls[side, J, I], w)
    return plain
@jit
def drawn(side, s, t, grid, normals, walls, out):
    """what the engine's net makes of a place of the map: where it is drawn, which way it faces, how much of a cliff it is, and how long a step of 1 on the map is there"""
    n = grid.shape[1] - 1; x, y = min(max((s + 1) / 2 * n, 0.0), n - 1e-6), min(max((t + 1) / 2 * n, 0.0), n - 1e-6); i, j = int(x), int(y); x -= i; y -= j
    J, I, wa, wb, wd = (j, i + 1, 1 - x, x - y, y) if x >= y else (j + 1, i, 1 - y, y - x, x)
    for k in range(3): out[k] = wa * grid[side, j, i, k] + wb * grid[side, J, I, k] + wd * grid[side, j + 1, i + 1, k]; out[3 + k] = wa * normals[side, j, i, k] + wb * normals[side, J, I, k] + wd * normals[side, j + 1, i + 1, k]
    out[6] = wa * walls[side, j, i] + wb * walls[side, J, I] + wd * walls[side, j + 1, i + 1]; a, c, d = grid[side, j, i], grid[side, J, I], grid[side, j + 1, i + 1]; u, v = (c - a, d - c) if x >= y else (d - c, c - a); out[7] = longest(u[0], u[1], u[2], v[0], v[1], v[2]) * n / 2
@wide
def ease(maps, long):
    """A pixel that is drawn over a long piece of a cliff shows what lies round it, on the average, as far as it is long: a single place of it would stand there as a streak."""
    n, w, m = maps.shape; out = maps.copy()
    for j in nb.prange(n):
        s = np.empty(m)
        for i in range(w):
            R = min(0.5 * (long[j, i] - 1.5), 10.0)
            if R < 0.3: continue
            q = int(math.ceil(R * 1.5)); first = i // n * n; all_ = 0.0; s[:] = 0
            for y in range(max(0, j - q), min(n, j + q + 1)):
                for x in range(max(first, i - q), min(first + n, i + q + 1)):
                    d = ((x - i) * (x - i) + (y - j) * (y - j)) / (R * R)
                    if d > 2.25: continue
                    g = math.exp(-1.2 * d) * long[y, x]; all_ += g
                    for k in range(m): s[k] += g * maps[y, x, k]
            for k in range(m): out[j, i, k] = s[k] / all_
    return out
@wide
def cliffs(col, nor, grid, normals, walls, b, km, skin):
    """Where a single cell of the engine's net spans a cliff, its pixels are worked out where they are drawn: broken rock, in the same grain as everywhere (the level ground above ran down the cliff in streaks)."""
    n = col.shape[0]
    for j in nb.prange(n):
        here, rocky, none, same = np.empty(8), np.empty(6), np.zeros(3), np.eye(3)
        for i in range(2 * n):
            side = 0 if i < n else 1; drawn(side, ((i % n) + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1, grid, normals, walls, here); w = here[6]
            if w < 0.001: continue
            x, y, z, nx, ny, nz = here[0], here[1], here[2], here[3], here[4], here[5]; l = math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-12
            if (nx * x + ny * y + nz * z if side == 0 else nx * b[0] + ny * b[1] + nz * b[2]) < 0: l = -l
            look_at((x, y, z), (nx / l, ny / l, nz / l), 0.0, 0, 1.0, none, same, min(here[7] / n, 0.012), km, skin, rocky)
            for k in range(3): col[j, i, k] = col[j, i, k] * (1 - w) + rocky[3 + k] * w; rocky[k] = nor[j, i, k] * (1 - w) + rocky[k] * w
            l = math.sqrt(rocky[0] ** 2 + rocky[1] ** 2 + rocky[2] ** 2) + 1e-12
            for k in range(3): nor[j, i, k] = rocky[k] / l
@wide
def bake_body(n, r, h, km, bites, b, bu, bv, span, far, edge, skin, grid, normals, walls):
    """colour and where the cut is, normal and heat, horizons; and how long each pixel is drawn, against one on the smooth ball or the straight cut"""
    col, nor, sky, long = np.zeros((n, 2 * n, 4), np.float32), np.zeros((n, 2 * n, 4), np.float32), np.zeros((n, 2 * n, 8), np.float32), np.ones((n, 2 * n), np.float32)
    for j in nb.prange(n):
        here = np.empty(8)
        for i in range(2 * n):
            side = 0 if i < n else 1; s, t = ((i % n) + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1; e = 1.0 / n
            x, y, z = place(side, s, t, r, h, b, bu, bv, span, far); p = place(side, s + e, t, r, h, b, bu, bv, span, far); q = place(side, s - e, t, r, h, b, bu, bv, span, far); f = place(side, s, t + e, r, h, b, bu, bv, span, far); g = place(side, s, t - e, r, h, b, bu, bv, span, far)
            ax, ay, az, cx, cy, cz = p[0] - q[0], p[1] - q[1], p[2] - q[2], f[0] - g[0], f[1] - g[1], f[2] - g[2]; nx, ny, nz = ay * cz - az * cy, az * cx - ax * cz, ax * cy - ay * cx; l = math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-12; nx, ny, nz = nx / l, ny / l, nz / l
            p, q, f, g = polar(s + e, t, far), polar(s - e, t, far), polar(s, t + e, far), polar(s, t - e, far); plain = longest(p[0] - q[0], p[1] - q[1], p[2] - q[2], f[0] - g[0], f[1] - g[1], f[2] - g[2]) if side == 0 else 2 * span / n
            drawn(side, s, t, grid, normals, walls, here); long[j, i] = here[7] * 2 / n / max(plain, 1e-3) if side or s * s + t * t < 0.98 else 1.0
            rho = math.sqrt(x * x + y * y + z * z); ux, uy, uz = (x / rho, y / rho, z / rho) if side == 0 else (b[0], b[1], b[2])
            if nx * ux + ny * uy + nz * uz < 0: nx, ny, nz = -nx, -ny, -nz
            a = colour(x, y, z, rho, nx, ny, nz, side, km, bites, skin); u, v = x * bu[0] + y * bu[1] + z * bu[2], x * bv[0] + y * bv[1] + z * bv[2]
            free = tapped(h, u, v, span) - (x * b[0] + y * b[1] + z * b[2]) if side == 0 else tap(r, x / rho, y / rho, z / rho) - rho
            col[j, i, 0], col[j, i, 1], col[j, i, 2], col[j, i, 3] = a[0], a[1], a[2], min(max(0.5 + free / (2 * edge), 0.0), 1.0); nor[j, i, 0], nor[j, i, 1], nor[j, i, 2], nor[j, i, 3] = nx, ny, nz, a[3]
            fr = frame(ux, uy, uz) if side == 0 else (bu[0], bu[1], bu[2], uy * bu[2] - uz * bu[1], uz * bu[0] - ux * bu[2], ux * bu[1] - uy * bu[0])
            for k in range(8):
                w = k * math.pi / 4; cs, sn = math.cos(w), math.sin(w); sky[j, i, k] = rises(side, x, y, z, fr[0] * cs + fr[3] * sn, fr[1] * cs + fr[4] * sn, fr[2] * cs + fr[5] * sn, r, h, b, bu, bv, span)
    return col, nor, sky, long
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
    def map_of(wide_):
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = None; m = np.asarray(Image.open(MOON).convert('RGB').resize((wide_, wide_ // 2), Image.LANCZOS)).astype(np.float32) / 255; m = np.where(m <= 0.04045, m / 12.92, ((m + 0.055) / 1.055) ** 2.4)
        pole = np.clip((np.abs(np.linspace(90, -90, wide_ // 2)) - 42) / 30, 0, 1)[:, None, None]; m = m / (1 + 0.32 * pole * pole * (3 - 2 * pole)); grey = np.maximum(m.mean(axis=2, keepdims=True), 1e-4)
        want = 0.31 * (grey / 0.36) ** 1.30; want = np.where(want > 0.32, 0.32 + 0.15 * (1 - np.exp(-(want - 0.32) / 0.15)), want); return (m / grey * want).astype(np.float32)
    skin = map_of(2048)
    if what == 'body':
        n = int(sys.argv[2]); r = radii(n, km, BITES); h = heights(n, SPAN, vec(B), vec(U), vec(V), BITES); np.savez(f'{W}/body_{n}.npz', r=r, h=h); print(f'body {n}: {time.time() - t:.1f} s, surface {r.min():.3f} to {r.max():.3f}, break {h.min():.3f} to {h.max():.3f}')
    if what == 'chunks':
        n = int(sys.argv[2]); c, planes, thick, inner = pieces(); r, old = chunk_maps(n, c, planes, thick, km); np.savez(f'{W}/chunks_{n}.npz', r=r, old=old, c=c, inner=inner); print(f'{len(c)} pieces, {len(inner)} of them plates: {time.time() - t:.1f} s, reach', r.max(axis=(1, 2)).round(2))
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
    if what == 'sheets':                                                    # sheets <pieces> <width of the picture>
        from scipy.ndimage import distance_transform_edt
        e = dict(np.load(f'{W}/chunks_{int(sys.argv[2])}.npz')); wide_ = int(sys.argv[3]); c, planes, thick, inner = pieces(); of = bodies_of(e['r']); floating = scatter(e['c'], e['inner'], e['r'].max(axis=(1, 2))); kind, sizes = kinds_of(floating, len(inner)); own = len(c)
        kinds = [Piece(k, s, planes, c, thick, of[k]['long'], of[k]['short'], np.eye(3) if i < own else turn(unit(*np.random.default_rng(40 + i - own).normal(size=3)), 1.0 + i - own)) for i, (k, s) in enumerate(sizes)]; laid = [unfold(k) for k in kinds]; tri = triangles(); print(f'{len(kinds)} kinds laid out: {time.time() - t:.0f} s', flush=True)
        charts = [[stencil(edge_of(uv[q], part), a) for a in (range(0, 180, 15) if part > 1 or k.size > 0.45 else (0, 45, 90, 135))] for k, (_, _, _, uv) in zip(kinds, laid) for part, q in enumerate(PART)]; placed, high = pack_charts(charts, wide_); uvs = np.zeros((len(kinds), CORNERS, 2)); near, which, place_ = np.full((high, wide_), 1e9, np.float32), np.full((high, wide_), -1, np.int32), np.zeros((high, wide_, 2)); print(f'packed into {wide_} x {high}: {time.time() - t:.0f} s', flush=True)
        for i, (_, chart, _, uv) in enumerate(laid):
            for part, q in enumerate(PART): x, y, turned, _ = placed[i * 6 + part]; _, lo, R = charts[i * 6 + part][turned]; uvs[i, q] = uv[q] @ R.T + np.array([x, y]) * RASTER - lo; locate(tri[(tri >= q.start).all(1) & (tri < q.stop).all(1)], uvs[i], chart, i * 6 + part, near, which, place_)
        fine = map_of(4096); img = np.zeros((high, wide_, 6), np.float32)
        for i, k in enumerate(kinds): paint(img, which, place_, i * 6, k.size, k.angle, k.edge, k.round, k.n, k.e, k.f, k.planes, k.c, k.thick, i if i >= own else k.parent, k.turned, km, fine)
        _, (iy, ix) = distance_transform_edt(which < 0, return_indices=True); img = img[iy, ix]; P = np.array([a[2] for a in laid]); area, dense, long_ = (np.concatenate(a) for a in zip(*[evenness(p * k.size, tri, uv) for k, p, uv in zip(kinds, P, uvs)]))
        np.savez(f'{W}/sheets.npz', img=img, corners=P, uvs=uvs, kind=kind, parent=[k.parent for k in kinds], size=[k.size for k in kinds], pole=[k.n for k in kinds], reach=[np.linalg.norm(p - of[k.parent]['middle'], axis=1).max() for k, p in zip(kinds, P)], **{a: np.array([of[k.parent][a] for k in kinds]) for a in ('middle', 'long', 'slim', 'wide')})
        print(f'drawn: {time.time() - t:.0f} s; within 25 % of {DENSE:.0f} pixels to a radius {100 * area[abs(dense / DENSE - 1) < 0.25].sum() / area.sum():.1f} % of the surface; longer than 1.6 to 1 {100 * area[long_ > 1.6].sum() / area.sum():.1f} %')
    if what == 'paths':                                                     # paths <body> <pieces>
        from scipy.ndimage import distance_transform_edt
        n, m = int(sys.argv[2]), int(sys.argv[3]); q = np.load(f'{W}/body_{n}.npz'); e = dict(np.load(f'{W}/chunks_{m}.npz')); s = dict(np.load(f'{W}/sheets.npz')); floating = [(k, *a[1:]) for k, a in zip(s['kind'], scatter(e['c'], e['inner'], e['r'].max(axis=(1, 2))))]; half, cells_ = 1.25, 200
        inside = filled(cells_, half, q['r'], q['h'], vec(B), vec(U), vec(V), SPAN, FAR, *nets(GRID, q['r'], q['h'], vec(B), vec(U), vec(V), SPAN, FAR)); d = (distance_transform_edt(~inside) - distance_transform_edt(inside)).astype(np.float32) * (2 * half / cells_); print(f'the space round the body: {time.time() - t:.0f} s')
        E, order = paths(floating, len(e['inner']), s['reach'], d, half); np.savez(f'{W}/paths.npz', E=E, order=order)
    if what == 'dust':
        per = int(sys.argv[2]); e = np.load(f'{W}/chunks_{int(sys.argv[3])}.npz'); far = e['r'].max(axis=(1, 2)); where = scatter(e['c'], e['inner'], far)
        box = np.array([DX0, DX1, DY0, DY1, DZ0, DZ1]); size = (round((DX1 - DX0) * per), round((DY1 - DY0) * per), round((DZ1 - DZ0) * per * 0.55))
        big = np.array([[*w[1], far[w[0]] * w[2] * 0.95 + 0.05, 0.55] for w in where if w[2] > 0.2 or w[0] < len(e['inner']) and w[2] == 1.0]); g = dust_grid(size, vec(big), BEND, vec(ACROSS), vec(OVER), vec(B), vec(box)); print('grid', g.shape, f'{time.time() - t:.0f} s', 'most', g.max(), 'mean', g.mean())
        sigma = 3.0; step = [(DX1 - DX0) / size[0], (DY1 - DY0) / size[1], (DZ1 - DZ0) / size[2]]; light = np.empty((6, *g.shape), np.float32)
        for a, (axis, flip) in enumerate([(2, True), (2, False), (1, False), (1, True), (0, True), (0, False)]):          # light from +x -x +y -y +z -z (y runs down in the picture)
            h = np.flip(g, axis) if flip else g; c = np.cumsum(h, axis=axis, dtype=np.float32) - h * 0.5; c = np.flip(c, axis) if flip else c; o = c * sigma * step[2 - axis]
            light[a] = 0.80 * np.exp(-o) + 0.20 * np.exp(-o * 0.22)          # (light goes round in thick dust and comes out again)
        core = np.empty((1, *g.shape), np.float32); z, y, x = np.meshgrid(*[np.linspace(a, b, c, dtype=np.float32) for a, b, c in ((DZ0, DZ1, size[2]), (DY1, DY0, size[1]), (DX0, DX1, size[0]))], indexing='ij'); at = B * 0.24; r2 = (x - at[0]) ** 2 + (y - at[1]) ** 2 + (z - at[2]) ** 2; core[0] = 0.05 / (0.05 + r2) * np.clip(((x - at[0]) * B[0] + (y - at[1]) * B[1] + (z - at[2]) * B[2]) / np.sqrt(r2 + 1e-4) * 1.6, 0, 1); del x, y, z, r2
        maps, through, before = along_view(g, np.concatenate([light, core]), vec(box), sigma, vec(DEPTHS))
        from scipy.ndimage import gaussian_filter
        before = np.array([gaussian_filter(a, 2.0) for a in before]) + 1e-5 * np.array([0.2, 0.5, 0.8, 1.0])[:, None, None]; np.savez(f'{W}/dust.npz', maps=maps, through=through, share=before[:3] / before[3])          # (where there is none: something in between)
        print(f'dust {time.time() - t:.0f} s', 'thickest', 1 - through.min())
    if what == 'bake':                                                      # bake <body>: the slow part, kept in baked.npz
        n = int(sys.argv[2]); q = dict(np.load(f'{W}/body_{n}.npz')); grid = np.array([[[place(side, i / GRID * 2 - 1, j / GRID * 2 - 1, q['r'], q['h'], vec(B), vec(U), vec(V), SPAN, FAR) for i in range(GRID + 1)] for j in range(GRID + 1)] for side in (0, 1)]); normals, walls = np.empty_like(grid), np.empty(grid.shape[:3]); shape_of(grid, SPAN, FAR, normals, walls)
        col, nor, sky, long = bake_body(1024, q['r'], q['h'], km, BITES, vec(B), vec(U), vec(V), SPAN, FAR, EDGE, skin, grid, normals, walls); print(f'the body: {time.time() - t:.0f} s', flush=True); cliffs(col, nor, grid, normals, walls, vec(B), km, skin); np.savez(f'{W}/baked.npz', col=col, nor=nor, sky=sky, long=long, n=n); print(f'baked in {time.time() - t:.0f} s; drawn more than twice as long: {(long > 2).mean():.1%} of the pixels')
    if what == 'write':                                                     # write <folder> [pieces]: pictures without a fourth channel (loaders spoil the colour where that is thin), and the numbers
        import json, base64
        from PIL import Image
        from scipy.ndimage import zoom
        out = sys.argv[2]; os.makedirs(out, exist_ok=True); k = np.load(f'{W}/baked.npz'); col, nor, sky = (k[a] for a in ('col', 'nor', 'sky')); q = np.load(f'{W}/body_{int(k["n"])}.npz'); r, h = q['r'], q['h']; e, s = (dict(np.load(f'{W}/{a}.npz')) for a in ('chunks_256', 'sheets')); only = sys.argv[3:]          # (dict: or every look would read the file again)
        sky = ease(sky, k['long'])
        srgb = lambda a: np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(np.maximum(a, 0), 1 / 2.4) - 0.055); two = lambda a: a.reshape(512, 2, 1024, 2, -1).mean(axis=(1, 3))
        def save(a, name, quality=93):
            if only and not any(name.startswith(a) for a in only): return
            im = Image.fromarray(np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8)); im.save(f'{out}/{name}', **(dict(quality=quality, subsampling=0, optimize=True) if name.endswith('jpg') else dict(optimize=True))); print(name, a.shape, f'{os.path.getsize(out + "/" + name) / 1e6:.2f} MB')
        save(srgb(col[..., :3] * 2), 'body_color.jpg', 91); save(nor[..., :3] * 0.5 + 0.5, 'body_normal.jpg', 91); save(srgb(s['img'][..., 3:] * 2), 'pieces_color.jpg', 90); save(s['img'][..., :3] * 0.5 + 0.5, 'pieces_normal.jpg', 85)
        half = two(sky) / math.pi + 0.5; marks = two(np.dstack([col[..., 3], np.sqrt(np.clip(nor[..., 3], 0, 1))]))
        save(np.vstack([half[..., 0:3], half[..., 3:6], np.dstack([half[..., 6:8], marks[..., :1]])]), 'body_horizons.png')          # eight horizons, and where the two maps cut each other
        d = np.load(f'{W}/dust.npz'); maps, through = d['maps'], d['through']; f = (512 / maps.shape[1], 1024 / maps.shape[2]); fit = lambda a: np.clip(zoom(a, f, order=1), 0, None); most = float(maps[:6].max()); core = float(maps[6].max()); lay = lambda a: np.sqrt(np.clip(fit(a) / most, 0, 1))
        heat = marks[..., 1]; save(np.vstack([np.dstack([lay(maps[0]), lay(maps[1]), lay(maps[2])]), np.dstack([lay(maps[3]), lay(maps[4]), lay(maps[5])]), np.dstack([np.sqrt(np.clip(1 - fit(through), 0, 1)), np.sqrt(np.clip(fit(maps[6]) / core, 0, 1)), heat]), np.dstack([fit(a) for a in d['share']])]), 'dust.png')          # light from +x -x +y, -y +z -z; cover, the core's light in the dust, and how hot the body itself is; the share of the dust before each of three depths
        # corners of the two maps' grids, and of every kind of piece (from its middle of mass, in 32767ths of 0.8 radii, and where they lie in the picture)
        N = GRID; grid = [[place(side, i / N * 2 - 1, j / N * 2 - 1, r, h, vec(B), vec(U), vec(V), SPAN, FAR) for j in range(N + 1) for i in range(N + 1)] for side in (0, 1)]
        high, wide_ = s['img'].shape[:2]; corners = np.dstack([(s['corners'] - s['middle'][:, None]) / 0.8, s['uvs'] / np.array([wide_, high])]); corners = np.round(corners * 32767)
        o = dict(np.load(f'{W}/paths.npz')); floating = scatter(e['c'], e['inner'], e['r'].max(axis=(1, 2))); plates = len(e['inner']); lid = cover([a[1] for a in floating], plates); rows = []          # (rank: 3 the plate over the rim, 2 a plate, 1 a boulder, 0 all others)
        for a, i in zip(o['E'], o['order']): k_, _, size, R = floating[i]; rows.append([s['kind'][i], size, 3 if i == lid else 2 if i < plates else 1 if size > 0.24 else 0, *a[:6], a[6] * math.cos(a[7]), a[6] * math.sin(a[7]), a[8] * math.cos(a[9]), a[8] * math.sin(a[9]), *quaternion(R)])
        kinds = [dict(pole=[*s['pole'][i]], long=[*s['long'][i]], slim=s['slim'][i], wide=s['wide'][i]) for i in range(len(s['pole']))]          # (what its front faces; its long axis; how much harder it is to turn over than to roll about that, and than to turn about the pole)
        pack = lambda a, kind='<f4': base64.b64encode(np.asarray(a, kind).tobytes()).decode()
        info = dict(grid=N, bodies=pack(grid), layout=dict(around=AROUND, rows=ROWS, rings=[*RINGS], parts=PARTS, unit=0.8, picture=[wide_, high]), corners=pack(corners, '<i2'), kinds=kinds, stride=len(rows[0]), floating=len(rows), places=pack(rows), breakTo=[*B], breakAcross=[*U], span=SPAN, round=FAR, dust=dict(box=[DX0, DX1, DY0, DY1], depths=[DZ1, *DEPTHS, -0.9], most=most, core=core), stream=dict(bend=BEND, across=[*ACROSS], over=[*OVER], orbits=ORBITS))
        open(out + '/moon.json', 'w').write(json.dumps(info, separators=(',', ':'), default=float)); print('moon.json', f'{os.path.getsize(out + "/moon.json") / 1e6:.2f} MB; all together {sum(os.path.getsize(out + "/" + x) for x in os.listdir(out)) / 1e6:.1f} MB')
