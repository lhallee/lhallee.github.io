"""Render the SVG banner of the GitHub profile: five scales of selection, from chemistry to the cosmos.

Each scale is a medallion. A glyph names the scale, and the ring around it is the cycle of selection
drawn without words: varied dots (variation), a funnel that one dot passes (selection), and four equal
dots (memory). Threads carry each scale into the next. The ring of the Cosmos is dashed because selection there is speculative.

GitHub shows the banner as an image, and an image cannot load a web font, so the words are drawn as
outlines. The script needs fontTools and a folder with the three open fonts of the site, which are
InstrumentSerif-Regular.ttf, InstrumentSerif-Italic.ttf, and JetBrainsMono.ttf from Google Fonts.

    python tools/build_banner.py ../lhallee/assets/banner.svg FONT_FOLDER
"""
import math
import pathlib
import random
import sys

from collections.abc import Callable
from typing import NamedTuple

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont


Corner = tuple[float, float]

WIDTH, HEIGHT, CORNER = 1280, 400, 18
GROUND, INK, MUTED = "#07090d", "#f2f4f8", "#8b93a3"
SILVER, SKY, TEAL, MINT, AMBER, VIOLET = "#cdd6e4", "#7dd3fc", "#5eead4", "#b6f5d0", "#fbb65e", "#a99cf5"

TEXT_LEFT, TEXT_RIGHT = 56.0, 560.0
HOOK, HOOK_SIZE = "From molecules to minds,", 56.0
BODY_SIZE, BODY_LEADING = 37.0, 47.0
PILLARS = ("PROTEIN ML", "REPRESENTATION", "DESIGN", "SELECTION")
DESCRIPTION = (
    "Logan Hallee. From molecules to minds, I build models that find real structure, and check they are not cheating. "
    "Beside the words, five scales of selection rise from Chemistry through Biology, Minds, and Culture to Cosmos, "
    "each ringed by a cycle of variation, selection, and memory."
)

# A medallion is drawn around the origin with this ring radius, then scaled and moved into place.
RING, NODE = 50.0, 8.5
VARIATION, SELECTION, MEMORY = -90.0, 30.0, 150.0  # degrees, clockwise from the right
FIRST_X, LAST_X, LOW_Y, HIGH_Y = 640.0, 1176.0, 238.0, 146.0
PILLAR_Y = 326.0


class Scale(NamedTuple):
    """One scale of selection and the radius and center x of its medallion."""

    name: str
    color: str
    x: float
    radius: float
    glyph: Callable[[], str]


def climb(x: float) -> float:
    """Return the height of the rising line that the medallions sit on."""
    share = max(0.0, (x - FIRST_X) / (LAST_X - FIRST_X))
    return LOW_Y - (LOW_Y - HIGH_Y) * share**1.25


def polar(radius: float, degrees: float) -> Corner:
    return radius * math.cos(math.radians(degrees)), radius * math.sin(math.radians(degrees))


def curve(corners: list[Corner]) -> str:
    """Draw a smooth line through the middles of a run of short steps."""
    parts = [f"M{corners[0][0]:.1f} {corners[0][1]:.1f}"]
    for (x, y), (after_x, after_y) in zip(corners[1:-1], corners[2:]):
        parts.append(f"Q{x:.1f} {y:.1f} {(x + after_x) / 2:.1f} {(y + after_y) / 2:.1f}")
    parts.append(f"L{corners[-1][0]:.1f} {corners[-1][1]:.1f}")
    return "".join(parts)


def arrowhead(tip: Corner, degrees: float, length: float, half: float) -> str:
    """Return a notched arrowhead that points along an angle."""
    turn = math.radians(degrees)
    corners = []
    for back, side in ((0.0, 0.0), (length, half), (length * 0.72, 0.0), (length, -half)):
        x = tip[0] - back * math.cos(turn) - side * math.sin(turn)
        y = tip[1] - back * math.sin(turn) + side * math.cos(turn)
        corners.append(f"{x:.2f} {y:.2f}")
    return f"M{'L'.join(corners)}Z"


def halo(path: str, stroke: str, width: float, opacity: float) -> str:
    """Return a soft glow around a line. Stacked strokes fade evenly and need no filter."""
    layers = 6
    return "".join(f'<path d="{path}" stroke="{stroke}" stroke-opacity="{opacity / layers:.3f}" stroke-width="{width * (layer + 1) / layers:.1f}"/>' for layer in range(layers))


