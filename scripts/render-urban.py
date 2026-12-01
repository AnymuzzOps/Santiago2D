"""Render a single orthographic 512px WebP from an export-urban manifest."""
import argparse
from itertools import product
import json
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--scale", type=float, default=370, help="orthographic meters per 512px tile")
    parser.add_argument("--grid", type=int, choices=range(1, 5), default=1)
    parser.add_argument("--margin", type=int, choices=range(0, 65), default=0)
    parser.add_argument("--samples", type=int, choices=range(1, 129), default=24)
    parser.add_argument("--center", type=float, nargs=2, metavar=("EAST", "SOUTH"))
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    if args.scale <= 0:
        parser.error("--scale must be positive")

    manifest = json.loads(args.manifest.read_text())
    bpy.ops.wm.read_factory_settings(use_empty=True)
    chunks = manifest["chunks"]
    if not chunks or any("bounds" not in chunk for chunk in chunks):
        raise ValueError("Generate a manifest with chunk bounds using export-urban.mjs")

    scene = bpy.context.scene
    if args.center:
        x, south = args.center
    else:
        x = (min(c["bounds"][0][0] for c in chunks) + max(c["bounds"][1][0] for c in chunks)) / 2
        south = (min(c["bounds"][0][2] for c in chunks) + max(c["bounds"][1][2] for c in chunks)) / 2
    y = -south
    target = Vector((x, y, 0))
    offset = Vector((150, -240, 330))
    camera_rotation = (-offset).to_track_quat("-Z", "Y")
    view = camera_rotation.inverted()
    resolution = args.grid * 512 + 2 * args.margin
    scale = args.scale * resolution / 512
    half = scale / 2
    visible = 0
    for chunk in chunks:
        bounds = chunk["bounds"]
        points = [view @ (Vector((east, -south_axis, up)) - target)
                  for east, up, south_axis in product(*zip(*bounds))]
        if any(min(point[axis] for point in points) > half
               or max(point[axis] for point in points) < -half for axis in (0, 1)):
            continue
        bpy.ops.import_scene.gltf(filepath=str(args.manifest.parent / chunk["name"]))
        visible += 1
    if not visible:
        raise ValueError("No urban chunks intersect the selected frame")

    bpy.ops.mesh.primitive_plane_add(size=max(6000, args.scale * 4), location=(x, y, -0.32))
    ground = bpy.data.materials.new("Suelo neutro Santiago2D")
    ground.diffuse_color = (0.56, 0.51, 0.42, 1)
    bpy.context.object.data.materials.append(ground)

    bpy.ops.object.camera_add(location=target + offset)
    camera = bpy.context.object
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = scale
    camera.rotation_euler = camera_rotation.to_euler()
    scene.camera = camera

    bpy.ops.object.light_add(type="SUN", location=target + Vector((-30, 30, 42)))
    sun = bpy.context.object
    sun.rotation_euler = (target - sun.location).to_track_quat("-Z", "Y").to_euler()
    sun.data.energy = 2.3
    sun.data.angle = 0.11
    world = bpy.data.worlds.new("Luz de ambiente")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.59, 0.69, 0.8, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.45
    scene.world = world

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = False
    scene.render.resolution_x = scene.render.resolution_y = resolution
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG" if args.output.suffix.lower() == ".png" else "WEBP"
    scene.render.image_settings.quality = 90
    scene.render.filepath = str(args.output.resolve())
    args.output.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.render.render(write_still=True)

    bpy.context.view_layer.update()
    frame = {
        "origin": manifest["origin"],
        "axes": manifest["axes"],
        "center": [x, -y],
        "projection": "local-orthographic",
        "orthographic_scale_m": scale,
        "meters_per_pixel": args.scale / 512,
        "grid": args.grid,
        "margin": args.margin,
        "view_matrix_blender": [list(row) for row in camera.matrix_world.inverted()],
        "width": resolution,
        "height": resolution,
        "provenance": manifest["provenance"],
    }
    args.output.with_suffix(".json").write_text(json.dumps(frame, indent=2))


if __name__ == "__main__":
    main()
