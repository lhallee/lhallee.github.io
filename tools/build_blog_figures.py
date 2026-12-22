"""Draw the dark figures used by the essays under blog/.

Every figure is a 300 dpi PNG on the page background, written to assets/blog/<essay>/. A figure
carries at most short labels, and its caption lives in the essay page. The two plots and the
activity map in the conscious AGI essay read assets/blog/how-to-build-conscious-agi/figure_data.npz,
which holds the values of the plots first published with that essay. The lead figure of each essay
is also saved at 1200 by 675 as cover.png.

    python tools/build_blog_figures.py            # every figure
    python tools/build_blog_figures.py idle_gpu   # the figures whose name contains the word
"""
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from PIL import Image
from matplotlib.collections import LineCollection
from matplotlib.colors import LinearSegmentedColormap, to_rgb, to_rgba
from matplotlib.patches import Arc, Circle, Ellipse, FancyBboxPatch, Polygon, Rectangle, Wedge
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "blog"
FAST = "we-are-moving-too-goddamn-fast"
TASTE = "the-geometry-of-mathematical-taste"
MEMES = "memes-and-the-machinery-of-selection"
AGI = "how-to-build-conscious-agi"

BG, PANEL, SURFACE = "#07090d", "#0b0e14", "#10141c"
TEAL, AMBER, VIOLET, MINT = "#5eead4", "#fbb65e", "#a99cf5", "#b6f5d0"
INK, SOFT, MUTED, FAINT = "#f1f3f6", "#c3c9d4", "#8b93a3", "#2a313d"
WIDTH = 1200  # every canvas is 1200 units and 8 inches wide
MONO = "Consolas"

plt.rcParams.update({"font.family": "Segoe UI", "text.color": SOFT, "mathtext.fontset": "cm"})
FIGURES = []


# Canvas and light

def figure(slug: str, name: str):
    """Register a drawing function under the path it writes."""
    def register(draw):
        FIGURES.append((slug, name, draw))
        return draw
    return register


def stage(height: int):
    fig = plt.figure(figsize=(8, height / 150), facecolor=BG)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_xlim(0, WIDTH)
    ax.set_ylim(0, height)
    ax.axis("off")
    return fig, ax


def mix(first: str, second: str, share: float) -> tuple:
    return tuple(np.array(to_rgb(first)) * (1 - share) + np.array(to_rgb(second)) * share)


def ramp(*colors) -> LinearSegmentedColormap:
    return LinearSegmentedColormap.from_list("ramp", colors)


def soft(ax, x, y, rx, ry, color, alpha, z=0.5):
    """An ambient pool of light."""
    axis = np.linspace(-1, 1, 160)
    distance = axis[None, :] ** 2 + axis[:, None] ** 2
    image = np.zeros((160, 160, 4))
    image[..., :3] = to_rgb(color)
    image[..., 3] = alpha * np.clip(np.exp(-3.2 * distance) - np.exp(-3.2), 0, 1)
    ax.imshow(image, extent=(x - rx, x + rx, y - ry, y + ry), origin="lower", zorder=z, aspect="auto", interpolation="bilinear")


