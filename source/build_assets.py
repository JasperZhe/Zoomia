"""Prepare ZOOMIA hair dryer assets from the Laifen SE2 source material.

Steps
  1. logo.jpg  -> transparent PNG wordmark (dark + light variants)
  2. product shots -> heal the retouching artefact on the rear-facing body
  3. derive the missing cream-white colourway from the pure white shot
  4. export per-colour product shots + a JSON manifest for the page

The product keeps its original laifen markings: only the website is branded
ZOOMIA.
"""
import json
import os
import numpy as np
from PIL import Image, ImageFilter

SRC_COLOR = r'C:\Users\Ruofa\Desktop\徕芬文件\颜色文件'
SRC_LOGO = r'C:\Users\Ruofa\Desktop\zoomia11\logo.jpg'
OUT = r'C:\Users\Ruofa\WorkBuddy\2026-12-05-20-22-30\zoomia-site\assets\img'
TMP = r'C:\Users\Ruofa\WorkBuddy\2026-12-05-20-22-30\zoomia-site\source'
os.makedirs(OUT, exist_ok=True)
os.makedirs(TMP, exist_ok=True)


# ----------------------------------------------------------------- logo ----
def build_logo():
    im = Image.open(SRC_LOGO).convert('L')
    a = np.asarray(im).astype(np.float32) / 255.0
    # black artwork on white paper -> alpha
    alpha = np.clip((1.0 - a) * 1.35, 0, 1)
    ys, xs = np.where(alpha > 0.25)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    alpha = alpha[y0:y1, x0:x1]
    # split: the "ZA" badge sits left of the wordmark
    col = (alpha > 0.25).sum(axis=0)
    gap = None
    for i in range(int(alpha.shape[1] * 0.2), int(alpha.shape[1] * 0.6)):
        if col[i] == 0:
            gap = i
            break
    parts = {}
    if gap:
        parts['mark'] = alpha[:, :gap]
        parts['word'] = alpha[:, gap:]
    else:
        parts['word'] = alpha

    def save(alpha_arr, name, rgb):
        h, w = alpha_arr.shape
        out = np.zeros((h, w, 4), np.uint8)
        out[..., 0], out[..., 1], out[..., 2] = rgb
        out[..., 3] = (alpha_arr * 255).astype(np.uint8)
        Image.fromarray(out, 'RGBA').save(os.path.join(OUT, name))
        return w, h

    info = {}
    info['word_dark'] = save(parts['word'], 'logo-word-dark.png', (20, 18, 16))
    info['word_light'] = save(parts['word'], 'logo-word-light.png', (250, 247, 240))
    if 'mark' in parts:
        info['mark_dark'] = save(parts['mark'], 'logo-mark-dark.png', (20, 18, 16))
        info['mark_light'] = save(parts['mark'], 'logo-mark-light.png', (250, 247, 240))
        # horizontal lockup for nav / footer
        m, w = parts['mark'], parts['word']
        h = max(m.shape[0], w.shape[0])
        gapw = int(h * 0.42)
        lock = np.zeros((h, m.shape[1] + gapw + w.shape[1]), np.float32)
        lock[:m.shape[0], :m.shape[1]] = m
        lock[:w.shape[0], m.shape[1] + gapw:] = w
        info['lock_dark'] = save(lock, 'logo-lockup-dark.png', (20, 18, 16))
        info['lock_light'] = save(lock, 'logo-lockup-light.png', (250, 247, 240))
    return info


# ------------------------------------------------- rear-body retouch fix ----
# On the rear-facing body, the area under the dark intake disc carries a bright
# patch that spills over the handle's shoulder line. Everything above that line
# is barrel underside, so the patch is rebuilt from the surrounding barrel
# tone while the shoulder contour and the printed markings are preserved.
# Shoulder contour measured on the 960x960 source (robust quadratic fit):
SHOULDER = (1.6647e-03, -2.48521, 1221.399)
PATCH_X = (590, 667)      # columns the patch reaches
PATCH_TOP = 290           # first row of the patch
PRINT_BOX = (590, 286, 655, 310)   # regulatory print on the neck


def shoulder_y(x):
    a, b, c = SHOULDER
    return a * x * x + b * x + c