def outline(font: TTFont, text: str, x: float, y: float, size: float, spacing: float = 0.0, weight: int | None = None) -> tuple[str, float]:
    """Return the outline of a line of text as path data, and the x where its last letter ends."""
    glyphs = font.getGlyphSet(location=None if weight is None else {"wght": weight})
    names, scale = font.getBestCmap(), size / font["head"].unitsPerEm
    pen = SVGPathPen(glyphs, ntos=lambda value: f"{value:.2f}".rstrip("0").rstrip("."))
    for letter in text:
        glyph = glyphs[names[ord(letter)]]
        glyph.draw(TransformPen(pen, (scale, 0, 0, -scale, x, y)))
        x += glyph.width * scale + spacing
    return pen.getCommands(), x - spacing


def centered(font: TTFont, text: str, x: float, y: float, size: float, spacing: float, weight: int) -> str:
    """Return the outline of a line of text centered on x."""
    _, width = outline(font, text, 0.0, y, size, spacing, weight)
    return outline(font, text, x - width / 2, y, size, spacing, weight)[0]


def molecule() -> str:
    """Draw adenine: a hexagon fused to a pentagon, with its nitrogens in blue."""
    side, tilt = 17.0, math.radians(-14)
    edge = side * math.sqrt(3) / 2
    atoms = {
        "C6": (0.0, -side), "C5": (edge, -side / 2), "C4": (edge, side / 2), "N3": (0.0, side), "C2": (-edge, side / 2), "N1": (-edge, -side / 2),
        "N7": (edge + 0.951 * side, -0.809 * side), "C8": (edge + 1.539 * side, 0.0), "N9": (edge + 0.951 * side, 0.809 * side), "N6": (0.0, -1.95 * side),
    }
    middle_x, middle_y = edge * 0.72, -side * 0.3
    placed = {}
    for name, (x, y) in atoms.items():
        x, y = x - middle_x, y - middle_y
        placed[name] = (x * math.cos(tilt) - y * math.sin(tilt), x * math.sin(tilt) + y * math.cos(tilt))

    hexagon, pentagon = ("C6", "C5", "C4", "N3", "C2", "N1"), ("C5", "N7", "C8", "N9", "C4")
    rings = "".join("M" + "L".join(f"{placed[name][0]:.1f} {placed[name][1]:.1f}" for name in ring) + "Z" for ring in (hexagon, pentagon))
    stem = "M{:.1f} {:.1f}L{:.1f} {:.1f}".format(*placed["C6"], *placed["N6"])
    # The second line of a double bond runs inside its ring.
    doubles = []
    for start, end, ring in (("N1", "C6", hexagon), ("C2", "N3", hexagon), ("C4", "C5", hexagon), ("N7", "C8", pentagon)):
        center = [sum(placed[name][axis] for name in ring) / len(ring) for axis in (0, 1)]
        inner = [placed[name][axis] + 0.27 * (center[axis] - placed[name][axis]) for name in (start, end) for axis in (0, 1)]
        doubles.append("M{:.1f} {:.1f}L{:.1f} {:.1f}".format(*inner))
    dots = "".join(
        f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{4.2 if name[0] == "N" else 3.1}" fill="{SKY if name[0] == "N" else INK}"/>'
        for name, (x, y) in placed.items()
    )
    return (
        f'<path d="{rings}" fill="{SKY}" fill-opacity="0.12" stroke="{SILVER}" stroke-width="2.4"/>'
        f'<path d="{stem}" stroke="{SILVER}" stroke-width="2.4"/><path d="{"".join(doubles)}" stroke="{SILVER}" stroke-width="1.6"/>{dots}'
    )


