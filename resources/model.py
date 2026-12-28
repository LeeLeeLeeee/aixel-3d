"""Build validated unit meshes. The app supplies their world transforms."""
import json
import math
from pathlib import Path
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)


def mesh(vertices, faces):
    data = bpy.data.meshes.new("Geometry")
    data.from_pydata(vertices, [], faces)
    obj = bpy.data.objects.new("Part", data)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def lathe(profile):
    n = 20
    vertices = [(r * math.cos(i * math.tau/n)/2, r * math.sin(i * math.tau/n)/2, h-.5)
                for h, r in profile for i in range(n)]
    faces = [(n*j+i, n*j+(i+1)%n, n*(j+1)+(i+1)%n, n*(j+1)+i)
             for j in range(len(profile)-1) for i in range(n)]
    faces.extend([tuple(reversed(range(n))), tuple(range(len(vertices)-n, len(vertices)))])
    return mesh(vertices, faces)


def build(part):
    shape = part["shape"]
    ops = bpy.ops.mesh
    if shape == "gable":
        end = [(-.5,-.5),(.5,-.5),(.5,.2),(0,.5),(-.5,.2)]
        return mesh([(x,y,z) for y in (-.5,.5) for x,z in end],
                    [tuple(range(5)), tuple(range(9,4,-1))] +
                    [(i,i+5,(i+1)%5+5,(i+1)%5) for i in range(5)])
    if shape == "lathe":
        return lathe(part["profile"])
    if shape == "ball":
        ops.primitive_uv_sphere_add(segments=16, ring_count=10, radius=.5)
    elif shape in ("box", "roundBox"):
        ops.primitive_cube_add(size=1)
        if shape == "roundBox":
            bevel = bpy.context.object.modifiers.new("Edges", "BEVEL")
            bevel.width = .15
            bevel.segments = 2
    elif shape == "ring":
        ops.primitive_torus_add(major_radius=.43, minor_radius=.07, major_segments=24, minor_segments=8)
        obj = bpy.context.object
        obj.scale.z = 1/.14
        obj.rotation_euler.x = math.pi / 2
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    elif shape in ("cone", "cylinder"):
        ops.primitive_cone_add(vertices=20, radius1=.5, radius2=0 if shape=="cone" else .5, depth=1)
    else:
        raise ValueError("Unknown shape")
    return bpy.context.object


for part in json.loads(Path("parts.json").read_text(encoding="utf-8")):
    obj = build(part)
    obj.name = "Part_" + str(part["id"])
    obj.data.name = obj.name
    obj.data.materials.append(bpy.data.materials.new("Surface_" + str(part["id"])))

bpy.ops.export_scene.gltf(filepath=str(Path("model.glb").resolve()), export_format="GLB",
                          export_apply=True, export_animations=False, export_yup=True)
