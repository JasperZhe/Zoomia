"""Build 3D textures for the ZOOMIA dryer from the real product photographs.

The dryer is modelled as two cylinders (barrel along X, handle along Y) with
proportions from the official SE 2 drawing (70 mm barrel diameter, 89 mm
barrel length) cross-checked against the photos at 2.814 px/mm. This script
produces the maps that carry the real product detail:

  handle-<colour>.png   360-degree unroll of the handle: front photo on the
                        front half, back photo on the rear half, with the
                        baked lighting removed and the seam faded

The outlet and intake faces are built as real geometry in stage.js (a bowl
with a centre boss, and a funnel with a slotted ring), because the
photographs of those faces carry perspective that a flat texture cannot.

The two photos are aligned on the filter-mesh band, which is a physical
feature of the product and therefore the most reliable landmark.
"""
import json
import os
import numpy as np
from PIL import Image, ImageFilter

import build_assets as B

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'tex')
os.makedirs(OUT, exist_ok=True)

PX_PER_MM = 2.814          # 197 px barrel diameter = 70 mm

# Per view: x range of the handle, the y where the handle meets the barrel
# (the lowest point of the shoulder curve) and the y of the handle's lower
# end. Each shot is seen from a different elevation, so the handle is mapped
# by its own two landmarks rather than by one global scale.
FRONT = dict(x0=280, x1=414, junction=222.0, bottom=736.0)
BACK = dict(x0=540, x1=672, junction=325.0, bottom=822.0)

# The model's handle runs from the barrel junction down to its lower end.
# V_TOP is the model v at which the photo's junction is placed: it is set from
# the user's photograph of the real product, where the slider's centre sits
# 20.7 mm below the junction (the marketing render is seen from above and
# foreshortens the handle, which would put the switch ~5 mm too high).
V_TOP = 174.3            # mm
HANDLE_SPAN = 189.5      # mm, model length of the visible handle

# the buttons sit a little off the handle's silhouette centre in the photo
# because the camera is not on the barrel axis; this rotates the unroll so
# the buttons end up facing the outlet
PHI0 = 15.1 * np.pi / 180.0

# face ellipses (centre x, centre y, semi-axis x, semi-axis y)
OUTLET = dict(cx=376.0, cy=101.5, a=98.0, b=98.5)
INTAKE = dict(cx=571.0, cy=198.5, a=87.0, b=91.5)

V_MIN, V_MAX = -12.0, 181.0     # mm relative to the mesh band's lower edge
TEX_W, TEX_H = 1024, 1536
FACE = 512
V_BAND_TOP = 50.0               # top of the sleeve, including its plain rim
V_BAND_BOTTOM = -12.0           # the sleeve ends and the plain handle begins
V_SLOT_TOP = 43.0               # first perforated row
V_SLOT_BOTTOM = -1.5            # last perforated row
CLEAN_V = (60.0, 150.0)         # plain body rows used to measure lighting

COLOURS = ['white', 'cream', 'lilac', 'blush', 'mist']
SRC_FILE = {
    'white': '白色.png', 'lilac': '淡紫.png', 'blush': '淡粉.png', 'mist': '淡蓝.png',
}


