"""Build the data behind the page background: seven model-organism proteomes drawn as living trees.

The input is a folder that holds Synthyra's public TMAP page for each organism, saved as
SLUG/tmap.html. Each page embeds, in its `atlas-data` script, the position of every protein on a
flat map and the spanning tree that joins them. The script reads both, orders each tree outward
from its middle, and packs all seven into one binary file with a JSON file that describes it.

Three choices serve the drawing and not the data. The flat map is lifted onto a shallow dome, with
a gentle fall toward the tips of the tree and a low swell across the map, so that a slow turn shows
some depth without bending the branches out of shape. Each tree is cut into at most 16 connected
limbs, numbered around the map, and a limb sets a protein's color. A trunk is drawn stronger than a
twig, by how many proteins hang from it. The script needs NumPy.

Each protein takes ten bytes, little-endian, and a protein always follows the one it hangs from:

    int16   x, y, z    position, with `unit` at the edge of the map
    uint16  parent     row of the parent within the same organism, and 0 for the root
    uint8   group      limb in the high four bits, trunk weight from 0 to 15 in the low four
    uint8   phase      steps from the root, with 255 at the deepest protein of the organism

Usage:

    python tools/build_proteome_canopy.py MODEL_ORGANISMS_FOLDER
"""

import base64
import hashlib
import json
import pathlib
import re
import sys

import numpy as np


ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "data"
SOURCE = ROOT.parent.parent / "Synthyra" / "pLM-Frontend" / "public" / "atlas" / "tmap" / "model-organisms"
PAYLOAD = re.compile(r'<script id="atlas-data" type="application/json">(.*?)</script>', re.DOTALL)

UNIT = 16000
LIMBS = 16
TOTAL_NODES, TOTAL_EDGES = 114058, 114051
RECORD = np.dtype([("place", "<i2", 3), ("parent", "<u2"), ("group", "u1"), ("phase", "u1")])

TEAL, SKY, INDIGO, VIOLET = (94, 234, 212), (125, 211, 252), (129, 140, 248), (196, 181, 253)
ORCHID, PINK, CORAL, AMBER = (240, 171, 252), (244, 114, 182), (252, 129, 129), (251, 182, 94)
YELLOW, LIME, LEAF, EMERALD = (253, 224, 71), (190, 242, 100), (134, 239, 172), (52, 211, 153)

# `world_pos` is where the middle of a tree sits: x in half widths of the window from its center, y
# in the same unit as `reach` going down the page, and z as distance behind the page. `reach` is the
# radius of the tree as a share of the square root of the window's area. `hues` run around the tree
# and close on themselves, so limbs that sit side by side have similar colors.
ORGANISMS = [
    {"slug": "homo-sapiens", "name": "Homo sapiens", "common_name": "Human", "count": 20659,
     "scroll_anchor": "top", "world_pos": [0.74, 0.02, 0.10], "reach": 0.47, "hues": [TEAL, SKY, VIOLET, AMBER]},
    {"slug": "mus-musculus", "name": "Mus musculus", "common_name": "Mouse", "count": 21852,
     "scroll_anchor": "top", "world_pos": [-0.92, 0.24, 0.16], "reach": 0.50, "hues": [VIOLET, PINK, AMBER, ORCHID]},
    {"slug": "arabidopsis-thaliana", "name": "Arabidopsis thaliana", "common_name": "Thale cress", "count": 27448,
     "scroll_anchor": "research", "world_pos": [0.16, 1.17, 0.30], "reach": 0.76, "hues": [EMERALD, LIME, TEAL, LEAF]},
    {"slug": "caenorhabditis-elegans", "name": "Caenorhabditis elegans", "common_name": "Roundworm", "count": 19804,
     "scroll_anchor": "company", "world_pos": [0.76, 2.68, 0.12], "reach": 0.50, "hues": [AMBER, CORAL, PINK, YELLOW]},
    {"slug": "drosophila-melanogaster", "name": "Drosophila melanogaster", "common_name": "Fruit fly", "count": 13826,
     "scroll_anchor": "company", "world_pos": [-0.78, 2.88, 0.06], "reach": 0.47, "hues": [INDIGO, ORCHID, SKY, VIOLET]},
    {"slug": "saccharomyces-cerevisiae", "name": "Saccharomyces cerevisiae", "common_name": "Baker's yeast", "count": 6066,
     "scroll_anchor": "academic", "world_pos": [0.74, 3.72, 0.04], "reach": 0.46, "hues": [YELLOW, AMBER, LIME, CORAL]},
    {"slug": "escherichia-coli-k12", "name": "Escherichia coli K-12", "common_name": "E. coli", "count": 4403,
     "scroll_anchor": "open-source", "world_pos": [-0.66, 4.12, 0.02], "reach": 0.48, "hues": [TEAL, SKY, INDIGO, EMERALD]},
]
# Where the camera sits on the world's y axis as each section of the home page crosses the middle of
# the window. A page without these sections moves down the same path at a steady pace.
CAMERA_PATH = [["top", 0.06], ["research", 1.30], ["company", 2.86], ["writing", 3.42], ["academic", 3.74], ["about", 3.92], ["open-source", 4.10]]


