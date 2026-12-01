"""Render a single orthographic 512px WebP from an export-urban manifest."""
import argparse
from itertools import product
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def add_environment(data, asset_path):
    terrain = data["terrain"]
    n = terrain["size"]
    x0, z0, x1, z1 = terrain["bounds"]
    heights = terrain["heights"]

    def elevation(x, z):
        gx = min(n - 1, max(0, (x - x0) / (x1 - x0) * (n - 1)))
        gz = min(n - 1, max(0, (z - z0) / (z1 - z0) * (n - 1)))
        col, row = min(n - 2, int(gx)), min(n - 2, int(gz))
        u, v = gx - col, gz - row
        index = row * n + col
        return ((1 - u) * heights[index] + u * heights[index + 1]) * (1 - v) + (
            (1 - u) * heights[index + n] + u * heights[index + n + 1]) * v

    def clip_polygon(points):
        for axis, bound, sign in [(0, x0, 1), (0, x1, -1), (1, z0, 1), (1, z1, -1)]:
            output = []
            if not points:
                break
            prev = points[-1]
            for point in points:
                outside = (point[axis] - bound) * sign < 0
                previous_outside = (prev[axis] - bound) * sign < 0
                if outside != previous_outside:
                    t = (bound - prev[axis]) / (point[axis] - prev[axis])
                    output.append(tuple(prev[i] + t * (point[i] - prev[i]) for i in range(2)))
                if not outside:
                    output.append(point)
                prev = point
            points = output
        return points

    def material(name, color, roughness=0.9):
        result = bpy.data.materials.new(name)
        result.diffuse_color = (*color, 1)
        result.use_nodes = True
        shader = result.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Base Color"].default_value = (*color, 1)
        shader.inputs["Roughness"].default_value = roughness
        return result

    def mesh(name, vertices, faces, style):
        if not faces:
            return
        model = bpy.data.meshes.new(name)
        model.from_pydata(vertices, [], faces)
        model.update()
        result = bpy.data.objects.new(name, model)
        bpy.context.collection.objects.link(result)
        model.materials.append(style)
        return result

    ground = material("Suelo sedimentario", (0.34, 0.29, 0.21))
    lawn = material("Áreas verdes OSM", (0.13, 0.21, 0.065))
    water = material("Agua OSM", (0.09, 0.17, 0.18), 0.37)
    asphalt = material("Asphalt003 · CC0", (0.24, 0.22, 0.18))
    paving = material("Vereda estimada", (0.54, 0.46, 0.34))
    material_path = Path(__file__).resolve().parents[1] / "public/experimentos/materiales/asphalt-base.jpg"
    image = asphalt.node_tree.nodes.new("ShaderNodeTexImage")
    image.image = bpy.data.images.load(str(material_path))
    shader = asphalt.node_tree.nodes.get("Principled BSDF")
    asphalt.node_tree.links.new(image.outputs["Color"], shader.inputs["Base Color"])
    response = asphalt.node_tree.nodes.new("ShaderNodeTexImage")
    response.image = bpy.data.images.load(str(material_path.with_name("asphalt-orm.jpg")))
    response.image.colorspace_settings.name = "Non-Color"
    channels = asphalt.node_tree.nodes.new("ShaderNodeSeparateColor")
    asphalt.node_tree.links.new(response.outputs["Color"], channels.inputs["Color"])
    asphalt.node_tree.links.new(channels.outputs["Green"], shader.inputs["Roughness"])
    asphalt.node_tree.links.new(channels.outputs["Blue"], shader.inputs["Metallic"])
    vertices = [(x0 + i * (x1 - x0) / (n - 1), -(z0 + j * (z1 - z0) / (n - 1)), heights[j * n + i])
                for j in range(n) for i in range(n)]
    faces = [(a, a + n, a + n + 1, a + 1) for j in range(n - 1) for i in range(n - 1)
             for a in [j * n + i]]
    mesh("DEM Terrarium", vertices, faces, ground)

    def cover(name, polygons, style, offset):
        points, faces = [], []
        for polygon in polygons:
            polygon = clip_polygon(polygon[:-1])
            first = len(points)
            points.extend((x, -z, elevation(x, z) + offset) for x, z in polygon)
            face = list(range(first, len(points)))
            if len(face) >= 3:
                faces.append(face)
        mesh(name, points, faces, style)

    cover("Parques y jardines", data["greens"], lawn, 0.16)
    cover("Cauces", data["waters"], water, 0.22)
    for paths in [False, True]:
        vertices, faces = [], []
        for road in data["roads"]:
            if road["path"] != paths:
                continue
            for (x, z), (nx, nz) in zip(road["points"], road["points"][1:]):
                dx, dz = nx - x, nz - z
                length = math.hypot(dx, dz)
                if length < 0.05:
                    continue
                if max(x, nx) < x0 or min(x, nx) > x1 or max(z, nz) < z0 or min(z, nz) > z1:
                    continue
                w = road["width"] / 2
                across = [(x - dz * w / length, z + dx * w / length),
                          (x + dz * w / length, z - dx * w / length),
                          (nx + dz * w / length, nz - dx * w / length),
                          (nx - dz * w / length, nz + dx * w / length)]
                across = clip_polygon(across)
                if len(across) < 3:
                    continue
                first = len(vertices)
                vertices.extend((u, -v, elevation(u, v) + 0.27) for u, v in across)
                faces.append(tuple(range(first, len(vertices))))
        streets = mesh("Sendas" if paths else "Calles", vertices, faces, paving if paths else asphalt)
        if streets:
            uv = streets.data.uv_layers.new(name="UV")
            for loop in streets.data.loops:
                x, y, _ = vertices[loop.vertex_index]
                uv.data[loop.index].uv = (x / 6, y / 6)

    # Export the shared ground once; A renders the same scene with baked lighting.
    selected = [obj for obj in bpy.context.scene.objects if obj.type == "MESH" and obj.name in
                {"DEM Terrarium", "Parques y jardines", "Cauces", "Sendas", "Calles"}]
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    for obj in selected:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(asset_path), use_selection=True, export_format="GLB")
    crown = material("Copas", (0.16, 0.27, 0.085))
    tree_points = [(x, z) for x, z in data["trees"] if x0 <= x <= x1 and z0 <= z <= z1][:500]
    if tree_points:
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1)
        template = bpy.context.object
        geometry = template.data
        geometry.materials.append(crown)
        bpy.data.objects.remove(template, do_unlink=True)
        for i, (x, z) in enumerate(tree_points):
            obj = bpy.data.objects.new(f"Árbol OSM {i}", geometry)
            bpy.context.collection.objects.link(obj)
            height = 4 + (i % 7) * 0.34
            obj.location = (x, -z, elevation(x, z) + height * 0.69)
            obj.scale = (height * 0.24, height * 0.21, height * 0.36)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--scale", type=float, default=370, help="orthographic meters per 512px tile")
    parser.add_argument("--grid", type=int, choices=range(1, 5), default=1)
    parser.add_argument("--margin", type=int, choices=range(0, 65), default=0)
    parser.add_argument("--samples", type=int, choices=range(1, 129), default=24)
    parser.add_argument("--environment", type=Path)
    parser.add_argument("--environment-glb", type=Path)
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

    if args.environment:
        environment = json.loads(args.environment.read_text())
        add_environment(environment, (args.environment_glb or args.output.with_name("environment.glb")).resolve())
        # Both viewers target the same terrain-relative datum.
        target.z = sum(environment["terrain"]["heights"]) / len(environment["terrain"]["heights"]) * 0.5
    else:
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
