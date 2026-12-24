"""Tests for ascii_bust: photo to glyph tone layers. Run from the mod folder:
python -m unittest tools/test_ascii_bust.py -v
"""
import os
import sys
import unittest

from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ascii_bust import bust_from_image, cell_of, to_layers  # noqa: E402


def shape_image(w, h, box, shade):
    """A black ground with one shape inside `box`; `shade(x, y)` gives the shape's grey.
    Shades stay at 40 or above, so the shape never matches the ground (the converter's precondition)."""
    img = Image.new('RGB', (w, h), (0, 0, 0))
    x0, y0, x1, y1 = box
    px = img.load()
    for y in range(y0, y1):
        for x in range(x0, x1):
            g = shade(x - x0, y - y0)
            px[x, y] = (g, g, g)
    return img


def lit(layers, r, c):
    """The glyph at a cell, whichever layer holds it, or a space."""
    for layer in layers:
        if layer[r][c] != ' ':
            return layer[r][c]
    return ' '


RAMP = ' .:-=+*#%@'


class ToLayers(unittest.TestCase):
    def test_ramp_ends(self):
        # 0 is a space in every layer; 1 is '@' in layer 2 only.
        self.assertEqual(to_layers([[0.0, 1.0]]), [['  '], ['  '], [' @']])

    def test_each_cell_in_at_most_one_layer(self):
        gray = [[(r * 10 + c) / 99 for c in range(10)] for r in range(10)]
        layers = to_layers(gray)
        for r in range(10):
            for c in range(10):
                held = sum(1 for layer in layers if layer[r][c] != ' ')
                self.assertLessEqual(held, 1, (r, c))


class Tones(unittest.TestCase):
    def test_five_tones(self):
        layers = to_layers([[0.0, 0.5, 1.0]], tones=5)
        self.assertEqual(len(layers), 5)
        self.assertEqual(layers[2], [' = '])  # 0.5 is ramp step round(4.5) = 4, '=', in tone int(0.5 * 5) = 2
        self.assertEqual(layers[4], ['  @'])


def ramp_index(layers, r, c):
    return RAMP.index(lit(layers, r, c))


