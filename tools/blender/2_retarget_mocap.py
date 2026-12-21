# Stage 2: bring in the mocap, retarget it onto Jackie (same method as the first Mii), add walk/stand, preview, export
import bpy, math, json, os, sys
from mathutils import Matrix, Vector
FBX="/Users/ellenlo/Library/Application Support/com.RokokoElectronics.RokokoStudio/Exports/jk_mixamo.fbx"
ELLEN="/Users/ellenlo/mii-lobby/blends/Mii_Maker_for_4.1_v2_FIXEDARMS_Ellen.blend"
sc=bpy.context.scene; m=bpy.data.objects["Mii Armature"]
# walk + stand come from the first Mii's file (same rig, same bone names)
with bpy.data.libraries.load(ELLEN,link=False) as (src,dst):
    dst.actions=[a for a in src.actions if a in ("walk","stand")]
for a in bpy.data.actions: a.use_fake_user=True
bpy.ops.import_scene.fbx(filepath=FBX)
s=bpy.data.objects["mixamorig:Reference"]
src=s.animation_data.action
f0,f1=int(src.frame_range[0]),int(src.frame_range[1])
P="mixamorig:"
sc.frame_set(f0)
def W(n): return s.matrix_world@s.pose.bones[P+n].head
def WT(n): return s.matrix_world@s.pose.bones[P+n].tail
# which way does the performer face? Judge it from a planted, dancing frame - frame 1 is a calibration T-pose and the dance can turn her around.
sc.frame_set(100)
foot=W("LeftFoot"); toe=W("LeftToeBase")
face_flip=(toe.y-foot.y)>0          # the Mii faces -Y
sc.frame_set(f0)
Rz=Matrix.Rotation(math.pi,3,'Z') if face_flip else Matrix.Identity(3)
hips0=W("Hips"); k=0.431/hips0.z   # Mii hip height / mocap hip height
chain=[("hip","Hips","Spine"),("spine.001","Spine","Spine1"),("spine.002","Spine1","Spine2"),
("neck","Neck","Head"),("head","Head","@HeadTop"),
("collar.L","LeftShoulder","LeftArm"),("bicep.L","LeftArm","LeftForeArm"),("forearm.L","LeftForeArm","LeftHand"),("hand.L","LeftHand","LeftHandMiddle1"),
("collar.R","RightShoulder","RightArm"),("bicep.R","RightArm","RightForeArm"),("forearm.R","RightForeArm","RightHand"),("hand.R","RightHand","RightHandMiddle1"),
("thigh.L","LeftUpLeg","LeftLeg"),("calf.L","LeftLeg","LeftFoot"),("foot.L","LeftFoot","LeftToeBase"),
("thigh.R","RightUpLeg","RightLeg"),("calf.R","RightLeg","RightFoot"),("foot.R","RightFoot","RightToeBase")]
bones=m.data.bones
rest={b.name:b.matrix_local.copy() for b in bones}
base=bpy.data.actions["baked mii animation"]
act=base.copy(); act.name="dance_1"; act.use_fake_user=True
driven={c[0] for c in chain}|{"COG"}
cons=[("neck","IK"),("head","Copy Rotation"),("forearm.L","IK"),("forearm.R","IK"),("hand.L","Copy Rotation"),("hand.R","Copy Rotation"),("calf.L","IK"),("calf.R","IK"),("foot.L","Copy Rotation"),("foot.R","Copy Rotation")]
removed=0
for layer in act.layers:
    for st in layer.strips:
        for cb in st.channelbags:
            for fc in list(cb.fcurves):
                dp=fc.data_path
                if dp.startswith('pose.bones["'):
                    bn=dp.split('"')[1]
                    if bn in driven or (any(bn==c[0] for c in cons) and '.influence' in dp):
                        cb.fcurves.remove(fc); removed+=1
ad=m.animation_data or m.animation_data_create()
ad.action=act
for pb in m.pose.bones: pb.rotation_mode='QUATERNION'
def Wpt(n):
    if n=="@HeadTop": return Rz@WT("Head")
    return Rz@W(n)
names=set(x for c in chain for x in c[1:] if not x.startswith("@"))|{"Hips"}
for f in range(f0,f1+1):
    sc.frame_set(f)
    Wp={n:Rz@W(n) for n in names}; Wp["@HeadTop"]=Rz@WT("Head")
    M={}
    delta=k*Wp["Hips"]-Vector((0,0,0.431))
    b3=rest["COG"].to_3x3()
    pc=m.pose.bones["COG"]; pc.location=b3.inverted()@delta; pc.keyframe_insert("location",frame=f)
    Mc=Matrix.Translation(delta)@rest["COG"]
    M["COG"]=Mc; M["ctrl.torso"]=Mc@rest["COG"].inverted()@rest["ctrl.torso"]
    for n,a,b in chain:
        par=bones[n].parent.name
        if par not in M: M[par]=M[bones[par].parent.name]@rest[bones[par].parent.name].inverted()@rest[par]
        base_m=M[par]@rest[par].inverted()@rest[n]
        b3=base_m.to_3x3().normalized()
        cur=b3@Vector((0,1,0)); d=(Wp[b]-Wp[a]).normalized()
        R=cur.rotation_difference(d).to_matrix()
        new3=R@b3
        q=(b3.inverted()@new3).to_quaternion()
        pb=m.pose.bones[n]; pb.rotation_quaternion=q; pb.keyframe_insert("rotation_quaternion",frame=f)
        M[n]=Matrix.Translation(base_m.translation)@new3.to_4x4()
for bn,cn in cons:
    c=m.pose.bones[bn].constraints[cn]; c.influence=0; c.keyframe_insert("influence",frame=f0)
sc.frame_start=f0; sc.frame_end=f1; sc.render.fps=30
# tidy: keep only what the page uses, drop the imported mocap rig and the original (unused) actions
for n in list(bpy.data.actions.keys()):
    if n not in ("dance_1","walk","stand"):
        a=bpy.data.actions[n]; a.use_fake_user=False
m.animation_data.action=bpy.data.actions["dance_1"]
bpy.data.objects.remove(s,do_unlink=True)
for o in list(bpy.data.objects):
    if o.type=='ARMATURE' and o.name.startswith("mixamo"): bpy.data.objects.remove(o,do_unlink=True)
print("JSON>>"+json.dumps({"flip":face_flip,"removed":removed,"k":k,"range":[f0,f1],"hips0":list(hips0)}))
bpy.ops.wm.save_as_mainfile(filepath="/private/tmp/claude-501/s/648679702031/scratchpad/jk/jackie_stage2.blend")
