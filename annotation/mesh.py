import argparse
import pickle
from pathlib import Path

import numpy as np

VERTEX_COUNT = 6890
RADII_CM = tuple(range(10))


def load_mesh(path):
    with np.load(path) as archive:
        vertices = archive["vertices"].astype(np.float32)
        faces = archive["faces"]
    if (
        vertices.shape != (VERTEX_COUNT, 3) or not np.isfinite(vertices).all()
        or faces.shape != (13776, 3) or faces.dtype.kind not in "iu"
        or faces.min() < 0 or faces.max() >= VERTEX_COUNT
        or not 1 < np.ptp(vertices[:, 1]) < 3
    ):
        raise ValueError("Expected canonical SMPL vertices in meters and triangle faces.")
    return vertices, faces.astype(np.uint16)


def brush_neighborhoods(vertices, faces):
    from scipy.sparse import csr_matrix
    from scipy.sparse.csgraph import dijkstra

    edges = np.concatenate((faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]))
    a, b = np.unique(np.sort(edges, axis=1), axis=0).T
    lengths = np.linalg.norm(vertices[a] - vertices[b], axis=1)
    graph = csr_matrix((lengths, (a, b)), shape=(VERTEX_COUNT, VERTEX_COUNT))
    neighbors, ends, offsets = [], [], [0]
    radii = np.asarray(RADII_CM) / 100
    for start in range(0, VERTEX_COUNT, 64):
        sources = np.arange(start, min(start + 64, VERTEX_COUNT))
        distances = dijkstra(graph, directed=False, indices=sources, limit=radii[-1])
        for source, row in zip(sources, distances):
            ids = np.flatnonzero(np.isfinite(row))
            ids = ids[np.argsort(row[ids], kind="stable")]
            ids = np.concatenate(([source], ids[ids != source]))
            neighbors.extend(ids.tolist())
            counts = np.searchsorted(row[ids], radii, side="right")
            counts[0] = 1
            ends.extend(counts.tolist())
            offsets.append(len(neighbors))
    return neighbors, ends, offsets


def main():
    parser = argparse.ArgumentParser(description="Convert a trusted SMPL model pickle to a browser mesh NPZ.")
    parser.add_argument("smpl_pickle", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with args.smpl_pickle.open("rb") as file:
        model = pickle.load(file, encoding="latin1")
    vertices = np.asarray(model["v_template"], dtype=np.float32)
    faces = np.asarray(model["f"])
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("wb") as file:
        np.savez_compressed(file, vertices=vertices, faces=faces)
    load_mesh(args.output)


if __name__ == "__main__":
    main()