class Volume(unittest.TestCase):
    # A flat shape with a fine even checker: on its own it has no form at all.
    img = shape_image(400, 400, (50, 50, 350, 350), lambda x, y: 150 + ((x // 6 + y // 6) % 2) * 60)

    def band_mean(self, layers, rows, cols):
        vals = [ramp_index(layers, r, c) for r in rows for c in cols]
        return sum(vals) / len(vals)

    def test_volume_lights_the_middle_more_than_the_rim(self):
        flat = bust_from_image(self.img, cols=62, rows=62, align='left')
        round_ = bust_from_image(self.img, cols=62, rows=62, align='left', volume=0.6)
        top = 12  # the 300 x 300 shape fills 37 rows, centred: rows 12 to 48
        middle = (range(top + 14, top + 23), range(26, 36))
        rim = (range(top + 14, top + 23), range(0, 3))
        flat_drop = self.band_mean(flat, *middle) - self.band_mean(flat, *rim)
        round_drop = self.band_mean(round_, *middle) - self.band_mean(round_, *rim)
        # Flat: no drop toward the rim (about 0.04 ramp steps). Volume: a clear one (about 1.2).
        self.assertLess(abs(flat_drop), 0.5)
        self.assertGreater(round_drop, flat_drop + 0.8)

    def test_volume_lights_from_above(self):
        round_ = bust_from_image(self.img, cols=62, rows=62, align='left', volume=0.6)
        upper = (range(17, 22), range(20, 42))
        lower = (range(38, 43), range(20, 42))
        self.assertGreater(self.band_mean(round_, *upper), self.band_mean(round_, *lower))

    def test_gamma_darkens_midtones(self):
        img = shape_image(400, 400, (50, 50, 350, 350), lambda x, y: 60 + x * 170 // 300)
        plain = bust_from_image(img, cols=62, rows=62, align='left')
        dark = bust_from_image(img, cols=62, rows=62, align='left', gamma=1.6)
        self.assertLess(self.band_mean(dark, range(20, 40), range(25, 35)),
                        self.band_mean(plain, range(20, 40), range(25, 35)))


class FromImage(unittest.TestCase):
    def test_row_width(self):
        img = shape_image(300, 300, (60, 40, 240, 280), lambda x, y: 40 + (x + y) % 200)
        layers = bust_from_image(img, cols=62, rows=62, align='right')
        self.assertEqual(len(layers), 3)
        for layer in layers:
            self.assertEqual(len(layer), 62)
            for row in layer:
                self.assertEqual(len(row), 62)

    def test_aspect_kept(self):
        # A shape twice as tall as wide: in 6 x 10 cells it needs all rows and about 52 of 62 columns.
        img = shape_image(400, 400, (150, 50, 250, 250), lambda x, y: 40 + y)
        layers = bust_from_image(img, cols=62, rows=62, align='right')
        rows_used = [r for r in range(62) if any(lit(layers, r, c) != ' ' for c in range(62))]
        cols_used = [c for c in range(62) if any(lit(layers, r, c) != ' ' for r in range(62))]
        self.assertEqual(len(rows_used), 62)
        self.assertLess(len(cols_used), 62)
        self.assertGreater(len(cols_used), 40)
        self.assertEqual(max(cols_used), 61)

    def test_chroma_key(self):
        # A neutral ground graded from dark to light (as museum backdrops are) around a warm shape.
        img = Image.new('RGB', (400, 400))
        px = img.load()
        for y in range(400):
            for x in range(400):
                g = 30 + y * 170 // 400
                px[x, y] = (g, g, g)
        for y in range(50, 250):
            for x in range(150, 250):
                px[x, y] = (120 + y // 3, 100 + y // 3, 70 + y // 4)
        layers = bust_from_image(img, cols=62, rows=62, align='right', chroma=14)
        rows_used = [r for r in range(62) if any(lit(layers, r, c) != ' ' for c in range(62))]
        cols_used = [c for c in range(62) if any(lit(layers, r, c) != ' ' for r in range(62))]
        self.assertEqual(len(rows_used), 62)
        self.assertLess(len(cols_used), 62)

    def test_crop(self):
        # Cropping to the top half of a 1:2 shape leaves a 1:1 shape: all columns, fewer rows.
        img = shape_image(400, 400, (150, 50, 250, 250), lambda x, y: 40 + y)
        layers = bust_from_image(img, cols=62, rows=62, align='right', crop=(0.0, 0.0, 1.0, 0.375))
        rows_used = [r for r in range(62) if any(lit(layers, r, c) != ' ' for c in range(62))]
        cols_used = [c for c in range(62) if any(lit(layers, r, c) != ' ' for r in range(62))]
        self.assertEqual(len(cols_used), 62)
        self.assertLess(len(rows_used), 62)

    def test_equalize_spreads_tones(self):
        # Mostly bright marble with a short dark tail: plain stretching puts most cells on two glyphs;
        # equalizing spreads them over the ramp.
        img = shape_image(400, 400, (50, 50, 350, 350), lambda x, y: 190 + ((x // 10) * 7 + (y // 10) * 3) % 20 if x > 30 else 60 + x * 4)

        def top_two_share(layers):
            counts = {}
            for r in range(62):
                for c in range(62):
                    g = lit(layers, r, c)
                    if g != ' ':
                        counts[g] = counts.get(g, 0) + 1
            return sum(sorted(counts.values())[-2:]) / sum(counts.values())

        plain = bust_from_image(img, cols=62, rows=62, align='left')
        even = bust_from_image(img, cols=62, rows=62, align='left', equalize=True)
        self.assertGreater(top_two_share(plain), 0.8)
        self.assertLess(top_two_share(even), 0.4)

    def test_sharpen_steepens_edges(self):
        # A soft vertical edge: sharpening makes the biggest step between neighbouring cells larger.
        img = shape_image(400, 400, (50, 50, 350, 350), lambda x, y: 60 + min(max((x - 130) * 3, 0), 150))

        def steepest(layers):
            return max(abs(RAMP.index(lit(layers, 31, c + 1)) - RAMP.index(lit(layers, 31, c))) for c in range(61))

        soft = bust_from_image(img, cols=62, rows=62, align='left')
        sharp = bust_from_image(img, cols=62, rows=62, align='left', sharpen=2.0)
        self.assertGreater(steepest(sharp), steepest(soft))

    def test_cell_of_maps_photo_points(self):
        # The 100 x 200 shape fills all 62 rows and the right-hand 52 columns (align right).
        img = shape_image(400, 400, (150, 50, 250, 250), lambda x, y: 40 + y)
        self.assertEqual(cell_of(img, (249, 50), cols=62, rows=62, align='right'), (61, 0))
        col, row = cell_of(img, (200, 150), cols=62, rows=62, align='right')
        self.assertLessEqual(abs(col - 35), 1)
        self.assertLessEqual(abs(row - 31), 1)
        # Mirrored, the shape's left edge becomes its right edge.
        self.assertEqual(cell_of(img, (150, 50), cols=62, rows=62, align='right', mirror=True), (61, 0))

    def test_mirror(self):
        # Bright on the left before mirroring, bright on the right after.
        img = shape_image(400, 400, (50, 50, 350, 350), lambda x, y: 230 - x // 2)

        def brightness(layers, cs):
            return sum(RAMP.index(lit(layers, r, c)) for r in range(62) for c in cs)

        plain = bust_from_image(img, cols=62, rows=62, align='left')
        flipped = bust_from_image(img, cols=62, rows=62, align='left', mirror=True)
        left, right = range(0, 31), range(31, 62)
        self.assertGreater(brightness(plain, left), brightness(plain, right))
        self.assertGreater(brightness(flipped, right), brightness(flipped, left))


if __name__ == '__main__':
    unittest.main()
