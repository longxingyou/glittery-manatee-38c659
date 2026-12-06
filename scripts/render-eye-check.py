import bpy
import math
from mathutils import Vector

SRC = r"C:/Projects/my-website/glittery-manatee-38c659/public/models/cabin-cat4.glb"
OUT = r"C:/Projects/my-website/glittery-manatee-38c659/scripts/assets/eye-check"

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
scene = bpy.context.scene
scene.frame_set(1)
bpy.context.view_layer.update()
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 48
scene.cycles.use_denoising = True
scene.render.resolution_x = 900
scene.render.resolution_y = 900
scene.view_settings.view_transform = 'Standard'

# 世界：略暗的中性灰，眼睛的高光才看得清。
world = bpy.data.worlds.new('World')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.22, 0.23, 0.25, 1.0)
world.node_tree.nodes['Background'].inputs[1].default_value = 0.45

def add_area(name, loc, energy, size, color):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = energy
    data.shape = 'DISK'
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    obj.location = loc
    bpy.context.collection.objects.link(obj)
    track = obj.constraints.new('TRACK_TO')
    target = bpy.data.objects.new(name + 'Target', None)
    target.location = (1.3, 0.0, 3.2)
    bpy.context.collection.objects.link(target)
    track.target = target
    track.track_axis = 'TRACK_NEGATIVE_Z'
    track.up_axis = 'UP_Y'

add_area('Key', (4.0, 3.0, 5.2), 220, 4.0, (1.0, 0.97, 0.93))
add_area('Fill', (4.5, -3.5, 3.2), 80, 4.0, (0.82, 0.9, 1.0))
add_area('Rim', (1.2, 0.0, 6.0), 90, 3.0, (1.0, 0.98, 0.95))

cam_data = bpy.data.cameras.new('Cam')
cam_data.type = 'ORTHO'
cam = bpy.data.objects.new('Cam', cam_data)
bpy.context.collection.objects.link(cam)
scene.camera = cam
target = bpy.data.objects.new('CamTarget', None)
target.location = (1.45, 0.0, 3.2)
bpy.context.collection.objects.link(target)
track = cam.constraints.new('TRACK_TO')
track.target = target
track.track_axis = 'TRACK_NEGATIVE_Z'
track.up_axis = 'UP_Y'

views = {
    'front': ((6.0, 0.0, 3.2), 0.75),
    'threequarter': ((5.2, 3.0, 3.5), 0.85),
    'wide': ((6.0, 0.0, 2.6), 2.2),
}
for name, (pos, ortho) in views.items():
    cam.location = pos
    cam_data.ortho_scale = ortho
    bpy.context.view_layer.update()
    scene.render.filepath = f'{OUT}-{name}.png'
    bpy.ops.render.render(write_still=True)
    print('rendered', name)
