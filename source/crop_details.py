"""Crop the product photography out of the reference screenshots.

The source shots are marketplace captures: Chinese captions above and below,
a floating "back to top" button in the lower right corner, and a flat light
page background. Each job crops the whole product - never a part of it -
clears the captions and the button, and (where the backdrop is a flat page
colour) keys it out to transparency so the product sits on the dark page
instead of in a white box.
"""
import os
import numpy as np
from PIL import Image, ImageFilter

SRC = r'C:\Users\Ruofa\Desktop\zoomia11'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'img')
os.makedirs(OUT, exist_ok=True)


def dilate(m):
    """One 3x3 binary dilation."""
    out = m.copy()
    out[1:, :] |= m[:-1, :]
    out[:-1, :] |= m[1:, :]
    out[:, 1:] |= m[:, :-1]
    out[:, :-1] |= m[:, 1:]
    out[1:, 1:] |= m[:-1, :-1]
    out[:-1, :-1] |= m[1:, 1:]
    out[1:, :-1] |= m[:-1, 1:]
    out[:-1, 1:] |= m[1:, :-1]
    return out


def key_background(img, tol=14, feather=1.3):
    """Make the flat page background transparent.

    The background is one flat light tone, so it is found by flooding inwards
    from the border: only pixels that are both close to that tone and
    connected to the edge are removed. Light areas inside the product are
    never touched, because they are not connected to the border through
    background-coloured pixels.
    """
    a = np.asarray(img.convert('RGB')).astype(np.float32)
    h, w = a.shape[:2]

    corners = np.concatenate([a[:12, :12].reshape(-1, 3), a[:12, -12:].reshape(-1, 3),
                              a[-12:, :12].reshape(-1, 3), a[-12:, -12:].reshape(-1, 3)])
    bg = np.median(corners, axis=0)

    like = np.abs(a - bg).max(axis=2) < tol

    reach = np.zeros((h, w), bool)
    reach[0, :] = like[0, :]
    reach[-1, :] = like[-1, :]
    reach[:, 0] = like[:, 0]
    reach[:, -1] = like[:, -1]
    while True:
        nxt = dilate(reach) & like
        if np.array_equal(nxt, reach):
            break
        reach = nxt

    # the product's anti-aliased edge is a thin halo of light pixels: eat it
    # too, but only where the pixel is still close to the background tone
    halo = np.abs(a - bg).max(axis=2) < tol * 2.4
    grow = reach.copy()
    for _ in range(4):
        grow = dilate(grow)
    reach = reach | (grow & halo)

    alpha = np.where(reach, 0, 255).astype(np.uint8)
    alpha = np.asarray(Image.fromarray(alpha).filter(
        ImageFilter.GaussianBlur(feather))).astype(np.float32)

    out = np.dstack([a, alpha]).clip(0, 255).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def key_studio(img, min_ch=236, sat=8, feather=1.2):
    """Make a studio backdrop transparent.

    These shots sit on a light, neutral backdrop rather than one flat page
    colour, so the test is "light and colourless" instead of "close to the
    corner tone". Flooding in from the border keeps the product's own light
    parts - the motor's highlights, the airflow streaks - untouched, because
    they are not connected to the edge through backdrop-coloured pixels.
    """
    a = np.asarray(img.convert('RGB')).astype(np.float32)
    h, w = a.shape[:2]
    mn = a.min(axis=2)
    mx = a.max(axis=2)
    like = (mn > min_ch) & ((mx - mn) < sat)

    reach = np.zeros((h, w), bool)
    reach[0, :] = like[0, :]
    reach[-1, :] = like[-1, :]
    reach[:, 0] = like[:, 0]
    reach[:, -1] = like[:, -1]
    while True:
        nxt = dilate(reach) & like
        if np.array_equal(nxt, reach):
            break
        reach = nxt

    # eat the anti-aliased halo around the product
    grow = reach.copy()
    for _ in range(3):
        grow = dilate(grow)
    reach = reach | (grow & like)

    alpha = np.where(reach, 0, 255).astype(np.uint8)
    alpha = np.asarray(Image.fromarray(alpha).filter(
        ImageFilter.GaussianBlur(feather))).astype(np.float32)
    out = np.dstack([a, alpha]).clip(0, 255).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def clear_boxes(img, boxes):
    """Paint rectangles with the tone just outside them (captions, button)."""
    a = np.asarray(img.convert('RGB')).astype(np.float32)
    for (x0, y0, x1, y1) in boxes:
        sample = np.concatenate([
            a[max(0, y0 - 26):max(1, y0 - 8), x0:x1].reshape(-1, 3),
            a[y0:y1, max(0, x0 - 26):max(1, x0 - 8)].reshape(-1, 3),
        ])
        a[y0:y1, x0:x1] = np.median(sample, axis=0)
    return Image.fromarray(a.clip(0, 255).astype(np.uint8), 'RGB')


# file, crop box (l, t, r, b), output, boxes to clear (source coords), key?
JOBS = [
    # the chip assembly: the whole board, coil and motor cover
    ('screenshot_20261206_094614_com.taobao.taobao4hmos.png',
     (56, 812, 1204, 1688), 'detail-chip.png', [], True),
    # the intake filter: the full macro shot, caption and button removed
    ('screenshot_20261206_094709_com.taobao.taobao4hmos.png',
     (0, 352, 1318, 1806), 'detail-filter.png', [(1120, 1726, 1318, 1806)], True),
    # the packaging: both boxes, both dryers and the dimension callouts
    ('screenshot_20261206_094726_com.taobao.taobao4hmos.png',
     (52, 796, 1304, 1584), 'detail-package.png', [], False),
    # the motor: the exploded view, widest part (the fan) included
    ('screenshot_20261206_094547_com.taobao.taobao4hmos.png',
     (355, 78, 955, 1478), 'detail-motor.png',
     [(330, 430, 480, 610), (300, 890, 480, 1070),
      (890, 430, 1300, 610), (890, 890, 1300, 1070)], 'studio'),
    # the air duct cross-section
    ('screenshot_20261206_094603_com.taobao.taobao4hmos.png',
     (270, 780, 1150, 1990), 'detail-airflow.png', [], 'studio'),
    # the dryer held in the hand
    ('screenshot_20261206_094532_com.taobao.taobao4hmos.png',
     (120, 170, 1120, 1400), 'detail-hand.png', [], 'studio'),
]


def main():
    for fname, box, out, clear, key in JOBS:
        im = Image.open(os.path.join(SRC, fname)).convert('RGB')
        if clear:
            im = clear_boxes(im, clear)
        c = im.crop(box)
        if key == 'studio':
            c = key_studio(c)
        elif key:
            c = key_background(c)
        c.save(os.path.join(OUT, out), optimize=True)
        print('%-22s %-12s %s' % (out, '%dx%d' % c.size,
                                  'keyed' if key else 'as shot'))


if __name__ == '__main__':
    main()
