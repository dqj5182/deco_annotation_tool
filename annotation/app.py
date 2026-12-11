import argparse
from hashlib import sha256
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock

from flask import Flask, Response, abort, jsonify, render_template, request, send_file
from PIL import Image, UnidentifiedImageError
from werkzeug.utils import secure_filename
import numpy as np

from .mesh import RADII_CM, VERTEX_COUNT, brush_neighborhoods, load_mesh

REPO = Path(__file__).resolve().parents[1]
IMAGE_TYPES = {".jpg", ".jpeg", ".png", ".webp"}


def create_app(images_dir, output_dir):
    vertices, faces = load_mesh(REPO / "annotation/smpl_template.npz")
    neighbors, ends, offsets = brush_neighborhoods(vertices, faces)
    mesh_json = json.dumps({
        "vertices": vertices.round(6).ravel().tolist(), "faces": faces.ravel().tolist(),
        "radii": RADII_CM, "neighbors": neighbors, "ends": ends, "offsets": offsets,
    }, separators=(",", ":"))

    output_dir.mkdir(parents=True, exist_ok=True)
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 24 * 1024 * 1024
    save_lock = Lock()

    def image_path(name):
        path = images_dir / name
        if path.suffix.lower() not in IMAGE_TYPES or not path.is_file():
            abort(404)
        return path

    def read_mask(path):
        if path.exists():
            with np.load(path, allow_pickle=False) as archive:
                mask = archive["contact"]
                semantic = archive["semantic"]
                names = archive["label_names"].tolist()
            if semantic.shape != (VERTEX_COUNT,) or semantic.dtype.kind != "U":
                abort(422, "Invalid SMPL semantic labels")
            labels = [{"name": name, "vertices": np.flatnonzero(semantic == name).tolist()} for name in names]
            metadata = json.dumps(labels, separators=(",", ":")).encode() if labels else b""
        else:
            legacy = path.with_suffix(".npy")
            if not legacy.exists():
                return [], [], None
            with legacy.open("rb") as file:
                mask = np.load(file, allow_pickle=False)
                metadata = file.read()
            labels = json.loads(metadata or b"[]")
        if mask.shape != (VERTEX_COUNT,) or not np.isin(mask, [0, 1]).all():
            abort(422, "Invalid SMPL binary mask")
        return np.flatnonzero(mask).tolist(), labels, sha256(mask.tobytes() + metadata).hexdigest()

    @app.get("/")
    def index():
        return render_template("index.html")

    @app.get("/api/mesh")
    def mesh():
        return Response(mesh_json, mimetype="application/json")

    @app.get("/api/tasks")
    def task_list():
        return jsonify([
            {"image": path.name, "complete": any((output_dir / (path.name + ext)).is_file() for ext in (".npz", ".npy"))}
            for path in sorted(images_dir.iterdir()) if path.is_file() and path.suffix.lower() in IMAGE_TYPES
        ])

    @app.post("/api/images")
    def upload():
        photo = request.files.get("image")
        if not photo or not photo.filename:
            return jsonify(error="Choose an image to upload."), 400
        original = Path(photo.filename)
        suffix = original.suffix.lower()
        if suffix not in IMAGE_TYPES:
            return jsonify(error="Choose a JPG, PNG, or WebP image."), 400
        try:
            with Image.open(photo.stream) as decoded:
                if decoded.format != {".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".webp": "WEBP"}[suffix]:
                    raise ValueError()
                decoded.verify()
            photo.stream.seek(0)
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError, UnidentifiedImageError):
            return jsonify(error="The file is not a valid image of the selected type."), 400
        stem = secure_filename(original.stem)[:120] or "image"
        with save_lock, NamedTemporaryFile(dir=images_dir, delete=False) as file:
            temp = Path(file.name)
            try:
                photo.save(file)
                file.flush()
                path = images_dir / (stem + suffix)
                serial = 1
                while path.exists():
                    serial += 1
                    path = images_dir / f"{stem}-{serial}{suffix}"
                temp.replace(path)
            finally:
                temp.unlink(missing_ok=True)
        return jsonify(image=path.name, complete=False), 201

    @app.get("/api/tasks/<name>/image")
    def image(name):
        return send_file(image_path(name))

    @app.route("/api/tasks/<name>", methods=["GET", "PUT"])
    def annotation(name):
        image_path(name)
        path = output_dir / (name + ".npz")
        with save_lock:
            ids, labels, revision = read_mask(path)
            if request.method == "PUT":
                data = request.get_json()
                ids = data.get("vertices") if isinstance(data, dict) else None
                if not isinstance(ids, list) or len(ids) > VERTEX_COUNT or any(
                    type(i) is not int or not 0 <= i < VERTEX_COUNT for i in ids
                ):
                    return jsonify(error="Invalid SMPL vertex IDs."), 400
                if data.get("revision") != revision:
                    return jsonify(error="This mask changed in another tab. Reload to edit it."), 409
                labels = data.get("labels", [])
                if not isinstance(labels, list) or len(labels) > 256:
                    return jsonify(error="Invalid semantic labels."), 400
                available = set(ids)
                names = set()
                for label in labels:
                    if not isinstance(label, dict):
                        return jsonify(error="Invalid semantic label."), 400
                    name, members = label.get("name"), label.get("vertices")
                    if (not isinstance(name, str) or not name.strip() or len(name) > 80
                            or name.casefold() in names or not isinstance(members, list)
                            or any(type(i) is not int or i not in available for i in members)):
                        return jsonify(error="Invalid semantic label or vertex assignment."), 400
                    names.add(name.casefold())
                    available.difference_update(members)
                labels = [{"name": label["name"], "vertices": sorted(set(label["vertices"]))} for label in labels]
                label_names = [label["name"] for label in labels]
                width = max((len(label) for label in label_names), default=1)
                semantic = np.full(VERTEX_COUNT, "", dtype=f"<U{width}")
                for label in labels:
                    semantic[label["vertices"]] = label["name"]
                metadata = json.dumps(labels, separators=(",", ":")).encode() if labels else b""
                mask = np.zeros(VERTEX_COUNT, dtype=np.uint8)
                mask[ids] = 1
                with NamedTemporaryFile(dir=output_dir, delete=False) as file:
                    temp = Path(file.name)
                    try:
                        np.savez_compressed(file, contact=mask, semantic=semantic, label_names=np.asarray(label_names, dtype=str))
                        file.flush()
                        temp.replace(path)
                    finally:
                        temp.unlink(missing_ok=True)
                revision = sha256(mask.tobytes() + metadata).hexdigest()
        return jsonify(vertices=ids, labels=labels, revision=revision)

    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Paint SMPL vertex contact for the images in example_images.")
    parser.add_argument("--port", type=int, default=0, help="Local port (default: automatically assigned)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("--port must be between 0 and 65535")
    create_app(REPO / "example_images", REPO / "output").run(port=args.port)
