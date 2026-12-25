"""Optional finish studies. Run blender -b -t 6 -P cad/respeaker-xvf3800/studio.py after make cad."""
from math import pi
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 16
scene.cycles.max_bounces = 4
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = 1440, 960
scene.render.resolution_percentage = 100
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.32, .34, .37)


def material(name, color, roughness=.55):
    mat = bpy.data.materials.new(name)
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = roughness
    return mat


def oak_finish():
    mat = material('Honey oak', (.5, .3, .15))
    tree = mat.node_tree
    nodes = tree.nodes
    coord = nodes.new('ShaderNodeTexCoord')
    scale = nodes.new('ShaderNodeVectorMath')
    scale.operation = 'MULTIPLY'
    scale.inputs[1].default_value = (2.5, 2.5, 14)
    grain = nodes.new('ShaderNodeTexNoise')
    grain.inputs['Scale'].default_value = 4
    grain.inputs['Detail'].default_value = 3
    grain.inputs['Distortion'].default_value = .25
    tint = nodes.new('ShaderNodeValToRGB')
    for stop, value, color in zip(tint.color_ramp.elements, (.26, .72),
                                  ((.28, .123, .047, 1), (.69, .425, .19, 1))):
        stop.position, stop.color = value, color
    link = tree.links.new
    link(coord.outputs['Generated'], scale.inputs[0])
    link(scale.outputs[0], grain.inputs[0])
    link(grain.outputs['Fac'], tint.inputs[0])
    link(tint.outputs[0], nodes['Principled BSDF'].inputs['Base Color'])
    return mat


white = material('Chalk', (.85, .825, .76))
frost = material('Opal', (.52, .59, .61), .4)
wood = oak_finish()
pipe = material('Frosted indicator', (.7, .7, .66))

board = material('Board', (.018, .04, .034))


def load_case():
    objects = {}
    for name in ['base', 'centre', 'diffuser', 'shoulder', 'mute', 'reset', 'indicator']:
        bpy.ops.wm.stl_import(filepath=str(ROOT / 'models' / (name + '.stl')))
        part = bpy.context.object
        part.data.materials.append({'base': wood, 'reset': wood, 'diffuser': frost, 'indicator': pipe}.get(name, white))
        if name == 'mute':
            part.location = (-53, 0, 4.5)
        elif name == 'reset':
            part.rotation_euler.y = pi / 2
            part.location = (51.78, 0, 7.965)
        elif name != 'base':
            part.rotation_euler.x = pi
            part.location.z = 14.2 if name == 'shoulder' else 16.6
        bpy.ops.object.shade_smooth_by_angle(angle=.45)
        objects[name] = part
    bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=50, depth=1.2, location=(0, 0, 10.4))
    objects['board'] = bpy.context.object
    objects['board'].data.materials.append(board)
    return objects


parts = load_case()
parts['indicator'].hide_render = True
base = parts['base']
bpy.ops.mesh.primitive_plane_add(size=3000, location=(0, 0, -.8))
bpy.context.object.data.materials.append(material('Stone', (.39, .37, .34)))


def point(obj, location):
    obj.location = location
    obj.rotation_euler = (Vector((0, 0, 9)) - Vector(location)).to_track_quat('-Z', 'Y').to_euler()


for location, size, power in [((110, 65, 170), 140, 320000), ((-110, -95, 100), 100, 170000)]:
    bpy.ops.object.light_add(type='AREA')
    area = bpy.context.object
    area.data.shape, area.data.size, area.data.energy = 'DISK', size, power
    point(area, location)
bpy.ops.object.camera_add()
scene.camera = bpy.context.object
scene.camera.data.lens = 72


def render(name, eye):
    point(scene.camera, eye)
    scene.render.filepath = str(ROOT / 'images' / (name + '.png'))
    bpy.ops.render.render(write_still=True)


render('oak', (-185, 204, 148))
scene.render.resolution_y = 600
render('mute', (-286, 55, 64))
render('reset', (286, 55, 64))
scene.render.resolution_y = 960
base.data.materials[0] = white
parts['reset'].data.materials[0] = white
render('white', (62, 268, 135))
base.data.materials[0] = wood
parts['reset'].data.materials[0] = wood
# A visual target only. An emissive surface cannot predict PLA scattering.
for obj in scene.objects:
    if obj.type == 'LIGHT':
        obj.data.energy *= .23
scene.world.color = (.07, .09, .13)
shader = frost.node_tree.nodes['Principled BSDF']
shader.inputs['Emission Color'].default_value = (.06, .72, 1, 1)
shader.inputs['Emission Strength'].default_value = 3.5
render('illuminated', (-40, 264, 137))

# Only the optional mute-light view has a drilled lid and installed pipe.
shader.inputs['Emission Strength'].default_value = 0
bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=.95, depth=2, location=(0, -16.2, 16.2))
drill = bpy.context.object
drill.hide_render = True
hole = parts['centre'].modifiers.new('Drilled guide', 'BOOLEAN')
hole.operation = 'DIFFERENCE'
hole.object = drill
parts['indicator'].hide_render = False
red = pipe.node_tree.nodes['Principled BSDF']
red.inputs['Emission Color'].default_value = (1, .012, .004, 1)
red.inputs['Emission Strength'].default_value = 4
render('muted', (-183, 202, 153))