def bilinear(img, xs, ys):
    """Sample an RGBA array at float coordinates (clamped)."""
    h, w = img.shape[:2]
    xs = np.clip(xs, 0, w - 1.001)
    ys = np.clip(ys, 0, h - 1.001)
    x0 = np.floor(xs).astype(int)
    y0 = np.floor(ys).astype(int)
    fx = (xs - x0)[..., None]
    fy = (ys - y0)[..., None]
    a = img[y0, x0]
    b = img[y0, x0 + 1]
    c = img[y0 + 1, x0]
    d = img[y0 + 1, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def load(colour):
    """Full-size healed shot for a colourway (cream is derived from white)."""
    if colour == 'cream':
        base = load('white')
        src = Image.fromarray(base.clip(0, 255).astype(np.uint8), 'RGBA')
        return np.asarray(B.tint_cream(src)).astype(np.float32)
    path = os.path.join(B.SRC_COLOR, SRC_FILE[colour])
    im = B.heal_shoulder_patch(Image.open(path).convert('RGBA'))
    return np.asarray(im).astype(np.float32)


def row_profile(img, view):
    """Per-row left/right edge of the handle, so the unroll follows the real
    silhouette instead of assuming a perfect cylinder."""
    al = img[..., 3] > 128
    x0, x1 = view['x0'], view['x1']
    prof = {}
    for y in range(img.shape[0]):
        nz = np.where(al[y, x0:x1])[0]
        if nz.size >= 20:
            prof[y] = (x0 + int(nz.min()), x0 + int(nz.max()))
    return prof


def _smooth_wrap(a, k):
    """Circular moving average along the columns (no seam is ever visible)."""
    pad = k // 2
    tiled = np.concatenate([a[:, -pad:], a, a[:, :pad]], axis=1)
    ker = np.ones(k, np.float32) / k
    out = np.empty_like(a)
    for i in range(a.shape[0]):
        out[i] = np.convolve(tiled[i], ker, mode='valid')
    return out


def flatten_shading(tex, v_of_row):
    """Remove the lighting baked into the photographs.

    Each shot shades the cylinder from its centre out to its silhouette, and
    the two shots are lit very differently, so the back half of the unroll
    comes out far darker than the front. That is corrected in two steps:

    1. a per-column profile measured on the plain body takes out the
       difference around the circumference;
    2. what is left is a gentle drift with height, which is measured on a
       coarse grid - with the blocks that sit on the print rejected by a
       median - and divided out.

    What remains is surface detail only, so the 3D lighting does the shading.
    """
    rows = [j for j in range(tex.shape[0]) if v_of_row[j] >= V_BAND_TOP]
    if not rows:
        return tex
    seg = tex[rows, :, :3]
    H, W = seg.shape[:2]

    # 1) around the circumference
    lum = seg.mean(axis=2)
    clean = [i for i, j in enumerate(rows) if CLEAN_V[0] <= v_of_row[j] <= CLEAN_V[1]]
    prof = np.median(lum[clean], axis=0)
    prof = _smooth_wrap(prof[None, :], 15)[0]
    med = float(np.median(prof))
    seg *= np.clip(med / np.maximum(prof, 1.0), 0.55, 1.9)[None, :, None]

    # 2) the drift with height
    lum = seg.mean(axis=2)
    blk = 48
    nr, nc = H // blk, W // blk
    grid = np.median(lum[:nr * blk, :nc * blk].reshape(nr, blk, nc, blk), axis=(1, 3))
    pg = np.pad(grid, 1, mode='edge')
    grid = np.median(np.stack([pg[i:i + nr, j:j + nc]
                               for i in range(3) for j in range(3)], axis=0), axis=0)
    drift = np.asarray(Image.fromarray(grid.astype(np.float32))
                       .resize((W, H), Image.BICUBIC)).astype(np.float32)
    drift = _smooth_wrap(drift, 33)
    drift = np.asarray(Image.fromarray(drift.clip(0, 255).astype(np.uint8))
                       .filter(ImageFilter.GaussianBlur(24))).astype(np.float32)
    target = float(np.median(drift))
    seg *= np.clip(target / np.maximum(drift, 1.0), 0.8, 1.25)[..., None]

    tex[rows, :, :3] = seg
    return tex


def boost_ink(tex, v_of_row):
    """Strengthen printed detail so it survives texture minification.

    On screen the handle is only ~100 px wide, so the fine strokes of the
    wordmark and the button legends are averaged away by mipmapping. The
    deviation from the body tone is amplified slightly, which keeps the real
    shape but makes the print readable at that size.
    """
    rows = [j for j in range(tex.shape[0]) if 55.0 <= v_of_row[j] <= 175.0]
    if not rows:
        return tex
    body = np.median(tex[rows, :, :3].reshape(-1, 3), axis=0)
    seg = tex[rows, :, :3]
    dev = seg - body
    # only real ink is strengthened: the ramp starts well below the body tone
    # so the subtle shading of the surface is left exactly as photographed
    t = np.clip((-dev - 12.0) / 18.0, 0, 1)
    k = 1.0 + 0.5 * (t * t * (3 - 2 * t))
    tex[rows, :, :3] = body + dev * k
    return tex


def mesh_band(img, body):
    """Colours of the filter-mesh band.

    The sleeve is a touch greyer than the body, so its base follows the body
    tone (0.88 of it) and the holes keep the dark ink of the photograph.
    """
    patch = img[600:700, 320:376, :3]
    lum = patch.mean(axis=2)
    hole = patch[lum < lum.mean() - 25].mean(axis=0)
    # the sleeve takes the body tone exactly, so its edge reads as a clean
    # line of slots rather than a step in colour
    return np.asarray(body, np.float32), hole


def sharpen(tex, v_of_row):
    """Unsharp mask so the print and the button legends stay crisp."""
    rows = [j for j in range(tex.shape[0]) if 55.0 <= v_of_row[j] <= 175.0]
    if not rows:
        return tex
    seg = tex[rows, :, :3]
    blur = np.asarray(Image.fromarray(seg.clip(0, 255).astype(np.uint8))
                      .filter(ImageFilter.GaussianBlur(1.6))).astype(np.float32)
    tex[rows, :, :3] = np.clip(seg + (seg - blur) * 0.55, 0, 255)
    return tex


def paint_mesh(tex, v_of_row, band, hole, body):
    """Redraw the filter-mesh sleeve across the full circumference.

    The photographed mesh is far too compressed at the silhouette edges to
    unroll cleanly, so the sleeve is rebuilt the way the product is actually
    built: a thin shadow line where it meets the body, a plain rim, then the
    staggered grid of rounded slots, and the plain handle below it.
    """
    h, w = tex.shape[:2]
    rows = [j for j in range(h) if V_BAND_BOTTOM <= v_of_row[j] <= V_BAND_TOP]
    if not rows:
        return tex
    j0, j1 = rows[0], rows[-1]
    band_h = j1 - j0 + 1

    # rows are indexed from the top of the band downwards
    def row_of(v):
        return int(round((V_BAND_TOP - v) / (V_BAND_TOP - V_BAND_BOTTOM) * (band_h - 1)))

    r_rim = row_of(V_SLOT_TOP)          # first perforated row
    r_slot_end = row_of(V_SLOT_BOTTOM)  # last perforated row

    yy, xx = np.mgrid[0:band_h, 0:w].astype(np.float32)

    # the perforated area
    slot_h = r_slot_end - r_rim + 1
    cols = 36
    pitch_x = w / cols
    pitch_y = slot_h / 20.0
    sw, sh = pitch_x * 0.66, pitch_y * 0.50
    y_slot = yy - r_rim
    row = np.floor(y_slot / pitch_y)
    off = (row % 2) * (pitch_x / 2.0)
    cx = (np.floor((xx - off) / pitch_x) + 0.5) * pitch_x + off
    cy = (row + 0.5) * pitch_y
    dx = np.abs(xx - cx) / (sw / 2.0)
    dy = np.abs(y_slot - cy) / (sh / 2.0)
    d = np.sqrt(np.maximum(dx - 0.45, 0) ** 2 + dy ** 2)
    slot = np.clip((1.0 - d) / 0.10, 0, 1)
    in_slots = (yy >= r_rim) & (yy <= r_slot_end)
    slot = np.where(in_slots, slot, 0.0)[..., None]

    # the sleeve is the same tone as the body, so the only edge is the first
    # row of slots: no shadow line and no step in colour
    base = np.where((yy > r_slot_end)[..., None], body[None, None, :], band[None, None, :])
    paint = base * (1 - slot) + hole[None, None, :] * slot
    tex[j0:j1 + 1, :, :3] = paint
    return tex


def handle_texture(img):
    """Unroll the handle: front photo for the front half, back photo behind."""
    u = (np.arange(TEX_W) + 0.5) / TEX_W
    # u = 0.5 faces the outlet; the direction is set so the print reads
    # correctly once wrapped on the cylinder, and PHI0 turns the unroll so
    # the buttons face the outlet rather than the side
    phi = (0.5 - u) * 2 * np.pi + PHI0
    v = V_MIN + (1.0 - (np.arange(TEX_H) + 0.5) / TEX_H) * (V_MAX - V_MIN)

    samples = []
    for view in (FRONT, BACK):
        prof = row_profile(img, view)
        # each shot's handle is mapped by its own junction and lower end
        k = HANDLE_SPAN / (view['bottom'] - view['junction'])
        ys = view['junction'] + (V_TOP - v) / k
        ys = np.clip(ys, view['junction'], view['bottom'])
        X = np.zeros((TEX_H, TEX_W), np.float32)
        Y = np.zeros((TEX_H, TEX_W), np.float32)
        for i, y in enumerate(ys):
            yi = int(round(y))
            l, r = prof.get(yi, (view['x0'] + 8, view['x1'] - 8))
            cx = (l + r) / 2.0
            rad = max(4.0, (r - l) / 2.0 - 2.0)
            X[i, :] = cx + rad * np.sin(phi)
            Y[i, :] = y
        samples.append(bilinear(img, X, Y))

    # cross-fade the two halves around the seam
    t = np.clip((np.abs(phi) - np.radians(86)) / np.radians(8), 0, 1)
    w_front = (1 - (t * t * (3 - 2 * t)))[None, :, None]
    out = samples[0] * w_front + samples[1] * (1 - w_front)

    # any pixel that fell outside the silhouette takes the row's nearest fill
    bad = out[..., 3] < 250
    if bad.any():
        for i in range(TEX_H):
            row = out[i]
            m = bad[i]
            if not m.any() or m.all():
                continue
            good = np.where(~m)[0]
            idx = np.clip(np.searchsorted(good, np.arange(TEX_W)), 0, len(good) - 1)
            out[i, m] = row[good[idx[m]]]
    out[..., 3] = 255

    out = flatten_shading(out, v)

    # The two photographs meet at the silhouette, where they carry nothing but
    # their own anti-aliased edge - unrolled, that shows up as a staircase of
    # light blocks running down the seam. The back of the handle is plain, so
    # everything beyond the seam is replaced by the body tone.
    front = np.abs(phi) < np.radians(45)
    body = np.median(out[[j for j in range(TEX_H) if CLEAN_V[0] <= v[j] <= CLEAN_V[1]]]
                     [:, front, :3].reshape(-1, 3), axis=0)
    seam = np.clip((np.abs(phi) - np.radians(60)) / np.radians(18), 0, 1)
    seam = (seam * seam * (3 - 2 * seam))[None, :, None]
    out[..., :3] = out[..., :3] * (1 - seam) + body[None, None, :] * seam

    out = boost_ink(out, v)
    out = sharpen(out, v)

    # above the junction the photo shows the barrel, not the handle, so the
    # last few rows are painted with the plain body tone
    # the seam columns carry the dark silhouette edge of both shots just
    # under the junction, so the fill runs a little further down
    top_rows = [j for j in range(TEX_H) if v[j] > V_TOP - 4.8]
    if top_rows:
        body = np.median(out[[j for j in range(TEX_H) if CLEAN_V[0] <= v[j] <= CLEAN_V[1]], :, :3]
                         .reshape(-1, 3), axis=0)
        out[top_rows, :, :3] = body

    body = np.median(out[[j for j in range(TEX_H) if CLEAN_V[0] <= v[j] <= CLEAN_V[1]],
                       :, :3].reshape(-1, 3), axis=0)
    band, hole = mesh_band(img, body)
    out = paint_mesh(out, v, band, hole, body)
    return out


def face_texture(img, face):
    """Unwarp a face ellipse in the photo into a square texture."""
    n = FACE
    t = (np.arange(n) + 0.5) / n * 2 - 1
    X = np.repeat((face['cx'] + t[None, :] * face['a']), n, axis=0)
    Y = np.repeat((face['cy'] + t[:, None] * face['b']), n, axis=1)
    return bilinear(img, X, Y)


def body_colour(tex, v_of_row):
    """Tone of the plain body in the finished texture, used for the barrel.

    Sampled from the generated handle map (not the raw photo) so the flat
    barrel matches the textured handle exactly at the junction.
    """
    rows = [j for j in range(tex.shape[0]) if CLEAN_V[0] <= v_of_row[j] <= CLEAN_V[1]]
    patch = tex[rows, :, :3].reshape(-1, 3)
    return [int(round(v)) for v in np.median(patch, axis=0)]


def main():
    manifest = {}
    v_of_row = V_MIN + (1.0 - (np.arange(TEX_H) + 0.5) / TEX_H) * (V_MAX - V_MIN)
    for c in COLOURS:
        img = load(c)
        tex = handle_texture(img)
        Image.fromarray(tex.clip(0, 255).astype(np.uint8), 'RGBA').save(
            os.path.join(OUT, 'handle-%s.png' % c))
        manifest[c] = {'body': body_colour(tex, v_of_row)}
        print('textures built for', c, 'body', manifest[c]['body'])

    json.dump(manifest, open(os.path.join(OUT, 'tex.json'), 'w'), indent=1)
    print('wrote', OUT)


if __name__ == '__main__':
    main()