def heal_shoulder_patch(img):
    """Rebuild the bright patch above the handle shoulder as barrel tone."""
    a = np.asarray(img).astype(np.float32)
    x0, x1 = PATCH_X
    y_top = PATCH_TOP
    y_bot = int(np.ceil(max(shoulder_y(x) for x in range(x0, x1 + 1)))) + 3

    # one clean border pixel on every side (the slice is exclusive, so the
    # right border needs +2 or the last masked column wraps to the left edge)
    ry0, ry1, rx0, rx1 = y_top - 1, y_bot + 2, x0 - 1, x1 + 2
    reg = a[ry0:ry1, rx0:rx1, :3].copy()
    h, w = reg.shape[:2]

    mask = np.zeros((h, w), bool)
    for cx in range(w):
        x = rx0 + cx
        if not (x0 <= x <= x1):
            continue
        lim = shoulder_y(x) - 2
        for cy in range(h):
            if y_top <= ry0 + cy <= lim:
                mask[cy, cx] = True

    # 1) harmonic fill driven only by the barrel tone above and beside the patch
    #    (the lower edge is reflecting so the bright handle never bleeds back)
    filled = reg.copy()
    for _ in range(1200):
        up = np.roll(filled, 1, axis=0)
        lf = np.roll(filled, 1, axis=1)
        rt = np.roll(filled, -1, axis=1)
        avg = (up + filled + lf + rt) / 4.0
        filled = np.where(mask[..., None], avg, filled)

    # 2) smooth the fill without pulling in anything outside the patch
    m = mask.astype(np.float32)
    num = np.asarray(Image.fromarray((np.clip(filled, 0, 255) * m[..., None]).astype(np.uint8))
                     .filter(ImageFilter.GaussianBlur(2.0))).astype(np.float32)
    den = np.asarray(Image.fromarray((m * 255).astype(np.uint8))
                     .filter(ImageFilter.GaussianBlur(2.0))).astype(np.float32) / 255.0
    smooth = np.where(den[..., None] > 1e-3, num / np.maximum(den[..., None], 1e-3), filled)

    # 3) keep the printed markings: inside the regulatory-print box only,
    #    anything clearly darker than the rebuilt surface is ink and stays
    lum_o = reg.mean(axis=2)
    lum_f = smooth.mean(axis=2)
    tx0, ty0, tx1, ty1 = PRINT_BOX
    in_print = np.zeros((h, w), bool)
    for cy in range(h):
        for cx in range(w):
            if tx0 <= rx0 + cx <= tx1 and ty0 <= ry0 + cy <= ty1:
                in_print[cy, cx] = True
    ink = (lum_o < lum_f - 6.0) & mask & in_print
    smooth = np.where(ink[..., None], reg, smooth)

    # 4) composite through a soft mask that never crosses the shoulder line
    soft = np.asarray(Image.fromarray((m * 255).astype(np.uint8))
                      .filter(ImageFilter.GaussianBlur(1.6))).astype(np.float32) / 255.0
    soft = np.minimum(soft, m + 0.0)          # no bleed past the patch
    soft = soft[..., None]
    a[ry0:ry1, rx0:rx1, :3] = reg * (1 - soft) + smooth * soft

    return Image.fromarray(a.clip(0, 255).astype(np.uint8), 'RGBA')


def tint_cream(img):
    """Pure white -> warm cream white (Morandi 'milk white')."""
    a = np.asarray(img).astype(np.float32)
    rgb = a[..., :3] / 255.0
    lum = rgb @ np.array([0.299, 0.587, 0.114], np.float32)
    # warm target ramp: shadows go cocoa, highlights stay paper-white
    warm = np.stack([lum * 1.000 + 0.012,
                     lum * 0.972 + 0.004,
                     lum * 0.915 - 0.012], axis=-1)
    a[..., :3] = (np.clip(warm, 0, 1) * 255.0)
    return Image.fromarray(a.clip(0, 255).astype(np.uint8), 'RGBA')


def main():
    logos = build_logo()
    print('logo parts:', {k: v for k, v in logos.items()})

    # name -> (source file, slug, swatch hex)
    plan = [
        ('白色.png', 'white', '#EFEDEA'),
        ('淡紫.png', 'lilac', '#C9BBD6'),
        ('淡粉.png', 'blush', '#E4C4C9'),
        ('淡蓝.png', 'mist', '#B9C9D8'),
    ]

    manifest = {}
    for fname, slug, swatch in plan:
        im = Image.open(os.path.join(SRC_COLOR, fname)).convert('RGBA')
        im = heal_shoulder_patch(im)   # keeps the laifen markings untouched
        im.save(os.path.join(OUT, 'dryer-%s.png' % slug))
        manifest[slug] = {'swatch': swatch}
        print('built', slug, im.size)

    # cream white derived from the healed pure white shot
    base = Image.open(os.path.join(OUT, 'dryer-white.png'))
    cream = tint_cream(base)
    cream.save(os.path.join(OUT, 'dryer-cream.png'))
    manifest['cream'] = {'swatch': '#EADFCB'}
    print('built cream')

    # trim transparent padding so CSS can size consistently
    for slug in manifest:
        p = os.path.join(OUT, 'dryer-%s.png' % slug)
        im = Image.open(p)
        bbox = im.getchannel('A').getbbox()
        im.crop(bbox).save(p)
        print('trimmed', slug, Image.open(p).size)

    json.dump(manifest, open(os.path.join(TMP, 'colours.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