def vignette(ax, height, margin=70, z=40):
    """Fade the drawing into the page on all four sides."""
    x, y = np.meshgrid(np.linspace(0, WIDTH, 600), np.linspace(0, height, height // 2))
    edge = np.minimum(np.minimum(x, WIDTH - x), np.minimum(y, height - y))
    share = np.clip((edge - 8) / margin, 0, 1)
    image = np.zeros(x.shape + (4,))
    image[..., :3] = to_rgb(BG)
    image[..., 3] = 1 - share * share * (3 - 2 * share)
    ax.imshow(image, extent=(0, WIDTH, 0, height), origin="lower", zorder=z, aspect="auto", interpolation="bilinear")


def dots(ax, x, y, r, color, glow=1.0, z=6, alpha=1.0, edge=None):
    """Glowing points of radius r in canvas units."""
    x, y = np.atleast_1d(x), np.atleast_1d(y)
    size = lambda radius: (2 * np.asarray(radius) * 0.48) ** 2
    if glow:
        for scale in np.linspace(5.2, 1.25, 13):
            share = 0.012 + 0.05 * ((5.2 - scale) / 3.95) ** 2
            ax.scatter(x, y, s=size(np.asarray(r) * scale), color=color, alpha=share * glow * alpha, lw=0, zorder=z - 0.1)
    ax.scatter(x, y, s=size(r), color=color, alpha=alpha, lw=0 if edge is None else 0.9, edgecolors=edge, zorder=z)


def line(ax, x, y, color, lw=1.4, glow=1.0, z=4, alpha=1.0, dash=None):
    if glow:
        for scale, share in ((9, 0.014), (7.6, 0.016), (6.3, 0.02), (5, 0.026), (3.8, 0.034), (2.7, 0.05), (1.8, 0.09)):
            ax.plot(x, y, color=color, lw=lw * scale, alpha=share * glow * alpha, zorder=z - 0.1, solid_capstyle="round")
    ax.plot(x, y, color=color, lw=lw, alpha=alpha, zorder=z, solid_capstyle="round", solid_joinstyle="round", ls=dash or "-")


def segments(ax, pairs, color, lw=0.6, alpha=0.4, z=3):
    ax.add_collection(LineCollection(pairs, colors=color, linewidths=lw, alpha=alpha, zorder=z, capstyle="round"))


def head(ax, x, y, dx, dy, color, size=13, z=7, alpha=1.0):
    """An arrow head with its tip at x, y."""
    along = np.array([dx, dy]) / np.hypot(dx, dy)
    side = np.array([-along[1], along[0]])
    tip = np.array([x, y])
    back = tip - along * size
    ax.add_patch(Polygon([tip, back + side * size * 0.46, back + along * size * 0.22, back - side * size * 0.46], closed=True, color=color, alpha=alpha, lw=0, zorder=z))


def flow(ax, points, color, lw=1.8, glow=0.8, z=4, alpha=1.0, size=13, dash=None):
    """A curve that ends in an arrow head."""
    points = np.asarray(points, float)
    dx, dy = points[-1] - points[max(-6, -len(points))]
    reach = np.hypot(*(points - points[-1]).T)
    body = points[reach > size * 0.75]
    body = np.vstack([body, points[-1] - np.array([dx, dy]) / np.hypot(dx, dy) * size * 0.75])
    line(ax, body[:, 0], body[:, 1], color, lw, glow, z, alpha, dash)
    head(ax, *points[-1], dx, dy, color, size, z + 1, alpha)


def bezier(p0, p1, p2, p3, n=80):
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2, p3 = (np.array(p, float) for p in (p0, p1, p2, p3))
    return (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3


def arc(cx, cy, r, start, end, n=80):
    """Points on a circle, angles in degrees."""
    t = np.radians(np.linspace(start, end, n))
    return np.stack([cx + r * np.cos(t), cy + r * np.sin(t)], 1)


def text(ax, x, y, words, color=SOFT, size=13, z=20, **options):
    options = {"ha": "center", "va": "center"} | options
    ax.text(x, y, words, color=color, fontsize=size, zorder=z, **options)


def letter(ax, x, y, name):
    text(ax, x, y, name, INK, 15, weight="bold")


def plate(ax, x, y, r, color, z=5, fill=SURFACE, lw=1.5, glow=0.6, alpha=1.0):
    """A dark disc with a lit rim, which holds a glyph."""
    if glow:
        soft(ax, x, y, r * 1.9, r * 1.9, color, 0.22 * glow, z - 0.3)
    ax.add_patch(Circle((x, y), r, facecolor=fill, edgecolor=to_rgba(color, alpha), lw=lw, zorder=z))


# Glyphs

def hexes(cells) -> tuple:
    """Atoms and bonds of fused six-membered rings at axial cell positions."""
    atoms, bonds = {}, set()
    for q, r in cells:
        cx, cy = np.sqrt(3) * (q + r / 2), 1.5 * r
        ring = [(round(cx + np.sin(k * np.pi / 3), 3), round(cy + np.cos(k * np.pi / 3), 3)) for k in range(6)]
        index = [atoms.setdefault(min(atoms, key=lambda a: np.hypot(a[0] - p[0], a[1] - p[1]), default=p) if atoms and min(np.hypot(a[0] - p[0], a[1] - p[1]) for a in atoms) < 0.05 else p, len(atoms)) for p in ring]
        bonds |= {tuple(sorted((index[k], index[(k + 1) % 6]))) for k in range(6)}
    return np.array(list(atoms)), sorted(bonds)


def grow(atoms, bonds, tails):
    """Add a one-atom branch pointing away from the center at each listed atom.

    A listed atom that already has three bonds passes its branch to the farthest free atom.
    """
    center, atoms, bonds = atoms.mean(0), list(map(tuple, atoms)), list(bonds)
    rank = np.argsort([-np.hypot(*(np.array(a) - center)) for a in atoms])
    for index in tails:
        taken = [sum(k in bond for bond in bonds) for k in range(len(atoms))]
        if taken[index] > 2:
            free = [k for k in rank if taken[k] == 2 and not any(taken[b if a == k else a] > 2 and max(a, b) >= len(rank) for a, b in bonds if k in (a, b))]
            index = int(free[0])
        away = np.array(atoms[index]) - center
        atoms.append(tuple(np.array(atoms[index]) + away / np.hypot(*away)))
        bonds.append((index, len(atoms) - 1))
    return np.array(atoms), bonds


MOLECULES = {
    "pair": (np.array([(-0.5, 0), (0.5, 0)]), [(0, 1)], {0}),
    "water": (np.array([(0, 0.25), (-0.8, -0.35), (0.8, -0.35)]), [(0, 1), (0, 2)], {0}),
    "chain": (np.array([(-1.5, -0.3), (-0.5, 0.3), (0.5, -0.3), (1.5, 0.3)]), [(0, 1), (1, 2), (2, 3)], {0}),
    "ring": (*grow(*hexes([(0, 0)]), [0, 2]), {6}),
    "fused": (*grow(*hexes([(0, 0), (1, 0)]), [3, 7]), {1, 10}),
    "complex": (*grow(*hexes([(0, 0), (1, 0), (0, 1), (-1, 1)]), [2, 8, 12, 14]), {1, 6, 10, 17, 19}),
    "sheet": (*hexes([(0, 0), (1, 0), (0, 1), (-1, 1), (1, -1), (-1, 0), (0, -1)]), {2, 8, 13, 19}),
}


def molecule(ax, x, y, s, kind, color, alpha=1.0, turn=0.0, z=6, lw=1.3):
    atoms, bonds, hetero = MOLECULES[kind]
    atoms = atoms - atoms.mean(0)
    c, q = np.cos(np.radians(turn)), np.sin(np.radians(turn))
    p = atoms @ np.array([[c, q], [-q, c]]) * s + (x, y)
    segments(ax, [(p[a], p[b]) for a, b in bonds], color, lw, 0.85 * alpha, z)
    plain = [k for k in range(len(p)) if k not in hetero]
    size = (2 * s * 0.27 * 0.48) ** 2
    ax.scatter(*p[plain].T, s=size, facecolors=mix(BG, color, 0.22), edgecolors=to_rgba(color, alpha), lw=lw * 0.8, zorder=z + 0.1, alpha=alpha)
    ax.scatter(*p[sorted(hetero)].T, s=size * 1.35, color=color, lw=0, zorder=z + 0.1, alpha=alpha)


def meme(ax, x, y, s, mood, color, alpha=1.0, z=8, lw=1.4):
    """A speech bubble with a face. The mood is 1 for a grin, 0 for flat, and -1 for a frown."""
    rim, fill = to_rgba(color, alpha), mix(BG, color, 0.2 * alpha + 0.04)
    ax.add_patch(Polygon([(x - s * 0.55, y - s * 0.5), (x - s * 0.62, y - s * 1.12), (x + s * 0.02, y - s * 0.6)], closed=True, facecolor=fill, edgecolor=rim, lw=lw, zorder=z, joinstyle="round"))
    ax.add_patch(FancyBboxPatch((x - s * 0.75, y - s * 0.45), s * 1.5, s * 1.05, boxstyle=f"round,pad={s * 0.18},rounding_size={s * 0.38}", facecolor=fill, edgecolor=rim, lw=lw, zorder=z + 0.1))
    ax.scatter([x - s * 0.36, x + s * 0.36], [y + s * 0.34] * 2, s=(s * 0.2) ** 2, color=color, alpha=alpha, lw=0, zorder=z + 0.2)
    if mood > 0:
        ax.add_patch(Wedge((x, y + s * 0.06), s * 0.42, 180, 360, color=color, alpha=alpha, lw=0, zorder=z + 0.2))
    elif mood == 0:
        ax.plot([x - s * 0.34, x + s * 0.34], [y - s * 0.12] * 2, color=color, alpha=alpha, lw=lw * 1.1, zorder=z + 0.2)
    else:
        ax.add_patch(Arc((x, y - s * 0.34), s * 0.8, s * 0.6, theta1=25, theta2=155, color=color, alpha=alpha, lw=lw * 1.1, zorder=z + 0.2))


def person(ax, x, y, s, color, alpha=1.0, z=6):
    ax.add_patch(Circle((x, y), s, facecolor=SURFACE, edgecolor=to_rgba(color, alpha), lw=1.2, zorder=z))
    ax.add_patch(Circle((x, y + s * 0.26), s * 0.29, color=color, alpha=alpha, lw=0, zorder=z + 0.1))
    ax.add_patch(Wedge((x, y - s * 0.62), s * 0.54, 0, 180, color=color, alpha=alpha, lw=0, zorder=z + 0.1))


def helix(ax, x, y, w, h, color, second, z=7, lw=1.8, turns=1.5):
    t = np.linspace(0, 1, 160)
    phase = 2 * np.pi * turns * t
    for k in np.linspace(0.04, 0.96, 13):
        reach = w / 2 * np.sin(2 * np.pi * turns * k)
        ax.plot([x - reach, x + reach], [y - h / 2 + h * k] * 2, color=MUTED, lw=lw * 0.6, alpha=0.75, zorder=z)
    ax.plot(x + w / 2 * np.sin(phase), y - h / 2 + h * t, color=color, lw=lw, zorder=z + 0.1, solid_capstyle="round")
    ax.plot(x - w / 2 * np.sin(phase), y - h / 2 + h * t, color=second, lw=lw, zorder=z + 0.1, solid_capstyle="round")


def net(ax, x, y, w, h, layers, color, z=7, r=3.2, lw=0.6, alpha=1.0, down=False):
    """A small fully connected network."""
    columns = []
    for k, count in enumerate(layers):
        across = np.linspace(-w / 2, w / 2, len(layers))[k]
        along = np.linspace(-h / 2, h / 2, count) if count > 1 else np.zeros(1)
        columns.append([(x + b, y - a) if down else (x + a, y + b) for a, b in ((across, value) for value in along)])
    segments(ax, [(p, q) for a, b in zip(columns, columns[1:]) for p in a for q in b], color, lw, 0.5 * alpha, z)
    points = np.array([p for column in columns for p in column])
    dots(ax, points[:, 0], points[:, 1], r, color, 0.35, z + 0.2, alpha)


def spiral(rng, count, arms=2, twist=3.4, spread=0.24):
    """Points of a face-on spiral galaxy with unit radius, and their distance from the center."""
    radius = rng.exponential(0.34, count)
    radius = np.where(radius > 1.05, rng.uniform(0.1, 1.0, count) ** 0.8, radius)
    angle = rng.integers(0, arms, count) * 2 * np.pi / arms + twist * np.sqrt(radius) + rng.normal(0, spread, count) / (0.35 + radius)
    return np.stack([radius * np.cos(angle), radius * np.sin(angle)], 1), radius


def galaxy(ax, x, y, size, color, rng, tilt=0.45, turn=20, count=5200, z=6, core="#fff2dc", alpha=1.0, inside=None):
    points, radius = spiral(rng, count)
    points[:, 1] *= tilt
    c, s = np.cos(np.radians(turn)), np.sin(np.radians(turn))
    p = points @ np.array([[c, s], [-s, c]]) * size + (x, y)
    warm = np.exp(-radius / 0.22)[:, None]
    colors = np.array(to_rgb(color)) * (1 - warm) + np.array(to_rgb(core)) * warm
    keep = np.ones(len(p), bool) if inside is None else np.hypot(p[:, 0] - x, p[:, 1] - y) < inside
    strength = np.clip(rng.uniform(0.08, 0.75, count) * alpha, 0, 1)
    ax.scatter(*p[keep].T, s=(rng.exponential(0.55, count) + 0.12)[keep] * size / 130, c=np.column_stack([colors, strength])[keep], lw=0, zorder=z)
    soft(ax, x, y, size * 0.75, size * 0.6, color, 0.3 * alpha, z - 0.2)
    soft(ax, x, y, size * 0.26, size * 0.2, core, 0.85 * alpha, z + 0.1)


def black_hole(ax, x, y, r, color=AMBER, z=9, tilt=0.34):
    soft(ax, x, y, r * 3.6, r * 3.0, color, 0.42, z - 0.4)
    disc = [(scale, 0.95 * np.exp(-((scale - 1.42) / 0.36) ** 2), mix("#fff0d2", color, min(1, (scale - 1.3) / 0.35))) for scale in np.linspace(1.3, 2.25, 12)]
    for scale, share, tone in disc:
        ax.add_patch(Ellipse((x, y), 2 * r * scale, 2 * r * scale * tilt, facecolor="none", edgecolor=to_rgba(tone, share), lw=max(0.3, r * 0.036), zorder=z - 0.1))
    ax.add_patch(Circle((x, y), r, facecolor="#010203", edgecolor=mix(color, INK, 0.55), lw=max(0.7, r * 0.06), zorder=z))
    front = np.radians(np.linspace(180, 360, 60))
    for scale, share, tone in disc:
        ax.plot(x + r * scale * np.cos(front), y + r * scale * tilt * np.sin(front), color=tone, alpha=share, lw=max(0.3, r * 0.036), zorder=z + 0.1, solid_capstyle="butt")


def eye(ax, x, y, w, h, color, z=9, lw=2.0, pupil=BG):
    t = np.linspace(-1, 1, 80)
    lid = h / 2 * (1 - t * t) ** 0.9
    ax.fill_between(x + w / 2 * t, y - lid, y + lid, color=BG, zorder=z + 0.05, lw=0)
    line(ax, x + w / 2 * t, y + lid, color, lw, 0.8, z + 0.1)
    line(ax, x + w / 2 * t, y - lid, color, lw, 0.8, z + 0.1)
    dots(ax, x, y, h * 0.34, color, 0, z + 0.2)
    dots(ax, x, y, h * 0.15, pupil, 0, z + 0.3)


def sound(ax, x, y, w, h, color, z=9, lw=2.2):
    bars = np.array([0.25, 0.55, 0.95, 0.5, 0.8, 0.4, 0.2])
    for offset, bar in zip(np.linspace(-w / 2, w / 2, len(bars)), bars):
        ax.plot([x + offset] * 2, [y - h * bar / 2, y + h * bar / 2], color=color, lw=lw, solid_capstyle="round", zorder=z)


def terrain(ax, height, base, span, depth, lift, shade, rows=70, center=600, z=2, glow_line=None):
    """Ridge lines of a surface, far rows first, so near rows hide what is behind them.

    `height` maps (u, v) in [0, 1] to a height near [0, 1]. Returns the function that places a
    surface point on the canvas.
    """
    def place(u, v, above=0.0):
        u, v = np.asarray(u, float), np.asarray(v, float)
        narrow = 1 - 0.42 * v
        return center + (u - 0.5) * span * narrow, base + depth * v * (1.22 - 0.22 * v) + (lift * height(u, v) + above) * (1 - 0.35 * v)

    u = np.linspace(0, 1, 420)
    for k, v in enumerate(np.linspace(1, 0, rows)):
        x, y = place(u, np.full_like(u, v))
        level = np.clip(height(u, np.full_like(u, v)), 0, 1)
        order = z + k / rows
        ax.fill_between(x, y, y - lift * 1.2 - 40, color=BG, lw=0, zorder=order)
        ax.fill_between(x, y, y - 26, color=shade(0.5), alpha=0.035, lw=0, zorder=order)
        points = np.stack([x, y], 1)
        colors = shade(level)[:-1]
        colors[:, 3] = (0.22 + 0.7 * level[:-1]) * (0.35 + 0.65 * (1 - v)) * np.clip(np.minimum(u[:-1], 1 - u[:-1]) * 9, 0, 1)
        ax.add_collection(LineCollection(np.stack([points[:-1], points[1:]], 1), colors=colors, linewidths=0.55 + 0.6 * (1 - v), zorder=order + 0.005))
    return place


def bumps(peaks):
    """A sum of Gaussian hills given as (u, v, width, height)."""
    def height(u, v):
        ripple = 0.022 * np.sin(23 * u + 5 * v) * np.cos(17 * v - 6 * u) + 0.015 * np.sin(51 * u - 31 * v)
        return 0.05 + ripple + sum(h * np.exp(-((u - a) ** 2 + (0.62 * (v - b)) ** 2) / (2 * w * w)) for a, b, w, h in peaks)
    return height


def axes_panel(fig, box, xlabel, ylabel):
    """Axes for a data plot in the page's colors."""
    ax = fig.add_axes(box, facecolor=PANEL)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color("#3a4250")
    ax.tick_params(colors=MUTED, labelsize=11.5, length=0, pad=7)
    ax.grid(color="#ffffff", alpha=0.055, lw=0.8)
    ax.set_axisbelow(True)
    ax.set_xlabel(xlabel, color=SOFT, fontsize=13, labelpad=8)
    ax.set_ylabel(ylabel, color=SOFT, fontsize=13, labelpad=9)
    return ax


# We Are Moving Too Goddamn Fast

@figure(FAST, "idle_gpu")
def idle_gpu():
    """An idle data center aisle with one hot machine at the end of it."""
    height, rng = 675, np.random.default_rng(7)
    fig, ax = stage(height)
    end, focal, wall, floor, roof = 3.6, 620.0, 1.72, -1.0, 1.36
    spot = lambda x, y, z: (600 + focal * x / z, 322 + focal * y / z)
    heat = lambda z: float(np.exp(-(end - z) / 0.42))

    for z0 in np.arange(0.9, end, 0.27):  # floor tiles and the lamps over the aisle
        (xa, ya), (xb, yb) = spot(-wall, floor, z0), spot(wall, floor, z0)
        ax.plot([xa, xb], [ya, yb], color=mix(TEAL, AMBER, min(1, heat(z0) * 2)), alpha=0.10 + 0.3 * heat(z0), lw=0.9, zorder=2)
        a, b, c, d = spot(-0.16, roof, z0), spot(0.16, roof, z0), spot(0.16, roof, z0 + 0.17), spot(-0.16, roof, z0 + 0.17)
        ax.add_patch(Polygon([a, b, c, d], closed=True, color=TEAL, alpha=0.22, lw=0, zorder=2))
    for x0 in np.linspace(-wall, wall, 9):
        a, b = spot(x0, floor, 0.9), spot(x0, floor, end)
        ax.plot([a[0], b[0]], [a[1], b[1]], color=TEAL, alpha=0.11, lw=0.9, zorder=2)

    for side in (-1, 1):
        for z0 in np.arange(1.06, end - 0.05, 0.42):
            z1, warm = min(z0 + 0.385, end), heat(z0 + 0.2)
            corners = [spot(side * wall, floor, z0), spot(side * wall, floor, z1), spot(side * wall, roof - 0.1, z1), spot(side * wall, roof - 0.1, z0)]
            ax.add_patch(Polygon(corners, closed=True, facecolor=mix(SURFACE, AMBER, 0.20 * warm), edgecolor=mix("#263140", AMBER, 0.6 * warm), lw=1.1, zorder=3))
            shelves, lamps, tints = [], [], []
            for y0 in np.linspace(floor + 0.09, roof - 0.19, 25):
                a, b = spot(side * wall, y0, z0 + 0.03), spot(side * wall, y0, z1 - 0.03)
                shelves.append((a, b))
                for z2 in rng.uniform(z0 + 0.05, z1 - 0.05, 4):
                    lamps.append((*spot(side * wall, y0 + 0.025, z2), 3.0 / z2))
                    tints.append(rng.random() < 0.9 * warm)
            segments(ax, shelves, mix("#3b4a5c", AMBER, 0.5 * warm), 0.8, 0.55, 3.2)
            lamps, tints = np.array(lamps), np.array(tints)
            for chosen, color in ((~tints, TEAL), (tints, AMBER)):
                if chosen.any():
                    dots(ax, lamps[chosen, 0], lamps[chosen, 1], lamps[chosen, 2], color, 0.7, 3.6, 0.8)

    soft(ax, 600, 330, 520, 420, AMBER, 0.30, 3.8)
    left, bottom = spot(-0.86, floor, end)
    right, top = spot(0.86, roof - 0.04, end)
    for k in range(26):  # the glow it throws on the floor
        z0, z1 = end - 0.09 * k, end - 0.09 * (k + 1)
        if z1 > 0.95:
            ax.add_patch(Polygon([spot(-0.86, floor, z0), spot(0.86, floor, z0), spot(0.86, floor, z1), spot(-0.86, floor, z1)], closed=True, color=AMBER, alpha=0.30 * np.exp(-k / 5), lw=0, zorder=3.9))

    gradient = np.linspace(0, 1, 200)[:, None] * np.ones((1, 2))
    ax.imshow(gradient, extent=(left, right, bottom, top), origin="lower", aspect="auto", zorder=5, cmap=ramp("#5a3208", "#8f5416", "#5a3208"))
    segments(ax, [((left + 6, y0), (right - 6, y0)) for y0 in np.linspace(bottom + 8, top - 8, 46)], BG, 0.8, 0.28, 5.1)
    ax.add_patch(Rectangle((left, bottom), right - left, top - bottom, facecolor="none", edgecolor=AMBER, lw=1.6, zorder=5.2))
    layers = [3, 5, 6, 4]
    middle = (bottom + top) / 2
    rows = [(top - 26 - 38 * k, n) for k, n in enumerate(layers)] + [(bottom + 26 + 38 * k, n) for k, n in enumerate(layers)][::-1]
    nodes = [[(x0, y0) for x0 in np.linspace(left + 32, right - 32, n)] for y0, n in rows]
    segments(ax, [(p, q) for a, b in zip(nodes, nodes[1:]) for p in a for q in b], "#ffd9a0", 0.55, 0.34, 5.4)
    points = np.array([p for row in nodes for p in row])
    dots(ax, points[:, 0], points[:, 1], 5.2, "#ffe9c4", 1.0, 6)
    eye(ax, 600, middle, 236, 84, "#fff0d2", 7, 2.4, "#3a1d02")

    for side in (-1, 1):  # what leaks out of the machine and into its neighbors
        for _ in range(11):
            y0, z0 = rng.uniform(floor + 0.35, roof - 0.45), end
            path = [(side * 0.86, y0, end), (side * 1.25, y0 + rng.normal(0, 0.05), end)]
            while z0 > rng.uniform(1.75, 2.9):
                path.append((side * wall, y0, z0))
                z0 -= rng.uniform(0.10, 0.22)
                y0 = float(np.clip(y0 + rng.normal(0, 0.12), floor + 0.1, roof - 0.42))
            trail = np.array([spot(*p) for p in path])
            fade = np.linspace(1, 0.35, len(trail))
            for a, b, share in zip(trail, trail[1:], fade):
                line(ax, [a[0], b[0]], [a[1], b[1]], AMBER, 1.1, 0.7, 6.2, share * 0.9)
            dots(ax, trail[1:, 0], trail[1:, 1], np.linspace(2.4, 4.2, len(trail) - 1), AMBER, 0.9, 6.4, 0.95)

    vignette(ax, height, 95)
    for x0, y0, sx, sy in ((left, top, 1, -1), (right, top, -1, -1), (left, bottom, 1, 1), (right, bottom, -1, 1)):
        x1, y1 = x0 - sx * 15, y0 - sy * 15
        ax.plot([x1 + sx * 30, x1, x1], [y1, y1, y1 + sy * 30], color=INK, lw=2, zorder=42)
    text(ax, 512, 92, "0% util", INK, 19, 42, family=MONO)
    text(ax, 686, 92, "90 °C", AMBER, 19, 42, family=MONO, weight="bold")
    for x0 in (330, 870):
        text(ax, x0, 612, "30 °C", TEAL, 15, 42, family=MONO)
    return fig


@figure(FAST, "credit_assignment")
def credit_assignment():
    """A prompt by answer similarity matrix, its collapse, and the few tokens that keep a gradient."""
    fig, ax = stage(650)
    ax.set_ylim(-22, 628)
    rng = np.random.default_rng(11)
    rows, columns, cell, left, top = 9, 30, 31, 190, 584
    grid = gaussian_filter(rng.random((rows, columns)), 0.55)
    grid = 0.34 * (grid - grid.min()) / np.ptp(grid)
    for r, c, strength in ((1, 4, 0.95), (2, 5, 0.75), (3, 12, 1.0), (4, 13, 0.8), (6, 21, 0.9), (7, 22, 1.0), (5, 21, 0.6), (8, 27, 0.7), (2, 12, 0.55)):
        grid[r, c] = strength
    shade = ramp("#0d141b", "#16404a", "#2f9c90", TEAL, "#e4fffa")
    soft(ax, 650, 440, 640, 300, TEAL, 0.10)
    for r in range(rows):
        for c in range(columns):
            ax.add_patch(FancyBboxPatch((left + c * cell + 2.5, top - (r + 1) * cell + 2.5), cell - 5, cell - 5, boxstyle="round,pad=0,rounding_size=5", facecolor=shade(grid[r, c]), lw=0, zorder=4))
        ax.add_patch(FancyBboxPatch((left - 44, top - (r + 1) * cell + 5), 30, cell - 10, boxstyle="round,pad=0,rounding_size=7", facecolor=mix(BG, VIOLET, 0.38), edgecolor=VIOLET, lw=1, zorder=4))
    text(ax, left - 74, top - rows * cell / 2, "prompt", VIOLET, 15, rotation=90)
    score = grid.max(0) ** 2 + 0.25 * grid.mean(0)
    keep = np.exp(9 * score / score.max())
    keep /= keep.max()
    vector_y, bar_y, token_y = 236, 118, 62
    for c in range(columns):
        x = left + c * cell
        lit = keep[c] > 0.2
        segments(ax, [((x + cell / 2, top - rows * cell - 4), (x + cell / 2, vector_y + 32))], TEAL, 0.9, 0.15 + 0.5 * score[c] / score.max(), 3)
        ax.add_patch(FancyBboxPatch((x + 2.5, vector_y), cell - 5, cell - 5, boxstyle="round,pad=0,rounding_size=5", facecolor=shade(score[c] / score.max()), lw=0, zorder=4))
        tall = 3 + 84 * keep[c]
        ax.add_patch(FancyBboxPatch((x + 8, bar_y), cell - 16, tall, boxstyle="round,pad=0,rounding_size=2", facecolor=AMBER if lit else "#3a4250", lw=0, zorder=4))
        ax.add_patch(FancyBboxPatch((x + 2.5, token_y), cell - 5, 22, boxstyle="round,pad=0,rounding_size=7", facecolor=mix(BG, AMBER, 0.75) if lit else SURFACE, edgecolor=AMBER if lit else "#323a47", lw=1, zorder=4))
        if lit:
            soft(ax, x + cell / 2, bar_y + tall / 2, 46, 80, AMBER, 0.4, 3)
            flow(ax, np.linspace((x + cell / 2, 14), (x + cell / 2, token_y - 5), 12), AMBER, 2.0, 0.8, 5, size=13)
    text(ax, left - 30, vector_y + 13, "compact", SOFT, 14, ha="right")
    text(ax, left - 30, bar_y + 30, "softmax", SOFT, 14, ha="right")
    text(ax, left - 30, token_y + 11, "answer", AMBER, 15, ha="right")
    text(ax, left - 30, 26, r"$\nabla$", AMBER, 18, ha="right")
    return fig


# The Geometry of Mathematical Taste

@figure(TASTE, "theorem_landscape")
def theorem_landscape():
    """Two routes over a landscape of theorems, and the directions a prover could follow."""
    fig, ax = stage(675)
    rng = np.random.default_rng(3)
    sky = np.stack([rng.uniform(0, 1200, 260), rng.uniform(330, 675, 260)], 1)
    clear = ~((sky[:, 0] < 515) & (sky[:, 1] > 405)) & ~((np.abs(sky[:, 0] - 885) < 75) & (np.abs(sky[:, 1] - 512) < 26))
    ax.scatter(*sky[clear].T, s=rng.exponential(0.9, 260)[clear], color=INK, alpha=0.35, lw=0, zorder=0.6)
    height = bumps([(0.70, 0.60, 0.075, 0.98), (0.83, 0.50, 0.055, 0.50), (0.56, 0.86, 0.06, 0.55), (0.33, 0.72, 0.09, 0.52), (0.16, 0.50, 0.07, 0.40), (0.45, 0.42, 0.055, 0.28), (0.92, 0.82, 0.07, 0.42), (0.10, 0.90, 0.06, 0.35), (0.62, 0.16, 0.06, 0.16)])
    soft(ax, 790, 470, 330, 300, TEAL, 0.24)
    place = terrain(ax, height, 62, 1330, 285, 285, ramp("#1b2b38", "#22535b", "#3db5a6", TEAL, "#eafffb"), rows=78)
    start, goal = (0.27, 0.10), (0.70, 0.60)

    t = np.linspace(0, 1, 90)
    u, v = start[0] + (goal[0] - start[0]) * t + 0.05 * np.sin(np.pi * t), start[1] + (goal[1] - start[1]) * t - 0.10 * np.sin(np.pi * t)
    x, y = place(u, v, 3)
    line(ax, x, y, TEAL, 2.6, 1.3, 10)
    walk = [np.array(start)]
    target = np.array(goal)
    while np.hypot(*(target - walk[-1])) > 0.05 and len(walk) < 150:
        pull = (target - walk[-1]) / np.hypot(*(target - walk[-1]))
        drift = 0.011 * pull + rng.normal(0, 0.030, 2) + (np.array([-0.006, 0.012]) if len(walk) < 55 else 0)
        walk.append(np.clip(walk[-1] + drift, 0.05, 0.93))
    walk = np.array(walk + [target])
    x, y = place(walk[:, 0], walk[:, 1], 2)
    line(ax, x, y, AMBER, 0.9, 0.5, 9, 0.75)
    dots(ax, x[1:-1], y[1:-1], 2.3, AMBER, 0.6, 9.2, 0.9)

    x0, y0 = place(*start, 4)
    x1, y1 = place(*goal, 4)
    dots(ax, x0, y0, 9, INK, 1.2, 12)
    soft(ax, x1, y1, 120, 110, "#eafffb", 0.55, 11)
    dots(ax, x1, y1, 10, "#ffffff", 1.6, 12)
    text(ax, x0 - 20, y0 - 24, "axioms", INK, 15)
    text(ax, x1 + 22, y1 + 26, "theorem", INK, 15, ha="left")
    vignette(ax, 675, 60, 13)

    cx, cy = 176, 470
    for angle, reach, name, color in ((160, 74, "valid", MUTED), (112, 96, "novel", VIOLET), (66, 112, "interesting", AMBER), (24, 122, "compressible", MINT), (-18, 128, "understandable", TEAL)):
        a = np.radians(angle)
        tip = (cx + reach * np.cos(a), cy + reach * np.sin(a))
        flow(ax, np.linspace((cx, cy), tip, 20), color, 2.1, 0.8, 15, size=13)
        text(ax, tip[0] + 10 * np.cos(a), tip[1] + 14 * np.sin(a), name, color, 13.5, ha="right" if angle > 130 else "center" if angle > 90 else "left", va="bottom" if 90 < angle < 130 else "center")
    dots(ax, cx, cy, 5.5, INK, 1.0, 17)
    return fig


@figure(TASTE, "proof_compression")
def proof_compression():
    """The same theorem as a verified tangle of steps and as a small symmetric object."""
    fig, ax = stage(560)
    rng = np.random.default_rng(19)
    soft(ax, 300, 290, 380, 300, AMBER, 0.12)
    soft(ax, 925, 290, 340, 330, TEAL, 0.20)
    layers, points = 17, []
    for k, share in enumerate(np.linspace(0, 1, layers)):
        count = int(4 + 38 * np.sin(np.pi * share) ** 0.8)
        spread = 20 + 205 * np.sin(np.pi * share) ** 0.7
        points.append(np.stack([72 + 440 * share + rng.normal(0, 7, count), 290 + rng.uniform(-spread, spread, count)], 1))
    points[-1] = np.array([(530.0, 290.0)])
    edges, strong = [], []
    for k in range(1, layers):
        pool = np.concatenate(points[max(0, k - 4):k])
        for p in points[k]:
            for q in pool[rng.choice(len(pool), min(len(pool), 40 if k == layers - 1 else rng.integers(2, 5)), replace=False)]:
                (strong if rng.random() < 0.10 else edges).append((q, p))
    segments(ax, edges, "#c98f4a", 0.45, 0.30, 3)
    segments(ax, strong, AMBER, 0.8, 0.65, 3.1)
    every = np.concatenate(points[:-1])
    dots(ax, every[:, 0], every[:, 1], rng.uniform(1.6, 3.4, len(every)), AMBER, 0.35, 4, 0.9)
    plate(ax, 548, 290, 25, TEAL, 6, mix(BG, TEAL, 0.25), 2.0, 1.2)
    ax.plot([537, 545, 560], [290, 281, 300], color=INK, lw=3, zorder=7, solid_capstyle="round", solid_joinstyle="round")

    flow(ax, np.linspace((612, 290), (694, 290), 30), INK, 2.4, 0.7, 6, size=17)

    cx, cy, r = 938, 290, 205
    count = 12
    ring = arc(cx, cy, r, 90, 90 - 360 * (count - 1) / count, count)
    for step, color, lw, share in ((5, TEAL, 1.5, 0.95), (4, MINT, 0.9, 0.5), (3, AMBER, 1.1, 0.75), (1, TEAL, 1.0, 0.5)):
        for k in range(count):
            a, b = ring[k], ring[(k + step) % count]
            line(ax, [a[0], b[0]], [a[1], b[1]], color, lw, 0.45, 4, share)
    for scale in (0.262, 0.5, 0.7072):
        circle = arc(cx, cy, r * scale, 0, 360, 240)
        ax.plot(*circle.T, color=INK, lw=0.7, alpha=0.32, zorder=4.2)
    dots(ax, ring[:, 0], ring[:, 1], 8, INK, 1.0, 6)
    dots(ax, cx, cy, 6, TEAL, 1.2, 6)
    letter(ax, 40, 528, "A")
    letter(ax, 700, 528, "B")
    return fig


# Memes and the Machinery of Selection

@figure(MEMES, "selection_scales")
def selection_scales():
    """One loop of variation, selection, and memory in five substrates."""
    fig, ax = stage(500)
    ax.set_ylim(44, 544)
    rng = np.random.default_rng(5)
    names = (("Chemistry", SOFT), ("Biology", TEAL), ("Minds", MINT), ("Culture", AMBER), ("Cosmos", VIOLET))
    centers, cy, r, small = np.linspace(128, 1072, 5), 345, 84, 31

    def token(kind, x, y, s, form, color, alpha=1.0):
        """One member of a substrate's population. The form is 0, 1, or 2."""
        if kind == 0:
            molecule(ax, x, y, s * 0.42, ("ring", "chain", "water")[form], color, alpha, z=9, lw=0.9)
        elif kind == 1:
            t = np.linspace(-1, 1, 40)
            ax.plot(x + s * 0.8 * t, y + s * 0.42 * np.sin(np.pi * t * (1, 2, 0.5)[form]), color=color, alpha=alpha, lw=1.7, zorder=9, solid_capstyle="round")
        elif kind == 2:
            nodes = np.array([[(0, 0.7), (-0.7, -0.4), (0.7, -0.4)], [(-0.7, 0), (0, 0), (0.7, 0)], [(-0.6, 0.5), (0.6, 0.5), (0, -0.6)]][form]) * s * 0.75 + (x, y)
            segments(ax, [(nodes[0], nodes[1]), (nodes[1], nodes[2])] + ([(nodes[0], nodes[2])] if form == 0 else []), color, 1.0, alpha, 9)
            dots(ax, nodes[:, 0], nodes[:, 1], s * 0.24, color, 0, 9.1, alpha)
        elif kind == 3:
            meme(ax, x, y, s * 0.62, (1, 0, -1)[form], color, alpha, 9, 0.9)
        else:
            ax.add_patch(Circle((x, y), s * 0.68, facecolor=mix(BG, color, 0.25 * alpha), edgecolor=to_rgba(color, alpha), lw=0.9, zorder=9))
            spots = [[(-0.3, 0.2), (0.3, 0.2), (0, -0.3)], [(0, 0)], [(-0.25, 0), (0.25, 0)]][form]
            for a, b in spots:
                ax.add_patch(Circle((x + a * s, y + b * s), s * 0.14, color=INK, alpha=alpha, lw=0, zorder=9.1))

    for kind, ((name, color), cx) in enumerate(zip(names, centers)):
        soft(ax, cx, cy, 175, 175, color, 0.16)
        spots = [(cx + (r + 4) * np.cos(np.radians(a)), cy + (r + 4) * np.sin(np.radians(a))) for a in (90, -30, 210)]
        for a, b in ((63, -2), (-57, -122), (-177, -242)):
            flow(ax, arc(cx, cy, r + 4, a, b), color, 1.9, 0.6, 5, size=11, dash=(0, (3, 2)) if kind == 4 else None)
        for x, y in spots:
            plate(ax, x, y, small, color, 7, PANEL, 1.4, 0.3)
        (x, y), s = spots[0], 11.5
        for form, (a, b) in enumerate(((0, 13), (-13, -9), (13, -9))):
            token(kind, x + a, y + b, s, form, color)
        x, y = spots[1]
        token(kind, x - 11, y + 13, s * 0.9, 1, color, 0.33)
        token(kind, x + 11, y + 13, s * 0.9, 2, color, 0.33)
        segments(ax, [((x - 24, y), (x - 8, y)), ((x + 8, y), (x + 24, y))], INK, 1.8, 0.95, 9.5)
        token(kind, x, y - 14, s, 0, color)
        x, y = spots[2]
        for a in (-11, 11):
            for b in (-11, 11):
                token(kind, x + a, y + b, s * 0.82, 0, color)
        if kind == 0:
            molecule(ax, cx, cy, 15, "fused", INK, 1, 30, 8, 1.5)
        elif kind == 1:
            helix(ax, cx, cy, 34, 92, TEAL, INK, 8, 2.2)
        elif kind == 2:
            net(ax, cx, cy, 74, 60, (3, 4, 2), MINT, 8, 4.2, 0.7)
        elif kind == 3:
            meme(ax, cx, cy + 3, 27, 1, AMBER, z=8, lw=1.8)
        else:
            galaxy(ax, cx, cy, 52, VIOLET, rng, 0.62, 22, 2600, 8)
        text(ax, cx, 204, name, color, 17, weight="bold")

    base = np.concatenate([bezier((centers[3], 176), (centers[3], 130), (centers[3], 92), (centers[3] - 50, 92)), [(centers[1] + 60, 92)]])
    line(ax, base[:, 0], base[:, 1], VIOLET, 2.0, 0.7, 5)
    for k in (0, 1):
        start = centers[k] + 50
        if k == 0:
            line(ax, [centers[1] + 60, start], [92, 92], VIOLET, 2.0, 0.7, 5)
        flow(ax, bezier((start, 92), (centers[k], 92), (centers[k], 118), (centers[k], 176)), VIOLET, 2.0, 0.7, 5, size=14)
    ax.add_patch(FancyBboxPatch((centers[2] - 62, 72), 124, 40, boxstyle="round,pad=0,rounding_size=20", facecolor=mix(BG, VIOLET, 0.16), edgecolor=VIOLET, lw=1.3, zorder=8))
    text(ax, centers[2], 91, "reshape", INK, 15)
    for cx in centers:
        text(ax, cx, cy + 133, "variation", MUTED, 11)
        text(ax, cx + 74, cy - 93, "selection", MUTED, 10)
        text(ax, cx - 76, cy - 93, "memory", MUTED, 10)
    return fig


@figure(MEMES, "meme_spread")
def meme_spread():
    """A joke that copies and mutates across minds until attention lets one version through."""
    fig, ax = stage(640)
    rng = np.random.default_rng(23)
    soft(ax, 330, 330, 420, 330, AMBER, 0.12)
    soft(ax, 962, 420, 226, 215, TEAL, 0.24)
    gate = 668
    points = [(178.0, 330.0)]
    while len(points) < 34:
        p = rng.uniform((225, 70), (610, 580))
        if min(np.hypot(p[0] - a, p[1] - b) for a, b in points) > 62:
            points.append(tuple(p))
    points = np.array(points)
    tree = cKDTree(points)
    pairs = sorted({tuple(sorted((a, int(b)))) for a in range(len(points)) for b in tree.query(points[a], 4)[1][1:]})
    segments(ax, [(points[a], points[b]) for a, b in pairs], "#4a5566", 1.0, 0.7, 3)
    parent, frontier, linked = {0: None}, [0], {k: set() for k in range(len(points))}
    for a, b in pairs:
        linked[a].add(b)
        linked[b].add(a)
    while frontier:
        k = frontier.pop(0)
        for q in sorted(linked[k]):
            if q not in parent:
                parent[q] = k
                frontier.append(q)
    mood = {0: 0}
    for k in list(parent)[1:]:
        mood[k] = int(rng.choice([1, 0, -1])) if rng.random() < 0.42 else mood[parent[k]]
        if points[k][0] > 470 and points[k][1] > 385:
            mood[k] = 1
        elif points[k][0] > 520 and points[k][1] < 262:
            mood[k] = -1
        a, b = points[parent[k]], points[k]
        color = {1: TEAL, 0: AMBER, -1: VIOLET}[mood[k]]
        line(ax, [a[0], b[0]], [a[1], b[1]], color, 1.3, 0.5, 4, 0.85)
    for k, (x, y) in enumerate(points[1:], 1):
        color = {1: TEAL, 0: AMBER, -1: VIOLET}[mood.get(k, 0)]
        person(ax, x, y, 17, color)
        if k % 2:
            meme(ax, x + 20, y + 21, 9.5, mood.get(k, 0), color, 1, 8, 1.0)
    person(ax, 178, 330, 20, AMBER)
    meme(ax, 92, 344, 36, 0, AMBER, lw=2)
    line(ax, [134, 157], [336, 332], AMBER, 1.6, 0.6, 4)

    t = np.linspace(-1, 1, 120)
    lens = 34 * (1 - t * t)
    ax.fill_betweenx(330 + 262 * t, gate - lens, gate + lens, color=INK, alpha=0.055, lw=0, zorder=5)
    for side in (-1, 1):
        line(ax, gate + side * lens, 330 + 262 * t, INK, 1.4, 0.6, 5, 0.75)
    eye(ax, gate, 330, 92, 46, INK, 9, 1.7)
    for k, (x, y) in enumerate(points):  # only the grin gets through the lens at full strength
        if x > 535:
            y0, color, share = {1: (455, TEAL, 0.95), 0: (330, AMBER, 0.4), -1: (205, VIOLET, 0.6)}[mood[k]]
            path = bezier((x + 18, y), (x + 50, y), (gate - 60, y0), (gate, y0))
            line(ax, path[:, 0], path[:, 1], color, 1.4, 0.6, 5.5, share)

    seed = np.array([762.0, 455.0])
    line(ax, [gate + 8, seed[0] - 34], [455, 455], TEAL, 2.4, 1.0, 5)
    generations = [[seed]]
    for x, count, reach in ((885, 3, 210), (1010, 6, 268), (1118, 9, 292)):
        generations.append([np.array([x, y]) for y in np.linspace(442 - reach / 2, 442 + reach / 2, count) + (6 if count > 3 else 13)])
    for before, after in zip(generations, generations[1:]):
        for k, q in enumerate(after):
            p = before[min(len(before) - 1, k * len(before) // len(after))]
            path = bezier(p + (18, 0), p + (60, 0), q - (60, 0), q - (12, 0))
            line(ax, path[:, 0], path[:, 1], TEAL, 1.3, 0.6, 4, 0.85)
    for size, group in zip((29, 19, 14.5, 10.5), generations):
        for x, y in group:
            meme(ax, x, y, size, 1, TEAL, lw=max(1.0, size / 15))
    line(ax, [gate, 722], [205, 205], VIOLET, 1.6, 0.5, 5, 0.6)
    for k, x in enumerate((752, 862, 962, 1050)):
        meme(ax, x, 205 - 9 * k, 24 - 4 * k, -1, VIOLET, (0.85, 0.55, 0.32, 0.17)[k], lw=1.4)
        if k < 3:
            line(ax, [x + 34, x + 74], [203 - 9 * k, 199 - 9 * k], VIOLET, 1.3, 0, 4, (0.5, 0.3, 0.17)[k])
    text(ax, 92, 268, "seed", AMBER, 15)
    text(ax, 410, 36, "mutation", SOFT, 15)
    text(ax, gate, 36, "attention", INK, 15)
    text(ax, 762, 526, "sticks", TEAL, 15)
    text(ax, 752, 138, "fades", MUTED, 15)
    return fig


@figure(MEMES, "beyond_existence")
def beyond_existence():
    """Existence, persistence, and amplification of one pattern."""
    fig, ax = stage(500)
    rng = np.random.default_rng(31)
    panels = ((210, SOFT), (600, AMBER), (990, TEAL))
    for (cx, color), name, mark in zip(panels, ("existence", "persistence", "amplification"), "ABC"):
        soft(ax, cx, 280, 230, 220, color, 0.13)
        text(ax, cx, 48, name, color if color != SOFT else INK, 17)
        letter(ax, cx - 170, 464, mark)
    kinds = ("pair", "water", "chain", "ring")
    spots = [(210, 285)]
    while len(spots) < 17:
        p = rng.uniform((52, 110), (368, 430))
        if min(np.hypot(p[0] - a, p[1] - b) for a, b in spots) > 58:
            spots.append(tuple(p))
    for k, (x, y) in enumerate(spots[1:]):
        molecule(ax, x, y, 8.5, kinds[k % 3], MUTED, rng.uniform(0.25, 0.6), rng.uniform(0, 360), 4, 1.0)
    molecule(ax, 210, 285, 21, "fused", INK, 1, 30, 7, 1.9)

    lanes = ((285, "fused", AMBER, 3), (400, "ring", MUTED, 1), (170, "chain", MUTED, 2))
    times = (478, 600, 722)
    for y, kind, color, last in lanes:
        if last == 3:
            for wide in np.linspace(92, 20, 16):
                ax.add_patch(FancyBboxPatch((444 - wide / 4, y - wide / 2), 312 + wide / 2, wide, boxstyle=f"round,pad=0,rounding_size={wide / 2}", color=AMBER, alpha=0.017, lw=0, zorder=3))
            line(ax, [450, 750], [y, y], AMBER, 1.4, 0.8, 3.5, 0.6)
        else:
            line(ax, [450, times[last - 1] + 46], [y, y], MUTED, 1.0, 0, 3.5, 0.45, (0, (2, 3)))
        for k, x in enumerate(times[:last]):
            molecule(ax, x, y, 15 if last == 3 else 12, kind, color, 1 if last == 3 else (0.7, 0.35)[k], 30 if last == 3 else 0, 7, 1.6 if last == 3 else 1.1)
    for k, x in enumerate(times):
        text(ax, x, 112, f"$t_{k + 1}$", MUTED, 16)

    rows = [(842, [285]), (922, [355, 215]), (1012, [392, 320, 250, 178]), (1112, np.linspace(420, 150, 8))]
    for (xa, before), (xb, after) in zip(rows, rows[1:]):
        for k, y in enumerate(after):
            path = bezier((xa + 16, before[k // 2]), (xa + 48, before[k // 2]), (xb - 52, y), (xb - 14, y))
            line(ax, path[:, 0], path[:, 1], TEAL, 1.4, 0.7, 4, 0.8)
    for (x, group), size in zip(rows, (15, 11.5, 9, 7)):
        for y in group:
            molecule(ax, x, y, size, "fused", TEAL, 1, 30, 7, max(0.9, size / 9))
    return fig


@figure(MEMES, "chemical_selection")
def chemical_selection():
    """Many molecules over a landscape, one self-feeding cycle, and the copies it leaves."""
    fig, ax = stage(675)
    rng = np.random.default_rng(41)
    height = bumps([(0.10, 0.45, 0.05, 0.55), (0.24, 0.72, 0.055, 0.75), (0.40, 0.40, 0.045, 0.62), (0.55, 0.75, 0.06, 0.50), (0.30, 0.15, 0.05, 0.30), (0.70, 0.35, 0.05, 0.40), (0.88, 0.65, 0.06, 0.34)])
    soft(ax, 640, 420, 330, 300, TEAL, 0.18)
    terrain(ax, height, 34, 1330, 150, 165, ramp("#262c45", "#5a55a0", "#8f84e6", VIOLET, "#efeaff"), rows=46)
    kinds = ("pair", "water", "chain", "ring", "pair", "chain")
    colors = (MUTED, MUTED, AMBER, VIOLET, TEAL, MUTED)
    spots = []
    while len(spots) < 30:
        x, y = rng.uniform(56, 462), rng.uniform(290, 624)
        if all(np.hypot(x - a, y - b) > 55 for a, b in spots):
            spots.append((x, y))
    for k, (x, y) in enumerate(spots):
        molecule(ax, x, y, rng.uniform(10, 13.5), kinds[k % 6], colors[rng.integers(6)], 0.40 + 0.6 * (x / 470), rng.uniform(0, 360), 5, 1.4)
    cx, cy, r = 640, 448, 98
    for x, y in spots:
        if x > 390:
            path = bezier((x + 24, y), (x + 60, y), (cx - r - 62, cy + 6), (cx - r, cy + 6))
            line(ax, path[:, 0], path[:, 1], TEAL, 1.1, 0.6, 4, 0.6)
    for a in (90, -30, -150):
        flow(ax, arc(cx, cy, r, a - 24, a - 94), TEAL, 2.6, 1.1, 6, size=16)
    for a, kind in ((90, "ring"), (-30, "chain"), (-150, "water")):
        x, y = cx + r * np.cos(np.radians(a)), cy + r * np.sin(np.radians(a))
        plate(ax, x, y, 34, TEAL, 7, PANEL, 1.6, 0.7)
        molecule(ax, x, y, 11, kind, MINT, 1, 0, 8.5, 1.5)
    flow(ax, bezier((cx + r + 42, cy), (775, cy), (785, cy), (812, cy)), TEAL, 2.8, 1.2, 6, size=17)
    soft(ax, 886, cy, 150, 150, MINT, 0.38, 3)
    molecule(ax, 886, cy, 20, "sheet", MINT, 1, 0, 8, 2.0)
    for y, turn in ((606, 10), (500, 40), (394, 70), (288, 100)):
        path = bezier((950, cy + (y - cy) * 0.22), (1000, cy + (y - cy) * 0.35), (1010, y), (1052, y))
        flow(ax, path, TEAL, 1.7, 0.8, 5, 0.9, size=12)
        soft(ax, 1106, y, 84, 74, TEAL, 0.24, 3)
        molecule(ax, 1106, y, 11.5, "sheet", TEAL, 1, turn, 8, 1.3)
    vignette(ax, 675, 34)
    return fig


@figure(MEMES, "assembly_quadrants")
def assembly_quadrants():
    """Copy number against assembly index, drawn with the molecules themselves."""
    fig, ax = stage(740)
    rng = np.random.default_rng(13)
    left, right, bottom, top = 110, 1160, 96, 700
    middle, half = (left + right) / 2, (bottom + top) / 2
    u, v = np.meshgrid(np.linspace(0, 1, 220), np.linspace(0, 1, 130))
    image = np.zeros(u.shape + (4,))
    image[..., :3] = to_rgb(TEAL)
    image[..., 3] = 0.23 * (u * v) ** 1.7
    ax.imshow(image, extent=(left, right, bottom, top), origin="lower", aspect="auto", zorder=1, interpolation="bilinear")
    segments(ax, [((middle, bottom), (middle, top)), ((left, half), (right, half))], INK, 1.0, 0.18, 2)
    flow(ax, np.linspace((left, bottom), (right + 14, bottom), 30), SOFT, 1.8, 0, 5, size=15)
    flow(ax, np.linspace((left, bottom), (left, top + 14), 30), SOFT, 1.8, 0, 5, size=15)
    text(ax, (left + right) / 2, 50, "assembly index", SOFT, 17)
    text(ax, 56, (bottom + top) / 2, "copy number", SOFT, 17, rotation=90)

    spots = []
    while len(spots) < 46:
        p = rng.uniform((left + 40, half + 34), (middle - 34, top - 26))
        if all(np.hypot(p[0] - a, p[1] - b) > 45 for a, b in spots):
            spots.append(tuple(p))
        elif rng.random() < 0.0005:
            break
    for x, y in spots:
        molecule(ax, x, y, 11, "water", AMBER, rng.uniform(0.6, 1), rng.uniform(0, 360), 5, 1.3)
    molecule(ax, (left + middle) / 2, (bottom + half) / 2, 24, "chain", SOFT, 0.9, 12, 5, 2.0)
    soft(ax, (middle + right) / 2, (bottom + half) / 2, 170, 140, VIOLET, 0.18)
    molecule(ax, (middle + right) / 2, (bottom + half) / 2, 27, "complex", VIOLET, 1, 14, 5, 2.2)
    for row, y in enumerate(np.linspace(half + 58, top - 52, 3)):
        for x in np.linspace(middle + 74, right - 66, 4):
            soft(ax, x, y, 76, 62, TEAL, 0.26, 3)
            molecule(ax, x, y, 14.5, "complex", TEAL, 1, 14, 5, 1.5)
    return fig


@figure(MEMES, "cosmic_lineage")
def cosmic_lineage():
    """A parent universe, three variants, and how many descendants each one leaves."""
    fig, ax = stage(640)
    rng = np.random.default_rng(17)

    def universe(x, y, r, color, holes, alpha=1.0, stars=True):
        soft(ax, x, y, r * 1.7, r * 1.7, color, 0.30 * alpha, 4)
        ax.add_patch(Circle((x, y), r, facecolor=mix(BG, color, 0.10 * alpha), edgecolor=to_rgba(color, alpha), lw=max(1.0, r / 34), zorder=5))
        if stars:
            galaxy(ax, x, y, r * 0.8, color, rng, 0.6, rng.uniform(0, 90), int(26 * r), 5.5, alpha=alpha, inside=r * 0.92)
        for a, d in holes:
            black_hole(ax, x + r * d * np.cos(np.radians(a)), y + r * d * np.sin(np.radians(a)), r * 0.085, AMBER, 7)

    px, py, pr = 176, 320, 128
    universe(px, py, pr, VIOLET, ((60, 0.62), (0, 0.72), (-58, 0.62), (150, 0.62), (215, 0.6)))
    rows = ((526, r"$G+\delta$", TEAL, 5, 6), (320, r"$G-\delta$", MUTED, 1, 1), (114, r"$\Lambda+\delta$", MINT, 4, 5))
    for (y, name, color, holes, children), angle in zip(rows, (60, 0, -58)):
        start = (px + pr * 0.70 * np.cos(np.radians(angle)), py + pr * 0.70 * np.sin(np.radians(angle)))
        path = bezier(start, (380, start[1]), (390, y), (476, y))
        for shift in np.linspace(-1, 1, 9):
            wave = path + np.array([0, 1])[None] * shift * (4 + 20 * np.linspace(0, 1, 80)[:, None] ** 2)
            line(ax, wave[:, 0], wave[:, 1], color, 0.8, 0.3, 3, 0.55)
        faint = 0.6 if children == 1 else 1.0
        angles = np.linspace(90, 90 + 360 * (holes - 1) / holes, holes) if holes > 1 else [40]
        universe(554, y, 78, color, [(a, 0.66) for a in angles], faint)
        text(ax, 672, y + 58, name, INK if children > 1 else MUTED, 20)
        columns = [(810, 1)] if children == 1 else [(810, children // 2), (930, children), (1060, children + 2)]
        before = [(632, y)]
        for x, count in columns:
            count = min(count, 7)
            ys = [y] if count == 1 else np.linspace(y - 72, y + 72, count)
            size = 22 if count <= 3 else 13 if count <= 6 else 10
            for k, q in enumerate(ys):
                p = before[k * len(before) // len(ys)]
                curve = bezier(p, (p[0] + 50, p[1]), (x - 60, q), (x - size - 3, q))
                line(ax, curve[:, 0], curve[:, 1], color, 1.2, 0.5, 3, 0.7 * faint, (0, (2, 3)) if children == 1 else None)
                universe(x, q, size, color, [(k * 77, 0.45)] if count <= 3 else [], faint, count <= 3)
                if count > 3:
                    dots(ax, x, q, size * 0.24, "#fff2dc", 0.7, 7)
            before = [(x + size, q) for q in ys]
        if children > 1:
            for x, y0 in before:
                line(ax, [x + 6, x + 52], [y0, y0 + (y0 - y) * 0.12], color, 1.0, 0.3, 3, 0.4, (0, (1, 2.5)))
    text(ax, px, 154, "parent", VIOLET, 16)
    return fig


@figure(MEMES, "cosmic_birth")
def cosmic_birth():
    """A galaxy that falls through a black hole and comes out as five others."""
    fig, ax = stage(675)
    rng = np.random.default_rng(2)
    ax.scatter(rng.uniform(20, 1180, 520), rng.uniform(16, 659, 520), s=rng.exponential(0.8, 520), color=INK, alpha=0.4, lw=0, zorder=0.6)
    galaxy(ax, 262, 338, 268, TEAL, rng, 0.5, 24, 30000, 4)
    galaxy(ax, 262, 338, 240, AMBER, rng, 0.5, 40, 9000, 4.1, alpha=0.6)
    hole = (560, 338)
    count = 5200  # matter pulled off the disc
    share = rng.random(count) ** 0.8
    side = rng.choice([-1, 1], count)
    path = bezier((330, 400), (430, 470), (520, 420), hole, 400)
    lower = bezier((330, 262), (430, 190), (520, 262), hole, 400)
    index = (share * 399).astype(int)
    p = np.where(side[:, None] > 0, path[index], lower[index]) + rng.normal(0, 1, (count, 2)) * (34 * (1 - share) + 3)[:, None]
    ax.scatter(*p.T, s=rng.exponential(0.8, count), color=ramp(TEAL, "#ffe2b8", AMBER)(share), alpha=0.55, lw=0, zorder=5)
    children = ((1010, 590, TEAL, 18), (1072, 462, MINT, -14), (1040, 338, VIOLET, 22), (1072, 212, AMBER, -18), (1010, 86, "#8fb8ff", 16))
    for x, y, color, turn in children:
        path = bezier((hole[0] + 26, hole[1]), (690, hole[1] + (y - hole[1]) * 0.15), (740, y), (x - 40, y), 500)
        for shift in np.linspace(-1, 1, 7):
            t = np.linspace(0, 1, 500)
            wave = path[:, 1] + shift * (3 + 15 * np.sin(np.pi * t) ** 2 + 8 * t)
            line(ax, path[:, 0], wave, color, 0.6, 0.3, 4, 0.4)
        grains = rng.random(900)
        index = (grains * 499).astype(int)
        spread = 4 + 22 * np.sin(np.pi * grains) ** 1.5
        ax.scatter(path[index, 0] + rng.normal(0, 3, 900), path[index, 1] + rng.normal(0, 1, 900) * spread, s=rng.exponential(1.0, 900), color=color, alpha=0.65, lw=0, zorder=5)
        mid = path[285]
        black_hole(ax, *mid, 11, color, 8)
        galaxy(ax, x, y, 74, color, rng, 0.52, turn, 4200, 6)
    black_hole(ax, *hole, 42, AMBER, 9)
    vignette(ax, 675, 40)
    return fig


@figure(MEMES, "selection_loop")
def selection_loop():
    """Five systems in a ring, each one changing what the next can keep."""
    fig, ax = stage(850)
    ax.set_ylim(-12, 838)
    cx, cy, r, size = 600, 408, 272, 84
    soft(ax, cx, cy, 520, 420, VIOLET, 0.13)
    names = (("Minds", MINT, 90, "express"), ("Culture", AMBER, 18, "build"), ("Technology", INK, -54, "changes"), ("Landscape", VIOLET, -126, "filters"), ("Biology", TEAL, 162, "supports"))
    for k, (name, color, angle, verb) in enumerate(names):
        x, y = cx + r * np.cos(np.radians(angle)), cy + r * np.sin(np.radians(angle))
        plate(ax, x, y, size, color, 6, PANEL, 2.2, 0.9)
        after = names[(k + 1) % 5][1]
        gap = 20.5
        curve = arc(cx, cy, r, angle - gap, angle - 72 + gap)
        for a in range(len(curve) - 8):
            ax.plot(*curve[a:a + 2].T, color=mix(color, after, a / len(curve)), lw=3.0, zorder=5, solid_capstyle="round")
        line(ax, *curve[:-8].T, mix(color, after, 0.5), 2.4, 1.0, 4.5, 0.4)
        head(ax, *curve[-1], *(curve[-1] - curve[-6]), after, 21, 6)
        a = np.radians(angle - 36)
        out = -34 if verb == "changes" else 24
        text(ax, cx + (r + out) * np.cos(a), cy + (r + out) * np.sin(a), verb, SOFT, 15.5, ha="left" if np.cos(a) > 0.2 else "right" if np.cos(a) < -0.2 else "center", va="center")
        if name == "Minds":
            net(ax, x, y, 94, 82, (3, 5, 5, 2), color, 8, 4.6, 0.7)
        elif name == "Culture":
            meme(ax, x - 22, y + 18, 29, 1, color, z=8, lw=1.9)
            meme(ax, x + 34, y - 20, 19, 0, color, 0.8, 8, 1.5)
        elif name == "Technology":
            y -= 10
            for q in np.linspace(-24, 24, 4):
                segments(ax, [((x + q, y - 36), (x + q, y + 56)), ((x - 46, y + 10 + q), (x + 46, y + 10 + q))], color, 1.8, 0.8, 7.5)
            ax.add_patch(FancyBboxPatch((x - 31, y - 21), 62, 62, boxstyle="round,pad=0,rounding_size=7", facecolor=SURFACE, edgecolor=color, lw=2, zorder=8))
            ax.add_patch(FancyBboxPatch((x - 15, y - 5), 30, 30, boxstyle="round,pad=0,rounding_size=4", facecolor=mix(BG, AMBER, 0.75), edgecolor=AMBER, lw=1.2, zorder=8.1))
        elif name == "Landscape":
            y -= 14
            t = np.linspace(-1, 1, 120)
            for q in np.linspace(1, 0, 12):
                ridge = 46 * np.exp(-((t - 0.25) / 0.24) ** 2) * np.exp(-((q - 0.5) / 0.3) ** 2) + 30 * np.exp(-((t + 0.42) / 0.2) ** 2) * np.exp(-((q - 0.3) / 0.25) ** 2)
                xs, ys = x + 60 * t * (1 - 0.2 * q), y - 22 + 42 * q + ridge
                ax.fill_between(xs, ys, y - 24, color=PANEL, lw=0, zorder=8 + (1 - q))
                ax.plot(xs, ys, color=color, lw=1.1, alpha=0.95 - 0.5 * q, zorder=8.01 + (1 - q))
        else:
            helix(ax, x, y, 46, 112, TEAL, INK, 8, 2.6)
        x, y = cx + r * np.cos(np.radians(angle)), cy + r * np.sin(np.radians(angle))
        dx, dy, side = {"Minds": (0, 108, "center"), "Culture": (102, 0, "left"), "Biology": (-102, 0, "right")}.get(name, (0, -108, "center"))
        text(ax, x + dx, y + dy, name, color, 18, weight="bold", ha=side)
    for k, scale in enumerate(np.linspace(0.12, 0.46, 9)):  # the loop pulls the pressures inward
        t = np.linspace(0, 2 * np.pi, 300)
        wobble = 1 + 0.10 * np.sin(5 * t + 0.55 * k) + 0.05 * np.sin(3 * t - 0.4 * k)
        ax.plot(cx + r * scale * wobble * np.cos(t), cy + r * scale * wobble * np.sin(t), color=mix(AMBER, VIOLET, k / 8), lw=1.4, alpha=0.95 - 0.075 * k, zorder=4)
    dots(ax, cx, cy, 8, "#ffe9c4", 1.6, 7)
    return fig


# How to build Conscious AGI

def brain_mask(x, y):
    """Whether a point lies in a brain seen from the side, with the front on the left."""
    lobes = ((0.0, 0.05, 0.98, 0.66), (-0.48, -0.02, 0.58, 0.54), (0.55, -0.05, 0.52, 0.48), (-0.12, -0.42, 0.56, 0.27), (0.56, -0.60, 0.36, 0.23))
    inside = np.zeros(np.broadcast(x, y).shape, bool)
    for a, b, rx, ry in lobes:
        inside |= ((x - a) / rx) ** 2 + ((y - b) / ry) ** 2 < 1
    stem = (y < -0.4) & (y > -1.02) & (np.abs(x - 0.20 - 0.10 * (y + 0.6)) < 0.085 - 0.03 * (y + 0.6))
    return inside | stem


@figure(AGI, "signal_brain")
def signal_brain():
    """A brain-shaped network in which one signal runs back into itself."""
    fig, ax = stage(675)
    rng = np.random.default_rng(8)
    cx, cy, scale = 640, 372, 308
    soft(ax, cx, cy, 520, 400, TEAL, 0.22)
    soft(ax, cx, cy + 20, 210, 190, AMBER, 0.34)
    x, y = np.meshgrid(np.linspace(-1.2, 1.2, 700), np.linspace(-1.2, 0.9, 620))
    smooth = gaussian_filter(brain_mask(x, y).astype(float), 5)
    for level, lw, share in ((0.5, 7, 0.07), (0.5, 3.5, 0.14), (0.5, 1.5, 0.85)):
        ax.contour(cx + x * scale, cy + y * scale, smooth, levels=[level], colors=[TEAL], linewidths=lw, alpha=share, zorder=4)
    points = []
    while len(points) < 430:
        p = rng.uniform((-1.1, -1.0), (1.1, 0.75))
        if brain_mask(p[0] * 1.045, p[1] * 1.045) and all((p[0] - a) ** 2 + (p[1] - b) ** 2 > 0.0036 for a, b in points):
            points.append(tuple(p))
    points = np.array(points)
    tree = cKDTree(points)
    place = points * scale + (cx, cy)
    pairs = {tuple(sorted((a, int(b)))) for a in range(len(points)) for b in tree.query(points[a], 5)[1][1:]}
    segments(ax, [(place[a], place[b]) for a, b in pairs], "#3f8f8a", 0.7, 0.55, 3)
    dots(ax, place[:, 0], place[:, 1], rng.uniform(1.8, 3.8, len(points)), TEAL, 0.45, 5, 0.8)
    t = np.linspace(0, 1, 900)
    turns = 2 * np.pi * 3 * t  # three passes over nearly the same track
    reach = 0.30 + 0.19 * t
    lx, ly = 1.42 * reach * np.cos(turns + 2.6) + 0.02, 0.92 * reach * np.sin(turns + 2.6) + 0.10 + 0.05 * np.sin(2 * turns)
    trail = np.stack([cx + lx * scale, cy + ly * scale], 1)
    shade = ramp("#7a4a12", AMBER, "#fff0d2")(t)
    for lw, share in ((13, 0.035), (7, 0.07), (2.2, 1.0)):
        ax.add_collection(LineCollection(np.stack([trail[:-1], trail[1:]], 1), colors=np.column_stack([shade[:-1, :3], np.full(899, share)]), linewidths=lw, zorder=6, capstyle="butt" if share < 1 else "round"))
    dots(ax, trail[::36, 0], trail[::36, 1], np.linspace(2, 5, len(trail[::36])), AMBER, 0.8, 7)
    head(ax, *trail[-1], *(trail[-1] - trail[-10]), "#fff0d2", 24, 8)
    for y0, draw in ((560, "eye"), (380, "sound"), (200, "touch")):
        plate(ax, 128, y0, 52, MUTED, 6, PANEL, 1.5, 0.5)
        if draw == "eye":
            eye(ax, 128, y0, 66, 38, INK, 8, 1.7)
        elif draw == "sound":
            sound(ax, 128, y0, 50, 52, INK, 8)
        else:
            for k in range(3):
                ax.add_patch(Arc((128, y0 - 14), 24 + 22 * k, 24 + 22 * k, theta1=20, theta2=160, color=INK, lw=1.8, alpha=1 - 0.25 * k, zorder=8))
            dots(ax, 128, y0 - 14, 5, INK, 0.5, 8)
        goal = (cx - scale * 0.93, cy + (y0 - cy) * 0.30)
        path = bezier((184, y0), (250, y0), (270, goal[1]), goal)
        line(ax, path[:, 0], path[:, 1], SOFT, 1.4, 0.7, 5, 0.7)
        dots(ax, *path[[18, 40, 62]].T, 3.4, INK, 0.9, 6)
    for k, y0 in enumerate((470, 372, 274)):
        path = bezier((cx + scale * 0.99, cy + (y0 - cy) * 0.6), (1010, cy + (y0 - cy) * 0.7), (1040, y0), (1118, y0))
        flow(ax, path, AMBER, 1.6, 0.7, 5, 0.85, size=14)
    return fig


NODES = np.array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 200])
NODES_TIME = np.array([1347, 2564, 4241, 4010, 5434, 5971, 6619, 6267, 7236, 7518, 8472])
DEGREE = np.arange(1.0, 5.01, 0.5)
DEGREE_TIME = np.array([57, 184, 809, 1268, 3271, 5440, 8520, 12393, 17040])


@figure(AGI, "residence_trends")
def residence_trends():
    fig, base = stage(520)
    for box, x, y, color, name, ticks, mark, at in (
        ([0.085, 0.185, 0.385, 0.70], NODES, NODES_TIME, TEAL, "nodes", range(0, 201, 50), "A", 40),
        ([0.590, 0.185, 0.385, 0.70], DEGREE, DEGREE_TIME, AMBER, "mean node degree", range(1, 6), "B", 646),
    ):
        ax = axes_panel(fig, box, name, "mean residence time (steps)")
        ax.fill_between(x, y, 0, color=color, alpha=0.09, lw=0)
        line(ax, x, y, color, 2.2, 0.9, 4)
        ax.scatter(x, y, s=46, color=BG, edgecolors=color, lw=2, zorder=6, clip_on=False)
        ax.set_xticks(list(ticks))
        ax.set_ylim(0, 18600 if mark == "B" else 9300)
        ax.set_xlim(0 if mark == "A" else 0.8, x[-1] * 1.04)
        ax.yaxis.set_major_formatter(lambda value, _: f"{value / 1000:g}k" if value else "0")
        letter(base, at, 494, mark)
    return fig


@figure(AGI, "signal_history")
def signal_history():
    fig, _ = stage(660)
    active = np.load(OUT / AGI / "figure_data.npz")["active"] / 255
    ax = axes_panel(fig, [0.090, 0.145, 0.79, 0.80], "time step", "node")
    ax.grid(False)
    shade = ramp(BG, "#0e2a30", "#1f6f6c", TEAL, "#effffb")
    image = ax.imshow(active, aspect="auto", cmap=shade, vmin=0, vmax=1, extent=(0, 30200, 199.5, -0.5), interpolation="nearest")
    ax.set_xticks(range(0, 30001, 5000), [f"{k // 1000}k" if k else "0" for k in range(0, 30001, 5000)])
    bar = fig.colorbar(image, cax=fig.add_axes([0.905, 0.145, 0.014, 0.80]), ticks=[0, 0.5, 1])
    bar.outline.set_visible(False)
    bar.ax.tick_params(colors=MUTED, labelsize=11.5, length=0, pad=6)
    bar.set_label("active state", color=SOFT, fontsize=13, labelpad=6)
    return fig


@figure(AGI, "gated_reasoner")
def gated_reasoner():
    """Eight experts around one gate, with a loop back to it and an exit."""
    fig, ax = stage(740)
    cy = 372
    soft(ax, 545, cy, 330, 330, AMBER, 0.16)
    soft(ax, 860, cy, 330, 380, TEAL, 0.13)
    glyph = np.zeros((14, 14))  # a handwritten seven
    glyph[3, 3:11] = 1
    for k in range(8):
        glyph[4 + k, 10 - k * 5 // 8] = 1
    glyph = np.clip(gaussian_filter(glyph, 0.62) * 1.7, 0, 1)
    ax.imshow(glyph, extent=(42, 162, cy - 60, cy + 60), cmap=ramp(PANEL, "#6f7888", INK), zorder=5, aspect="auto", interpolation="nearest")
    ax.add_patch(Rectangle((42, cy - 60), 120, 120, facecolor="none", edgecolor="#46505f", lw=1.3, zorder=6))
    ax.add_patch(Polygon([(196, cy - 62), (262, cy - 34), (262, cy + 34), (196, cy + 62)], closed=True, facecolor=mix(BG, SOFT, 0.14), edgecolor=SOFT, lw=1.5, zorder=5))
    for a, b in ((166, 192), (266, 294)):
        flow(ax, np.linspace((a, cy), (b, cy), 12), SOFT, 1.7, 0.5, 5, size=10)

    rng = np.random.default_rng(6)
    shade = ramp("#17212b", "#26766f", TEAL, "#e4fffa")
    for k, value in enumerate(rng.random(9)):
        ax.add_patch(FancyBboxPatch((302, cy - 81 + 18 * k), 26, 15, boxstyle="round,pad=0,rounding_size=3", facecolor=shade(value), lw=0, zorder=6))
    text(ax, 315, cy + 104, "$z$", INK, 20)
    flow(ax, np.linspace((336, cy), (416, cy), 20), INK, 2.0, 0.7, 5, size=14)

    gx, r = 478, 56
    soft(ax, gx, cy, 120, 120, AMBER, 0.4, 4)
    ax.add_patch(Polygon([(gx - r, cy), (gx, cy + r), (gx + r, cy), (gx, cy - r)], closed=True, facecolor=mix(BG, AMBER, 0.20), edgecolor=AMBER, lw=2.2, zorder=6))
    text(ax, gx, cy, "gate", INK, 16)

    ys = np.linspace(cy + 252, cy - 210, 8)
    sizes = ("1.07M",) * 4 + ("53k", "53k", "9.9k", "9.9k")
    chosen = 2
    for k, (y, size) in enumerate(zip(ys, sizes)):
        color, lit = TEAL if k < 4 else VIOLET, k == chosen
        path = bezier((gx + r * 0.72, cy + (y - cy) * 0.09), (gx + 130, cy + (y - cy) * 0.30), (640, y), (722, y))
        if lit:
            flow(ax, path, AMBER, 2.8, 1.3, 7, size=16)
        else:
            line(ax, path[:, 0], path[:, 1], "#596577", 1.1, 0, 4, 0.8)
        ax.add_patch(FancyBboxPatch((728, y - 24), 128, 48, boxstyle="round,pad=0,rounding_size=11", facecolor=mix(BG, color, 0.16 if lit else 0.07), edgecolor=color, lw=2.2 if lit else 1.2, zorder=6))
        if lit:
            soft(ax, 792, y, 130, 74, TEAL, 0.45, 5)
        if k < 4:
            net(ax, 792, y, 92, 30, (3, 4, 4, 3), color, 7, 2.7, 0.5)
        else:
            for layer, (cells, shift) in enumerate(((5, -34), (4, 4), (3, 36))):
                cell = 6.4
                for a in range(cells):
                    for b in range(cells):
                        hot = layer == 0 and a in (1, 2) and b in (2, 3)
                        ax.add_patch(Rectangle((792 + shift + (a - cells / 2) * cell, y + (b - cells / 2) * cell), cell - 1, cell - 1, color=INK if hot else color, alpha=0.95 if hot else 0.6, lw=0, zorder=7))
        text(ax, 872, y, size, color, 13, ha="left", family=MONO)
        line(ax, [956, 984], [y, y], AMBER if lit else "#596577", 2.6 if lit else 1.1, 1.0 if lit else 0, 4, 1 if lit else 0.8)
    line(ax, [984, 984], [ys[-1], ys[0]], "#596577", 1.1, 0, 3.9, 0.8)
    loop = np.concatenate([[(984, ys[chosen])], [(984, ys[0] + 6)], bezier((984, ys[0] + 6), (984, ys[0] + 54), (984, ys[0] + 54), (932, ys[0] + 54), 24), [(368, ys[0] + 54)], bezier((368, ys[0] + 54), (315, ys[0] + 54), (315, ys[0] + 54), (315, ys[0] + 6), 24), [(315, cy + 160), (315, cy + 140), (315, cy + 124)]])
    flow(ax, loop, AMBER, 2.8, 1.2, 6, size=16)
    text(ax, 640, ys[0] + 32, "again", AMBER, 14)

    ey = 62
    path = np.concatenate([[(gx, cy - r - 2)], [(gx, ey + 46)], bezier((gx, ey + 46), (gx, ey), (gx, ey), (gx + 46, ey), 24), np.linspace((gx + 60, ey), (985, ey), 30)])
    flow(ax, path, INK, 2.0, 0.7, 6, size=15)
    text(ax, 600, ey + 22, "exit", INK, 15)
    ax.add_patch(Polygon([(992, ey - 34), (992, ey + 34), (1044, ey + 20), (1044, ey - 20)], closed=True, facecolor=mix(BG, SOFT, 0.14), edgecolor=SOFT, lw=1.5, zorder=6))
    for k in range(10):
        ax.add_patch(FancyBboxPatch((1062 + 11.4 * k, ey - 26), 8.4, 9 + (43 if k == 7 else 4 + 5 * rng.random()), boxstyle="round,pad=0,rounding_size=2", facecolor=AMBER if k == 7 else "#465062", lw=0, zorder=6))
    text(ax, 1062 + 11.4 * 7 + 4, ey - 42, "7", AMBER, 13, family=MONO)
    text(ax, 1070, (ys[0] + ys[3]) / 2, "MLP", TEAL, 17)
    text(ax, 1070, (ys[4] + ys[7]) / 2, "CNN", VIOLET, 17)
    for top, low, color in ((ys[0], ys[3], TEAL), (ys[4], ys[7], VIOLET)):
        ax.plot([1008, 1018, 1018, 1008], [top + 22, top + 22, low - 22, low - 22], color=color, lw=1.4, alpha=0.8, zorder=5)
    return fig


@figure(AGI, "training_curves")
def training_curves():
    fig, base = stage(520)
    data = np.load(OUT / AGI / "figure_data.npz")
    epoch = np.arange(1, 59)
    for box, key, name, mark, at in (([0.090, 0.185, 0.385, 0.70], "loss", "loss", "A", 40), ([0.590, 0.185, 0.385, 0.70], "acc", "accuracy (%)", "B", 640)):
        ax = axes_panel(fig, box, "epoch", name)
        line(ax, epoch, data[f"{key}_train"], AMBER, 2.0, 0.6, 4)
        line(ax, epoch, data[f"{key}_test"], TEAL, 2.0, 0.6, 5)
        ax.set_xlim(0, 60)
        ax.set_ylim(*((0, 2.5) if key == "loss" else (0, 103)))
        for label, color, spot in (("train", AMBER, (0.93, 0.62 if key == "loss" else 0.47)), ("test", TEAL, (0.93, 0.50 if key == "loss" else 0.35))):
            ax.plot([spot[0] - 0.19, spot[0] - 0.12], [spot[1]] * 2, color=color, lw=2.6, transform=ax.transAxes, solid_capstyle="round")
            ax.text(spot[0] - 0.10, spot[1], label, color=color, fontsize=13.5, transform=ax.transAxes, va="center")
        letter(base, at, 494, mark)
    return fig


# The five most common expert orders for each digit and how often each occurred. An empty order left at once.
ROUTES = {
    0: (("333", 7), ("", 7), ("3333", 6), ("33333", 4), ("333322", 3)),
    1: (("666", 5), ("0006", 5), ("722", 4), ("5552222", 3), ("666111", 3)),
    2: (("", 6), ("11", 5), ("5", 4), ("33333", 4), ("777", 3)),
    3: (("777777", 3), ("6", 3), ("26777", 2), ("666111", 2), ("5", 2)),
    4: (("1111", 19), ("111", 15), ("11111", 10), ("11116", 7), ("", 7)),
    5: (("", 17), ("22", 5), ("222", 4), ("0", 4), ("1111", 3)),
    6: (("", 64), ("2222", 10), ("1", 10), ("7", 10), ("11", 8)),
    7: (("", 31), ("222", 12), ("66", 12), ("2222", 12), ("6", 8)),
    8: (("", 10), ("2", 3), ("444", 2), ("222", 2), ("626", 2)),
    9: (("555", 4), ("22222", 3), ("777", 3), ("4", 2), ("3", 2)),
}


@figure(AGI, "expert_routes")
def expert_routes():
    fig, ax = stage(1000)
    tones = [mix("#1f7f78", "#b9fff2", k / 3) for k in range(4)] + [mix("#6a5bd0", "#ded8ff", k / 3) for k in range(4)]
    chip, step = 21, 24.5
    for digit, routes in ROUTES.items():
        column, row = digit % 2, digit // 2
        x0, y0 = 30 + column * 590, 960 - row * 178
        ax.add_patch(FancyBboxPatch((x0, y0 - 152), 550, 158, boxstyle="round,pad=0,rounding_size=16", facecolor=PANEL, edgecolor="#1c222d", lw=1.0, zorder=1))
        text(ax, x0 + 50, y0 - 73, str(digit), INK, 38, family="Georgia")
        most = max(count for _, count in routes)
        for k, (order, count) in enumerate(routes):
            y = y0 - 18 - 28 * k
            for place, expert in enumerate(order):
                x = x0 + 108 + step * place
                ax.add_patch(FancyBboxPatch((x, y - chip / 2), chip, chip, boxstyle="round,pad=0,rounding_size=5", facecolor=tones[int(expert)], lw=0, zorder=4))
                text(ax, x + chip / 2, y - 0.5, expert, BG, 9.5, 5, weight="bold")
            x = x0 + 108 + step * len(order) + chip / 2
            ax.add_patch(Circle((x, y), 7.5, facecolor="none", edgecolor=INK, lw=1.6, zorder=4))
            wide = 175 * count / most
            ax.add_patch(FancyBboxPatch((x0 + 318, y - 7), wide, 14, boxstyle="round,pad=0,rounding_size=4", facecolor=mix(BG, AMBER, 0.45 + 0.5 * count / most), lw=0, zorder=4))
            text(ax, x0 + 318 + wide + 8, y - 0.5, str(count), SOFT, 11.5, 5, ha="left", family=MONO)
    for k in range(8):
        x = 285 + 32 * k + (90 if k > 3 else 0)
        ax.add_patch(FancyBboxPatch((x, 26), chip, chip, boxstyle="round,pad=0,rounding_size=5", facecolor=tones[k], lw=0, zorder=4))
        text(ax, x + chip / 2, 36, str(k), BG, 9.5, 5, weight="bold")
    text(ax, 272, 36, "MLP", TEAL, 14, ha="right")
    text(ax, 489, 36, "CNN", VIOLET, 14, ha="right")
    ax.add_patch(Circle((698, 36), 7.5, facecolor="none", edgecolor=INK, lw=1.6, zorder=4))
    text(ax, 714, 36, "exit", INK, 14, ha="left")
    ax.add_patch(FancyBboxPatch((800, 29), 46, 14, boxstyle="round,pad=0,rounding_size=4", facecolor=AMBER, lw=0, zorder=4))
    text(ax, 856, 36, "count", AMBER, 14, ha="left")
    return fig


@figure(AGI, "gated_brain")
def gated_brain():
    """Brain sections as separate networks, with a gate on every connection between them."""
    fig, ax = stage(720)
    cx, cy, scale = 600, 390, 380
    soft(ax, cx, cy, 560, 420, TEAL, 0.16)
    x, y = np.meshgrid(np.linspace(-1.2, 1.2, 700), np.linspace(-1.2, 0.9, 620))
    smooth = gaussian_filter(brain_mask(x, y).astype(float), 5)
    ax.contourf(cx + x * scale, cy + y * scale * 0.92, smooth, levels=[0.5, 2], colors=[TEAL], alpha=0.035, zorder=2)
    for lw, share in ((8, 0.05), (4, 0.10), (1.4, 0.7)):
        ax.contour(cx + x * scale, cy + y * scale * 0.92, smooth, levels=[0.5], colors=[TEAL], linewidths=lw, alpha=share, zorder=3)
    regions = {"plan": (-0.62, 0.10, 58, AMBER), "move": (-0.12, 0.42, 52, MINT), "feel": (0.33, 0.33, 50, TEAL), "see": (0.74, -0.04, 58, VIOLET), "hear": (-0.22, -0.38, 50, MINT), "bind": (0.16, -0.02, 46, INK), "balance": (0.56, -0.60, 42, AMBER)}
    spots = {name: (cx + a * scale, cy + b * scale * 0.92, r, color) for name, (a, b, r, color) in regions.items()}
    names = list(spots)
    lit = {("see", "bind"), ("plan", "bind"), ("plan", "move"), ("hear", "bind")}
    for i, first in enumerate(names):
        for second in names[i + 1:]:
            (xa, ya, _, _), (xb, yb, _, _) = spots[first], spots[second]
            bow = 0.10 * np.array([yb - ya, xa - xb])
            path = bezier((xa, ya), np.array([xa * 2 + xb, ya * 2 + yb]) / 3 + bow, np.array([xa + xb * 2, ya + yb * 2]) / 3 + bow, (xb, yb))
            hot = (first, second) in lit or (second, first) in lit
            line(ax, path[:, 0], path[:, 1], AMBER if hot else "#54708a", 2.4 if hot else 1.0, 1.1 if hot else 0, 4.5 if hot else 4, 1 if hot else 0.65)
            if hot or not any(np.hypot(path[40, 0] - a, path[40, 1] - b) < r + 10 for a, b, r, _ in spots.values()):
                gx, gy = path[40]
                g = 10 if hot else 6.5
                ax.add_patch(Polygon([(gx - g, gy), (gx, gy + g), (gx + g, gy), (gx, gy - g)], closed=True, facecolor=mix(BG, AMBER, 0.5) if hot else PANEL, edgecolor=AMBER if hot else "#7f93a8", lw=1.3, zorder=5))
    for name, (x0, y0, r, color) in spots.items():
        plate(ax, x0, y0, r, color, 7, PANEL, 1.9, 0.8)
        if name in ("see", "hear"):  # convolution
            for layer, cells in enumerate((5, 4, 3)):
                cell = r * 0.098
                for a in range(cells):
                    for b in range(cells):
                        ax.add_patch(Rectangle((x0 + (-0.46, 0.06, 0.48)[layer] * r + (a - cells / 2) * cell, y0 + (b - cells / 2) * cell * 1.0), cell * 0.8, cell * 0.8, color=color, alpha=0.9 - 0.12 * ((a + b) % 3), lw=0, zorder=8))
        elif name in ("plan", "bind", "feel"):  # attention
            heat = np.random.default_rng(len(name) + int(r)).random((6, 6)) ** 2
            np.fill_diagonal(heat, 1)
            side = r * 1.05
            ax.imshow(heat, extent=(x0 - side / 2, x0 + side / 2, y0 - side / 2, y0 + side / 2), cmap=ramp(SURFACE, mix(BG, color, 0.55), color), zorder=8, aspect="auto", interpolation="nearest")
            segments(ax, [((x0 - side / 2 + side * k / 6, y0 - side / 2), (x0 - side / 2 + side * k / 6, y0 + side / 2)) for k in range(7)] + [((x0 - side / 2, y0 - side / 2 + side * k / 6), (x0 + side / 2, y0 - side / 2 + side * k / 6)) for k in range(7)], PANEL, 1.2, 1, 8.1)
        else:
            net(ax, x0, y0, r * 1.15, r * 0.95, (3, 4, 3), color, 8, r * 0.07, 0.7)
    for x0, y0, kind, target in ((1106, 520, "eye", "see"), (94, 190, "sound", "hear")):
        plate(ax, x0, y0, 56, INK, 7, PANEL, 1.6, 0.6)
        if kind == "eye":
            eye(ax, x0, y0, 72, 42, INK, 9, 1.8)
        else:
            sound(ax, x0, y0, 54, 58, INK, 9)
        a, b, r, _ = spots[target]
        away = np.array([x0 - a, y0 - b]) / np.hypot(x0 - a, y0 - b)
        end = np.array([a, b]) + away * (r + 6)
        begin = np.array([x0, y0]) - away * 60
        middle = (begin + end) / 2 + np.array([0, 26 if kind == "eye" else -26])
        flow(ax, bezier(begin, middle, middle, end), INK, 2.0, 0.9, 6, size=15)
    return fig


COVERS = {FAST: "idle_gpu", TASTE: "theorem_landscape", MEMES: "meme_spread", AGI: "signal_brain"}


def cover(slug: str, name: str) -> None:
    """A 1200 by 675 copy of the lead figure for the archive page and for link previews."""
    with Image.open(OUT / slug / f"{name}.png") as image:
        lead = image.convert("RGB")
    lead = lead.resize((WIDTH, round(lead.height * WIDTH / lead.width)), Image.LANCZOS)
    canvas = Image.new("RGB", (WIDTH, 675), BG)
    canvas.paste(lead, (0, (675 - lead.height) // 2))
    canvas.save(OUT / slug / "cover.png", dpi=(300, 300), optimize=True)


def main() -> None:
    words = sys.argv[1:]
    chosen = [entry for entry in FIGURES if not words or any(word in entry[1] for word in words)]
    assert chosen, f"no figure matches {words}"
    for slug, name, draw in chosen:
        path = OUT / slug / f"{name}.png"
        path.parent.mkdir(parents=True, exist_ok=True)
        fig = draw()
        fig.savefig(path, dpi=300, facecolor=BG, pil_kwargs={"optimize": True})
        plt.close(fig)
        if COVERS[slug] == name:
            cover(slug, name)
        print(f"{path.relative_to(ROOT).as_posix()} {path.stat().st_size / 1e6:.2f} MB", flush=True)


if __name__ == "__main__":
    main()