def helix() -> str:
    """Draw a right-handed double helix, so the strand in front always rises to the right."""
    turns, half_length, half_width, steps = 1.5, 31.0, 12.5, 72
    runs: dict[tuple[int, bool], list[list[Corner]]] = {(strand, front): [] for strand in (0, 1) for front in (False, True)}
    for strand in (0, 1):
        previous = None
        for step in range(steps + 1):
            turn = math.tau * turns * step / steps + math.pi * strand
            corner = (half_width * math.cos(turn), half_length - 2 * half_length * step / steps)
            front = math.sin(turn + 1e-6) < 0
            if front != previous:
                runs[strand, front].append([] if previous is None else [last])
            runs[strand, front][-1].append(corner)
            previous, last = front, corner

    rungs: dict[int, list[str]] = {0: [], 1: []}
    for step in range(3, steps, 6):
        x = half_width * math.cos(math.tau * turns * step / steps)
        y = half_length - 2 * half_length * step / steps
        if abs(x) > 4:
            rungs[0].append(f"M{x:.1f} {y:.1f}H0")
            rungs[1].append(f"M0 {y:.1f}H{-x:.1f}")
    paths = {key: "".join(curve(run) for run in found if len(run) > 2) for key, found in runs.items()}
    return (
        '<g transform="rotate(24)">'
        f'<path d="{paths[0, False]}" stroke="{TEAL}" stroke-opacity="0.62" stroke-width="3.4"/><path d="{paths[1, False]}" stroke="{INK}" stroke-opacity="0.6" stroke-width="3.4"/>'
        f'<path d="{"".join(rungs[0])}" stroke="{TEAL}" stroke-opacity="0.75" stroke-width="2"/><path d="{"".join(rungs[1])}" stroke="{INK}" stroke-opacity="0.6" stroke-width="2"/>'
        f'<path d="{paths[0, True]}{paths[1, True]}" stroke="{GROUND}" stroke-width="7.4" stroke-linecap="butt"/>'
        f'<path d="{paths[0, True]}" stroke="{TEAL}" stroke-width="4"/><path d="{paths[1, True]}" stroke="{INK}" stroke-width="4"/></g>'
    )


def network() -> str:
    """Draw a layered network with one active route through it."""
    layers = [[(-24.0, y) for y in (-17.0, 0.0, 17.0)], [(0.0, y) for y in (-24.0, -8.0, 8.0, 24.0)], [(24.0, y) for y in (-17.0, 0.0, 17.0)]]
    active = {layers[0][0], layers[0][2], layers[1][1], layers[2][1]}
    quiet, busy = [], []
    for before, after in zip(layers, layers[1:]):
        for start in before:
            for end in after:
                (busy if start in active and end in active else quiet).append(f"M{start[0]:g} {start[1]:g}L{end[0]:g} {end[1]:g}")
    dots = "".join(
        f'<circle cx="{x:g}" cy="{y:g}" r="{4.6 if (x, y) in active else 3.6}" fill="{MINT if (x, y) in active else GROUND}" stroke="{MINT}" stroke-width="1.8"/>'
        for layer in layers for x, y in layer
    )
    return f'<path d="{"".join(quiet)}" stroke="{MINT}" stroke-opacity="0.36" stroke-width="1.1"/><path d="{"".join(busy)}" stroke="{MINT}" stroke-width="2.4"/>{dots}'


def meme() -> str:
    """Draw a smiling speech bubble and the smaller copy it has already inspired."""
    return (
        f'<path d="M12 -27H25A6 6 0 0 1 31 -21V-12A6 6 0 0 1 25 -6H12A6 6 0 0 1 6 -12V-21A6 6 0 0 1 12 -27Z" fill="{AMBER}" fill-opacity="0.14" stroke="{AMBER}" stroke-opacity="0.72" stroke-width="1.9"/>'
        f'<path d="M14.6 -19.4h0M22.4 -19.4h0" stroke="{AMBER}" stroke-opacity="0.85" stroke-width="3.2"/><path d="M14.4 -14.6A4.4 4.4 0 0 0 22.6 -14.6" stroke="{AMBER}" stroke-opacity="0.85" stroke-width="1.7"/>'
        f'<path d="M-19 -15H9A8 8 0 0 1 17 -7V10A8 8 0 0 1 9 18H-7L-17 28V18H-19A8 8 0 0 1 -27 10V-7A8 8 0 0 1 -19 -15Z" fill="#2a1d10" stroke="{GROUND}" stroke-width="7"/>'
        f'<path d="M-19 -15H9A8 8 0 0 1 17 -7V10A8 8 0 0 1 9 18H-7L-17 28V18H-19A8 8 0 0 1 -27 10V-7A8 8 0 0 1 -19 -15Z" fill="#2a1d10" stroke="{AMBER}" stroke-width="2.8"/>'
        f'<path d="M-12.5 -4.5h0M2.5 -4.5h0" stroke="{AMBER}" stroke-width="6.4"/><path d="M-13.5 3.5H3.5A8.5 8.5 0 0 1 -13.5 3.5Z" fill="{AMBER}"/>'
    )