def read_map(page: pathlib.Path, organism: dict) -> tuple[np.ndarray, np.ndarray]:
    """Read one page and return the proteins' flat positions (count, 2) and the tree's edges (count - 1, 2)."""
    found = PAYLOAD.search(page.read_text(encoding="utf-8"))
    assert found, f"{page} holds no atlas-data payload"
    data = json.loads(found.group(1))
    count = organism["count"]
    assert data["slug"] == organism["slug"] and data["view"] == "tmap", f"{page} is not the TMAP of {organism['slug']}"
    assert data["nodeCount"] == count, f"{organism['slug']}: {data['nodeCount']} proteins, expected {count}"
    assert data["edgeCount"] == count - 1, f"{organism['slug']}: {data['edgeCount']} edges, expected {count - 1}"
    flat = np.frombuffer(base64.b64decode(data["arrays"]["xyU16"]), "<u2").reshape(-1, 2)  # (count, 2)
    edges = np.frombuffer(base64.b64decode(data["arrays"]["edgesU32"]), "<u4").reshape(-1, 2)  # (count - 1, 2)
    assert flat.shape == (count, 2) and edges.shape == (count - 1, 2) and edges.max() < count < 65536
    return flat.astype(np.float64), edges.astype(np.int64)


def walk(neighbors: list[list[int]], root: int) -> tuple[list[int], list[int], list[int]]:
    """Walk a tree breadth first and return the visiting order, each node's parent, and its steps from the root."""
    parent, steps = [-1] * len(neighbors), [0] * len(neighbors)
    parent[root] = root
    order = [root]
    for node in order:
        for other in neighbors[node]:
            if parent[other] < 0:
                parent[other] = node
                steps[other] = steps[node] + 1
                order.append(other)
    return order, parent, steps


