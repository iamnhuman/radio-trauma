"""Non-interactive Blender import test. Does not write to the user's settings."""
from pathlib import Path
import sys
import bpy
import bmesh

toyota = '--toyota' in sys.argv
source = Path(__file__).resolve().parents[1] / ('Toyota.glb' if toyota else 'RadioTrauma.glb')
bpy.ops.wm.read_factory_settings(use_empty=True)
result = bpy.ops.import_scene.gltf(filepath=str(source))
assert 'FINISHED' in result
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
assert len(meshes) == (2 if toyota else 25)
assert all(o.data.uv_layers and o.data.materials and len(o.data.polygons)>0 for o in meshes)
assert all(not o.data.validate(verbose=True) for o in meshes)
sizes = [tuple(im.size) for im in bpy.data.images]
assert sizes.count((2048,2048)) >= (1 if toyota else 2)
if toyota:
    assert (1920,1920) in sizes
for obj in meshes:
    surface = bmesh.new()
    surface.from_mesh(obj.data)
    assert all(e.is_manifold and e.is_contiguous for e in surface.edges), obj.name
    assert all(v.is_manifold for v in surface.verts), obj.name
    assert surface.calc_volume(signed=True)>0, obj.name
    surface.free()
print('Blender import OK',len(meshes),'meshes',sum(len(o.data.polygons) for o in meshes),'triangles')
