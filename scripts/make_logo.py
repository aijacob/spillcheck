"""Draws the logo as plain SVG shapes, so it needs no font. Needs: pip install fonttools brotli"""
import os
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
INK, PAPER, MARKER = '#17202b', '#ffffff', '#ffe45c'
font = instantiateVariableFont(TTFont(f'{ROOT}/web/fonts/schibsted-grotesk.woff2'), {'wght': 800})
glyphs, cmap, upm = font.getGlyphSet(), font.getBestCmap(), font['head'].unitsPerEm

def text(word, x, y, size=100, track=-.035):
    s, out = size / upm, []
    for c in word:
        pen = SVGPathPen(glyphs, ntos=lambda v: f'{v:.1f}'.rstrip('0').rstrip('.'))
        glyphs[cmap[ord(c)]].draw(TransformPen(pen, (s, 0, 0, -s, x, y)))
        out.append(pen.getCommands()); x += glyphs[cmap[ord(c)]].width * s + track * size
    return ''.join(out), x - track * size

def wordmark(bar, paper):
    """A highlighted word, and the bar that has just slid off it."""
    lift, high = 12, 122
    spill, end = text('spill', 18, 84 + lift)
    seam = round(end + 9)
    check, end = text('check', seam + 11, 84)
    width = round(end + 18)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {high + lift}" role="img" aria-label="spillcheck">'
            f'<path fill="{MARKER}" d="M0 {lift}h{seam + 1}v{high}H0z"/><path fill="{bar}" d="M{seam} 0h{width - seam}v{high}H{seam}z"/>'
            f'<path fill="{INK}" d="{spill}"/><path fill="{paper}" d="{check}"/></svg>\n')

def mark(bar, paper):
    """The same idea in a square: one tick, half on the highlight and half on the bar."""
    tick = 'M14 33 26.5 45.5 50 18.5'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="spillcheck"><clipPath id="l"><path d="M0 0h29v64H0z"/></clipPath><clipPath id="r"><path d="M29 0h35v64H29z"/></clipPath>'
            f'<path fill="{MARKER}" d="M0 10h30v54H0z"/><path fill="{bar}" d="M29 0h35v54H29z"/><g fill="none" stroke-width="10"><path clip-path="url(#l)" stroke="{INK}" d="{tick}"/><path clip-path="url(#r)" stroke="{paper}" d="{tick}"/></g></svg>\n')

os.makedirs(f'{ROOT}/assets', exist_ok=True)
for name, svg in {'logo': wordmark(INK, PAPER), 'logo-dark': wordmark('#f0f4f8', INK), 'mark': mark(INK, PAPER), 'mark-dark': mark('#f0f4f8', INK)}.items():
    with open(f'{ROOT}/assets/{name}.svg', 'w') as f: f.write(svg)
