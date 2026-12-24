"""Writes src/ui/glyphs.ts: outlines of the digits, comma and period of the two app fonts, so locked strokes can turn into them.
Run from packages/web after a font update: python3 scripts/glyphs.py (needs fonttools and brotli)."""
from pathlib import Path
from fontTools.pens.basePen import decomposeQuadraticSegment
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

web = Path(__file__).resolve().parents[1]
files = web.parents[1] / "node_modules/@fontsource-variable"
fonts = {"Geist": "geist/files/geist-latin-wght-normal.woff2", "Public Sans": "public-sans/files/public-sans-latin-wght-normal.woff2"}


def outline(font, name):
    """One SVG path in thousandths of an em, y down, made of L and Q only."""
    pen = DecomposingRecordingPen(font.getGlyphSet())
    font.getGlyphSet()[name].draw(pen)
    k = 1000 / font["head"].unitsPerEm
    at = lambda p: f"{round(p[0] * k)} {round(-p[1] * k)}"
    out = []
    for op, points in pen.value:
        if op == "moveTo":
            start = points[0]
            out.append(f"M{at(start)}")
        elif op == "lineTo":
            out.append(f"L{at(points[0])}")
        elif op == "qCurveTo":
            assert points[-1] is not None, name
            out += [f"Q{at(a)} {at(b)}" for a, b in decomposeQuadraticSegment(points)]
    return "".join(out)


lines = []
for family, file in fonts.items():
    font = instantiateVariableFont(TTFont(files / file), {"wght": 600})
    tabular = {}
    gsub = font["GSUB"].table
    for record in gsub.FeatureList.FeatureRecord:
        if record.FeatureTag == "tnum":
            for lookup in record.Feature.LookupListIndex:
                for table in gsub.LookupList.Lookup[lookup].SubTable:
                    tabular.update(getattr(getattr(table, "ExtSubTable", table), "mapping", {}))
    names = [font.getBestCmap()[ord(c)] for c in "0123456789,."]
    lines.append(f'  "{family}": {{\n' + "".join(f'    "{c}": "{outline(font, tabular.get(n, n))}",\n' for c, n in zip("0123456789,.", names)) + "  },\n")

(web / "src/ui/glyphs.ts").write_text(
    "/** Outlines of the app's figures at weight 600, in thousandths of an em. Made by scripts/glyphs.py. */\n"
    "export const glyphs: Record<string, Record<string, string>> = {\n" + "".join(lines) + "};\n")