def galaxy() -> str:
    """Draw a tilted two-armed spiral of stars inside a faint orbit."""
    rng = random.Random(7)
    arms: list[list[Corner]] = [[], []]
    stars: dict[tuple[str, float], list[str]] = {}
    flatten = 0.5
    for arm in (0, 1):
        for step in range(19):
            share = step / 18
            x, y = polar(3 + 27 * share, 180 * arm + 235 * share)
            arms[arm].append((x, y * flatten))
        for _ in range(150):
            share = rng.random() ** 0.8
            x, y = polar(3 + 28 * share, 180 * arm + 235 * share)
            spread = 1.1 + 1.9 * share
            x, y = x + rng.gauss(0, spread), (y + rng.gauss(0, spread)) * flatten
            style = ("#fff3d6" if share < 0.25 else "#e3dcff" if rng.random() < 0.45 else VIOLET, rng.choice((1.0, 1.4, 2.0)))
            stars.setdefault(style, []).append(f"M{x:.1f} {y:.1f}h0")
    dust = "".join(f'<path d="{"".join(parts)}" stroke="{color}" stroke-width="{size}"/>' for (color, size), parts in stars.items())
    lanes = "".join(curve(arm) for arm in arms)
    return (
        f'<g transform="rotate(-24) scale(1.1)"><ellipse rx="35" ry="15.5" stroke="{VIOLET}" stroke-opacity="0.55" stroke-width="1.2"/>'
        f'<path d="{lanes}" stroke="{VIOLET}" stroke-opacity="0.2" stroke-width="7"/><path d="{lanes}" stroke="{VIOLET}" stroke-opacity="0.6" stroke-width="2.2"/>{dust}'
        f'<ellipse rx="15" ry="10" fill="url(#core)"/><circle cx="-26.8" cy="10" r="2.6" fill="{INK}"/></g>'
    )


def selection_ring(color: str, dashed: bool) -> str:
    """Draw the cycle of variation, selection, and memory as three arcs between three marked nodes."""
    gap, head = 15.5, 8.6
    arcs, heads = [], []
    for start, end in ((VARIATION, SELECTION), (SELECTION, MEMORY), (MEMORY, VARIATION + 360)):
        # The arc stops inside the arrowhead, whose tip stops short of the next node.
        tip = end - gap + 2
        (x, y), (end_x, end_y) = polar(RING, start + gap), polar(RING, tip - math.degrees(head * 0.8 / RING))
        arcs.append(f"M{x:.2f} {y:.2f}A{RING:g} {RING:g} 0 0 1 {end_x:.2f} {end_y:.2f}")
        heads.append(arrowhead(polar(RING, tip), tip + 90 - math.degrees(head / 2 / RING), head, 4.4))
    dash = ' stroke-dasharray="6.4 5.2" stroke-linecap="butt"' if dashed else ""
    parts = [
        halo("".join(arcs), color, 14, 0.3),
        f'<path d="{"".join(arcs)}" stroke="{color}" stroke-width="2.5"{dash}/><path d="{"".join(heads)}" fill="{color}"/>',
    ]
    marks = {
        VARIATION: '<path d="M0 -3.2h0" stroke-width="4"/><path d="M-3.3 2.4h0" stroke-width="3"/><path d="M3 2.5h0" stroke-width="2"/>',
        SELECTION: f'<path d="M-4.6 -3.8L-1.7 -0.3M4.6 -3.8L1.7 -0.3" stroke="{INK}" stroke-width="1.6"/><path d="M0 3h0" stroke-width="3.9"/>',
        MEMORY: '<path d="M-2.5 -2.5h0M2.5 -2.5h0M-2.5 2.5h0M2.5 2.5h0" stroke-width="3.1"/>',
    }
    for angle, mark in marks.items():
        x, y = polar(RING, angle)
        parts.append(f'<g transform="translate({x:.2f} {y:.2f})" stroke="{color}"><circle r="{NODE}" fill="{GROUND}" stroke-width="2"/>{mark}</g>')
    return "".join(parts)


def threads(scales: tuple[Scale, ...]) -> str:
    """Draw the strands that carry each scale into the next. The medallions cover all but the gaps."""
    strands = []
    for phase in (0.0, math.tau / 3, 2 * math.tau / 3):
        corners = []
        for step in range(61):
            x = FIRST_X + (LAST_X - FIRST_X) * step / 60
            corners.append((x, climb(x) + 7 * math.sin(math.tau * step / 20 + phase)))
        strands.append(curve(corners))
    heads = []
    for before, after in zip(scales, scales[1:]):
        x = (before.x + before.radius + after.x - after.radius) / 2 + 5
        heads.append(arrowhead((x, climb(x)), math.degrees(math.atan2(climb(x + 9) - climb(x - 9), 18)), 9, 4.6))
    return (
        f'{halo("".join(strands), "url(#rise)", 7, 0.2)}<path d="{"".join(strands)}" stroke="url(#rise)" stroke-opacity="0.8" stroke-width="1.2"/><path d="{"".join(heads)}" fill="url(#rise)"/>'
    )


