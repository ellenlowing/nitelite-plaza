import bpy,numpy as np
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath='/tmp/w/m.fbx')
for o in bpy.data.objects: print(o.name,o.type,o.location[:],o.scale[:])
for a in bpy.data.actions: print(a.name,a.frame_range[:])
s=next(o for o in bpy.data.objects if o.type=='ARMATURE')
src=max(bpy.data.actions,key=lambda a:a.frame_range[1]-a.frame_range[0]); s.animation_data.action=src
if s.animation_data.action_slot is None: s.animation_data.action_slot=src.slots[0]
print(bpy.context.scene.render.fps,[b.name for b in s.pose.bones])
f0,f1=map(int,src.frame_range); N=[b.name for b in s.pose.bones]; R=[]
for f in range(f0,f1+1):
    bpy.context.scene.frame_set(f); R.append([list(s.matrix_world@b.head) for b in s.pose.bones])
R=np.array(R); np.savez('moc.npz',R=R,N=N,f0=f0)
i=lambda n:N.index('mixamorig:'+n)
for f in range(0,len(R),8):
    r=R[f]; print(f+f0,'hip',r[i('Hips')].round(2),'LF',r[i('LeftFoot')].round(2),'LT',r[i('LeftToeBase')][2].round(2),'RF',r[i('RightFoot')].round(2),'RT',r[i('RightToeBase')][2].round(2))
