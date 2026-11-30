"""Slice a single padded Blender mosaic into a local orthographic WebP grid."""
import argparse
import json
from pathlib import Path

from PIL import Image


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mosaic", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    frame = json.loads(args.mosaic.with_suffix(".json").read_text())
    grid, margin = frame["grid"], frame["margin"]
    size = grid * 512 + 2 * margin
    if frame["projection"] != "local-orthographic" or not 1 <= grid <= 4 or not 0 <= margin <= 64:
        raise ValueError("Invalid orthographic frame manifest")
    directory = args.output
    directory.mkdir(parents=True, exist_ok=True)
    tiles = []
    with Image.open(args.mosaic) as image:
        if image.size != (size, size):
            raise ValueError("Mosaic dimensions do not match frame")
        for y in range(grid):
            for x in range(grid):
                left, top = margin + x * 512, margin + y * 512
                name = f"{x}-{y}.webp"
                image.crop((left, top, left + 512, top + 512)).save(directory / name, lossless=True)
                tiles.append({"x": x, "y": y, "url": name, "bytes": (directory / name).stat().st_size})
    manifest = {
        "version": 1, "projection": frame["projection"], "tileSize": 512, "columns": grid, "rows": grid,
        "frame": frame, "tiles": tiles,
    }
    (directory / "manifest.json").write_text(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