def dust(rng: random.Random, scales: tuple[Scale, ...]) -> str:
    """Scatter faint stars behind the artwork, and keep them off the words."""
    stars: dict[tuple[str, float, float], list[str]] = {}
    for _ in range(300):
        x, y = rng.uniform(8, WIDTH - 8), rng.uniform(8, HEIGHT - 8)
        if x < TEXT_RIGHT + 12 and 66 < y < 350:
            continue
        if any(math.hypot(x - scale.x, y - climb(scale.x)) < scale.radius + 10 or (abs(x - scale.x) < 52 and 0 < y - climb(scale.x) - scale.radius < 40) for scale in scales):
            continue
        style = (rng.choice((SILVER, SILVER, SKY, VIOLET, AMBER)), rng.choice((0.9, 1.2, 1.2, 1.9)), rng.choice((0.22, 0.36, 0.55)))
        stars.setdefault(style, []).append(f"M{x:.1f} {y:.1f}h0")
    return "".join(f'<path d="{"".join(parts)}" stroke="{color}" stroke-width="{size}" stroke-opacity="{opacity}"/>' for (color, size, opacity), parts in stars.items())


def words(serif: TTFont, italic: TTFont, mono: TTFont) -> tuple[str, Corner]:
    """Return the left half of the banner, and the x range of the phrase that takes the gradient."""
    eyebrow, _ = outline(mono, "LOGAN HALLEE", TEXT_LEFT + 36, 94, 15.5, 3.2, 600)
    hook, hook_end = outline(serif, HOOK, TEXT_LEFT - 1, 164, HOOK_SIZE, -0.55)
    second, third = 164 + BODY_LEADING + 5, 164 + 2 * BODY_LEADING + 5
    before, accent_start = outline(serif, "I build models that find ", TEXT_LEFT, second, BODY_SIZE)
    accent, accent_end = outline(italic, "real structure", accent_start, second, BODY_SIZE)
    comma, second_end = outline(serif, ",", accent_end - 1, second, BODY_SIZE)
    after, _ = outline(serif, "and check they are not cheating.", TEXT_LEFT, third, BODY_SIZE)

    # The pillars spread over the measure, with a dot in the middle of each gap.
    size, spacing, baseline = 13.5, 0.7, PILLAR_Y
    widths = [outline(mono, pillar, 0.0, 0.0, size, spacing, 500)[1] for pillar in PILLARS]
    gap = (second_end - TEXT_LEFT - sum(widths)) / (len(PILLARS) - 1)
    assert gap > 16 and max(hook_end, second_end) <= TEXT_RIGHT, "the words crowd the artwork"
    x, pillars, dots = TEXT_LEFT, [], []
    for pillar, width in zip(PILLARS, widths):
        pillars.append(outline(mono, pillar, x, baseline, size, spacing, 500)[0])
        x += width + gap
        dots.append(f"M{x - gap / 2:.1f} {baseline - size * 0.365:.1f}h0")
    print(f"hook ends at {hook_end:.0f}, second line and pillars end at {second_end:.0f}, pillar gap {gap:.1f}")
    drawn = (
        f'<path d="M{TEXT_LEFT:g} 88.4h24" stroke="{TEAL}" stroke-width="1.8" stroke-linecap="round"/><path d="{eyebrow}" fill="{TEAL}"/>'
        f'<path d="{hook}{before}{comma}{after}" fill="{INK}"/><path d="{accent}" fill="url(#ink)"/>'
        f'<path d="{"".join(pillars)}" fill="{MUTED}"/><path d="{"".join(dots[:-1])}" stroke="{TEAL}" stroke-width="3.4" stroke-linecap="round"/>'
    )
    return drawn, (accent_start, accent_end)


