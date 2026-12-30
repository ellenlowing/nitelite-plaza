# Stage 3: export the baked meshes with dance_1, walk and stand as a glb the lobby page can load
#   OUT=assets/character.glb blender -b stage2.blend --python 3_export_glb.py
import bpy, os, json
sc=bpy.context.scene; m=bpy.data.objects["Mii Armature"]
col=bpy.data.collections["Mii Export"]
if bpy.context.mode!='OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
for a in list(bpy.data.actions):
    if a.name not in ("dance_1","walk","stand"): bpy.data.actions.remove(a)
    else: a.use_fake_user=True
# The exporter resets un-keyed bones between actions, which puts the "... picker" bones (the chosen hair/head/eyes/mouth) back to the default
# face and sinks the mouth into the chin. Keying them in every action keeps the features on this character's own head.
pickers=[(pb,pb.location.copy()) for pb in m.pose.bones if "picker" in pb.name]
# The other bones under the head hold the size, tilt and place of the eyes, eyebrows, nose and mouth. Left un-keyed in walk and stand, they fall back to the
# plain Mii face there, and the face changes when a dance starts. So the dance's face is keyed in both.
m.animation_data.action=bpy.data.actions["dance_1"]; sc.frame_set(1)
face=[(pb,pb.matrix_basis.copy()) for pb in m.pose.bones["head"].children_recursive if "picker" not in pb.name]
for n in ("dance_1","walk","stand"):
    m.animation_data.action=bpy.data.actions[n]; f=int(bpy.data.actions[n].frame_range[0]); sc.frame_set(f)
    for pb,loc in pickers: pb.location=loc; pb.keyframe_insert("location",frame=f)
    for pb,basis in face if n!="dance_1" else ():
        pb.matrix_basis=basis; turn="rotation_quaternion" if pb.rotation_mode=='QUATERNION' else "rotation_euler"
        for path in ("location",turn,"scale"): pb.keyframe_insert(path,frame=f)
m.animation_data.action=bpy.data.actions["dance_1"]; sc.frame_set(1)
for o in bpy.data.objects: o.hide_render=False
bpy.ops.object.select_all(action='DESELECT')
for o in col.objects: o.select_set(True)
m.select_set(True); bpy.context.view_layer.objects.active=m
out=os.environ["OUT"]
r=bpy.ops.export_scene.gltf(filepath=out,use_selection=True,export_format='GLB',export_animations=True,export_animation_mode='ACTIONS',export_def_bones=True,export_force_sampling=True,export_frame_range=False,export_anim_slide_to_zero=False,export_apply=False,export_image_format='AUTO',export_skins=True,export_yup=True)
print("JSON>>"+json.dumps({"r":str(r),"size":os.path.getsize(out),"arm":[list(m.location),list(m.rotation_euler),list(m.scale)],"actions":[(a.name,a.use_fake_user,[round(x) for x in a.frame_range]) for a in bpy.data.actions]}))