def outward(count: int, edges: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Order the proteins outward from the middle of the tree's longest path.

    Returns the original row of each protein, its parent, and its steps from the root, all in drawing order.
    """
    neighbors: list[list[int]] = [[] for _ in range(count)]
    for a, b in edges.tolist():
        neighbors[a].append(b)
        neighbors[b].append(a)
    # The protein farthest from any start is one end of a longest path, and the farthest from that is the other.
    order, _, _ = walk(neighbors, 0)
    order, parent, steps = walk(neighbors, order[-1])
    root = order[-1]
    for _ in range(steps[root] // 2):
        root = parent[root]
    order, parent, steps = walk(neighbors, root)
    # Every protein reached over exactly count - 1 edges means one connected tree with no cycle.
    assert len(order) == count and len(edges) == count - 1, "the branches do not form one tree"
    rows = np.array(order)
    rank = np.empty(count, dtype=np.int64)
    rank[rows] = np.arange(count)
    local = rank[np.array(parent)[rows]]
    assert local[0] == 0 and (local[1:] < np.arange(1, count)).all(), "a protein comes before its parent"
    return rows, local, np.array(steps)[rows]


def hanging(parent: np.ndarray) -> np.ndarray:
    """Count the proteins that hang from each protein, itself included."""
    size = np.ones(len(parent), dtype=np.int64)
    for node in range(len(parent) - 1, 0, -1):
        size[parent[node]] += size[node]
    return size


def limbs(parent: np.ndarray, flat: np.ndarray) -> np.ndarray:
    """Cut the tree into at most LIMBS connected parts of similar size, numbered around the map."""
    count = len(parent)
    for share in np.arange(LIMBS, 2, -0.25):
        size, cut = np.ones(count, dtype=np.int64), [0]
        for node in range(count - 1, 0, -1):
            if size[node] >= count / share:
                cut.append(node)
            else:
                size[parent[node]] += size[node]
        if len(cut) <= LIMBS:
            break
    assert 2 < len(cut) <= LIMBS
    label = np.zeros(count, dtype=np.int64)
    names = {node: name for name, node in enumerate(cut)}
    for node in range(1, count):
        label[node] = names.get(node, label[parent[node]])
    middles = np.array([flat[label == name].mean(0) for name in range(len(cut))])  # (limbs, 2)
    around = np.argsort(np.argsort(np.arctan2(middles[:, 1], middles[:, 0])))
    return around[label]


def lift(flat: np.ndarray, phase: np.ndarray) -> np.ndarray:
    """Raise the flat map onto a shallow dome and return positions with the edge of the map at 1."""
    x, y = flat.T
    radius = np.hypot(x, y)
    dome = 0.20 * (1.0 - radius**2)
    fall = -0.12 * phase
    swell = 0.055 * (np.sin(3.1 * x + 1.3 * y) + np.cos(2.7 * y - 1.7 * x))
    z = dome + fall + swell
    return np.column_stack([x, y, z - z.mean()])


def wheel(hues: list[tuple[int, int, int]], count: int) -> list[list[int]]:
    """Blend the hues into `count` colors that close on themselves."""
    stops = np.array([*hues, hues[0]], dtype=np.float64)
    at = np.arange(count) * len(hues) / count
    return [[int(round(np.interp(spot, np.arange(len(stops)), stops[:, channel]))) for channel in range(3)] for spot in at]


def build(folder: pathlib.Path, organism: dict) -> tuple[np.ndarray, dict]:
    count = organism["count"]
    flat, edges = read_map(folder / organism["slug"] / "tmap.html", organism)
    rows, parent, steps = outward(count, edges)
    flat = flat[rows]
    flat -= (flat.max(0) + flat.min(0)) / 2
    flat /= np.hypot(*flat.T).max()
    phase = steps / steps.max()
    points = lift(flat, phase)  # (count, 3), in drawing order
    limb = limbs(parent, flat)
    weight = np.log(hanging(parent)) / np.log(count)

    record = np.zeros(count, dtype=RECORD)
    record["place"] = np.round(points * UNIT)
    record["parent"] = parent
    record["group"] = limb * 16 + np.round(weight * 15).astype(np.int64)
    record["phase"] = np.round(phase * 255)
    assert np.abs(points).max() <= 1.0

    lengths = np.linalg.norm(points - points[parent], axis=1)[1:]
    details = {
        "slug": organism["slug"],
        "name": organism["name"],
        "common_name": organism["common_name"],
        "count": count,
        "edge_count": count - 1,
        "unit": UNIT,
        # The longest branches of these maps cross at most a few twigs, so they are trunks and they stay.
        # The page leaves undrawn anything past this length, which would join two far regions.
        "longest": round(float(lengths.max()) * 1.01, 4),
        "depth": int(steps.max()),
        "palette": wheel(organism["hues"], int(limb.max()) + 1),
        "scroll_anchor": organism["scroll_anchor"],
        "world_pos": organism["world_pos"],
        "reach": organism["reach"],
    }
    print(
        f"{organism['slug']}: {count} proteins, {count - 1} branches, {limb.max() + 1} limbs, {steps.max()} steps deep, "
        f"branch length median {np.median(lengths):.4f} and longest {lengths.max():.4f} of the radius"
    )
    return record, details


def main(folder: pathlib.Path) -> None:
    records, organisms, offset = [], [], 0
    for organism in ORGANISMS:
        record, details = build(folder, organism)
        details |= {"offset_nodes": offset, "byte_offset": offset * RECORD.itemsize}
        records.append(record)
        organisms.append(details)
        offset += len(record)
    edge_total = sum(details["edge_count"] for details in organisms)
    assert offset == TOTAL_NODES and edge_total == TOTAL_EDGES, (offset, edge_total)
    packed = np.concatenate(records).tobytes()
    assert len(packed) == TOTAL_NODES * RECORD.itemsize == TOTAL_NODES * 10
    index = {
        "source": "Synthyra's public TMAP pages for seven model organisms",
        "total_nodes": TOTAL_NODES,
        "total_edges": TOTAL_EDGES,
        "bytes_per_node": RECORD.itemsize,
        "digest": hashlib.sha256(packed).hexdigest()[:10],
        "camera_path": CAMERA_PATH,
        "organisms": organisms,
    }
    (OUT / "proteome_canopy.bin").write_bytes(packed)
    text = json.dumps(index, separators=(",", ":")) + "\n"
    (OUT / "proteome_canopy.json").write_text(text, encoding="utf-8", newline="\n")
    print(f"{offset} proteins and {edge_total} branches in {len(packed)} bytes, described in {len(text)} bytes")


if __name__ == "__main__":
    assert len(sys.argv) <= 2, __doc__
    main(pathlib.Path(sys.argv[1]) if len(sys.argv) == 2 else SOURCE)