def main(target: str, fonts: str) -> None:
    folder = pathlib.Path(fonts)
    serif, italic, mono = (TTFont(folder / name) for name in ("InstrumentSerif-Regular.ttf", "InstrumentSerif-Italic.ttf", "JetBrainsMono.ttf"))
    scales = (
        Scale("Chemistry", SILVER, FIRST_X, 48.0, molecule),
        Scale("Biology", TEAL, 768.0, 50.0, helix),
        Scale("Minds", MINT, 900.0, 52.0, network),
        Scale("Culture", AMBER, 1036.0, 54.0, meme),
        Scale("Cosmos", VIOLET, LAST_X, 56.0, galaxy),
    )

    halos, glows, medallions, labels = [], [], [], []
    for scale in scales:
        y, name = climb(scale.x), scale.name.lower()
        halos.append(f'<radialGradient id="{name}"><stop offset="0" stop-color="{scale.color}" stop-opacity="0.34"/><stop offset="0.5" stop-color="{scale.color}" stop-opacity="0.15"/><stop offset="1" stop-color="{scale.color}" stop-opacity="0"/></radialGradient>')
        glows.append(f'<circle cx="{scale.x:g}" cy="{y:.1f}" r="{scale.radius * 2.1:.0f}" fill="url(#{name})"/>')
        medallions.append(
            f'<g transform="translate({scale.x:g} {y:.1f}) scale({scale.radius / RING:g})"><circle r="{RING:g}" fill="{GROUND}"/><circle r="{RING:g}" fill="url(#{name})" opacity="0.7"/>'
            f"{selection_ring(scale.color, dashed=scale.name == 'Cosmos')}{scale.glyph()}</g>"
        )
        labels.append(f'<path d="{centered(mono, scale.name, scale.x, y + scale.radius + 28, 16.5, 0.1, 700)}" fill="{scale.color}"/>')

    drawn_words, (accent_start, accent_end) = words(serif, italic, mono)
    rise = "".join(f'<stop offset="{(scale.x - FIRST_X) / (LAST_X - FIRST_X):.3f}" stop-color="{scale.color}"/>' for scale in scales)
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" role="img" aria-label="{DESCRIPTION}">
<defs>
{"".join(halos)}
<radialGradient id="core"><stop offset="0" stop-color="#fffaf0"/><stop offset="0.28" stop-color="#ffedc4" stop-opacity="0.85"/><stop offset="0.6" stop-color="#cdbcff" stop-opacity="0.32"/><stop offset="1" stop-color="{VIOLET}" stop-opacity="0"/></radialGradient>
<radialGradient id="air" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(910 198) rotate(-9) scale(480 220)"><stop offset="0" stop-color="#1c5a68" stop-opacity="0.34"/><stop offset="0.55" stop-color="#14303f" stop-opacity="0.2"/><stop offset="1" stop-color="{GROUND}" stop-opacity="0"/></radialGradient>
<radialGradient id="dusk" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(90 0) scale(520 260)"><stop offset="0" stop-color="{VIOLET}" stop-opacity="0.09"/><stop offset="1" stop-color="{VIOLET}" stop-opacity="0"/></radialGradient>
<radialGradient id="vignette" cx="0.5" cy="0.5" r="0.72"><stop offset="0.6" stop-color="#020305" stop-opacity="0"/><stop offset="1" stop-color="#020305" stop-opacity="0.6"/></radialGradient>
<linearGradient id="rise" gradientUnits="userSpaceOnUse" x1="{FIRST_X:g}" x2="{LAST_X:g}" y1="0" y2="0">{rise}</linearGradient>
<linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="{accent_start:.0f}" x2="{accent_end:.0f}" y1="0" y2="0"><stop offset="0.05" stop-color="{TEAL}"/><stop offset="0.5" stop-color="{MINT}"/><stop offset="1" stop-color="{AMBER}"/></linearGradient>
<clipPath id="frame"><rect width="{WIDTH}" height="{HEIGHT}" rx="{CORNER}"/></clipPath>
</defs>
<g clip-path="url(#frame)">
<rect width="{WIDTH}" height="{HEIGHT}" fill="{GROUND}"/>
<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#air)"/>
<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#dusk)"/>
<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#vignette)"/>
<g fill="none" stroke-linecap="round" stroke-linejoin="round">
{dust(random.Random(11), scales)}
{"".join(glows)}
{threads(scales)}
{chr(10).join(medallions)}
</g>
{"".join(labels)}
{drawn_words}
</g>
<rect x="0.5" y="0.5" width="{WIDTH - 1}" height="{HEIGHT - 1}" rx="{CORNER - 0.5}" fill="none" stroke="#ffffff" stroke-opacity="0.09"/>
</svg>
"""
    path = pathlib.Path(target)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(svg, encoding="utf-8", newline="\n")
    print(path, len(svg.encode()), "bytes")


if __name__ == "__main__":
    assert len(sys.argv) == 3, "usage: build_banner.py TARGET.svg FONT_FOLDER"
    main(sys.argv[1], sys.argv[2])
