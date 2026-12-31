# Stage 1: bake a character's face-sprite textures + flat colours into export-ready EXP_* meshes (same method as the first Mii)
#   TEX_DIR=/path/tex OUT=/path/stage1.blend blender -b character.blend --python 1_bake_export_meshes.py
# The input blend is never overwritten (OUT must differ). Features left on "none" in the Mii Maker are skipped.
# Beards, mustaches and wrinkles are not exported, even when they are picked in the blend.
import bpy, numpy as np, os, json
sc=bpy.context.scene; m=bpy.data.objects["Mii Armature"]
if bpy.context.mode!='OBJECT': bpy.ops.object.mode_set(mode='OBJECT')     # the file may have been saved in pose mode
m.location=(0,0,0)     # a Mii that was nudged in the viewport (JC's was 15 cm low) would otherwise stand off its spot, in the floor when idle or walking
OUT=os.environ["TEX_DIR"]; os.makedirs(OUT,exist_ok=True)
BLEND_OUT=os.environ["OUT"]; assert os.path.abspath(BLEND_OUT)!=bpy.data.filepath
log={}
# 1. evaluate in a neutral pose, helper-mesh armature modifiers off (they double-pose the arms).
#    Not pose_position='REST': the "... picker" bones hold the chosen hair/head/eyes/mouth as pose offsets, and REST resets them to the default face.
for n in ("torso m weights","torso f weights"):
    for md in bpy.data.objects[n].modifiers:
        if md.type=='ARMATURE': md.show_viewport=False
for pb in m.pose.bones:
    pb.rotation_mode='QUATERNION'
ad=m.animation_data
saved={"action":ad.action if ad else None,"nla":[(t,t.mute) for t in ad.nla_tracks] if ad else [],"basis":[],"cons":[]}
if ad:
    ad.action=None
    for t in ad.nla_tracks: t.mute=True
for pb in m.pose.bones:
    if "picker" in pb.name: continue
    saved["basis"].append((pb,pb.matrix_basis.copy())); pb.matrix_basis.identity()
    for c in pb.constraints:
        if c.type in ('IK','COPY_ROTATION','COPY_TRANSFORMS','COPY_LOCATION','DAMPED_TRACK','STRETCH_TO'):
            saved["cons"].append((c,c.mute)); c.mute=True
bpy.context.view_layer.update()
g=bpy.data.node_groups["Color Control"]; go=[n for n in g.nodes if n.type=='GROUP_OUTPUT'][0]
C={k:tuple(go.inputs[k].default_value[:3]) for k in ("Shirt","Pants","Skin","Hair")}
body=bpy.data.objects["body"]; body_arm=[md for md in body.modifiers if md.type=='ARMATURE'][0]
state=body_arm.show_viewport; body_arm.show_viewport=False
bpy.context.view_layer.update(); dg=bpy.context.evaluated_depsgraph_get()
col=bpy.data.collections.get("Mii Export") or bpy.data.collections.new("Mii Export")
if col.name not in sc.collection.children: sc.collection.children.link(col)
IDX={}
parts=["body","head","hair","eye.L","eye.R","eyebrow.L","eyebrow.R","mouth","nose","makeup","glasses"]
def picked(n):               # a feature left on "none" evaluates to a stub with the "none" material
    return "none" not in {mt.name for mt in bpy.data.objects[n].evaluated_get(dg).data.materials if mt}
parts=[n for n in parts if picked(n)]
for n in parts:
    o=bpy.data.objects[n]; ev=o.evaluated_get(dg)
    me=bpy.data.meshes.new_from_object(ev,preserve_all_data_layers=True,depsgraph=dg); me.name="EXP_"+n
    e=bpy.data.objects.new("EXP_"+n,me); col.objects.link(e)
    e.parent=m; e.parent_type=o.parent_type
    if o.parent_type=='BONE': e.parent_bone=o.parent_bone
    e.matrix_parent_inverse=o.matrix_parent_inverse.copy(); e.location=o.location; e.rotation_euler=o.rotation_euler; e.rotation_mode=o.rotation_mode; e.scale=o.scale
    if n=="body":
        e.parent=None; e.matrix_world=o.matrix_world.copy()
        mod=e.modifiers.new("Armature",'ARMATURE'); mod.object=m
    IDX[n]=[p.material_index for p in me.polygons]
    if n=="nose":                # noses list skin and line art in either order: always make skin 0 and the line art 1
        art=[bool(mt) and mt.name.startswith("mii nose") for mt in me.materials]
        IDX[n]=[int(art[i]) for i in IDX[n]]
    me.materials.clear()
body_arm.show_viewport=state
def restore(n):
    me=bpy.data.objects["EXP_"+n].data
    for p,i in zip(me.polygons,IDX[n]): p.material_index=i
def flat(name,c):
    mt=bpy.data.materials.get(name) or bpy.data.materials.new(name); mt.use_nodes=True
    b=mt.node_tree.nodes.get("Principled BSDF"); b.inputs["Base Color"].default_value=(c[0],c[1],c[2],1); b.inputs["Roughness"].default_value=0.8
    return mt
mats={"mii_shirt":flat("mii_shirt",C["Shirt"]),"mii_pants":flat("mii_pants",C["Pants"]),"mii_skin":flat("mii_skin",C["Skin"]),"mii_hair":flat("mii_hair",C["Hair"])}
for n,sl in {"body":["mii_shirt","mii_pants"],"head":["mii_skin"],"hair":["mii_hair"]}.items():
    me=bpy.data.objects["EXP_"+n].data; me.materials.clear()
    for s in sl: me.materials.append(mats[s])
    restore(n)
for n in [p for p in parts if p not in ("body","head","hair")]:
    bpy.data.objects["EXP_"+n].data.materials.clear()
# 2. bake each sprite material (emission bake: colour + alpha) to a PNG, then swap in a simple textured material
sc.render.engine='CYCLES'; sc.cycles.samples=1; sc.cycles.device='CPU'
try: sc.cycles.use_denoising=False
except: pass
sc.render.bake.margin=4; sc.render.bake.use_clear=True
sprite_parts={"eye.L":("mii eye",512),"eye.R":("mii eye",512),"eyebrow.L":("mii eyebrow",512),"eyebrow.R":("mii eyebrow",512),"mouth":("mii mouth",1024),"nose":("mii nose",1024),"makeup":("mii makeup",1024),"glasses":("mii glasses",1024)}
def prep_temp(orig,img):
    t=orig.copy(); t.name="BAKE_"+orig.name; nt=t.node_tree
    pr=[n for n in nt.nodes if n.type=='BSDF_PRINCIPLED']; gtree=None
    if pr:
        pr=pr[0]; tree=nt
        out=[n for n in nt.nodes if n.type=='OUTPUT_MATERIAL' and any(l.from_node==pr for l in nt.links if l.to_node==n)][0]
    else:
        out=[n for n in nt.nodes if n.type=='OUTPUT_MATERIAL'][0]
        gn=[l.from_node for l in nt.links if l.to_node==out and l.from_node.type=='GROUP'][0]
        gn.node_tree=gn.node_tree.copy(); tree=gn.node_tree
        pr=[n for n in tree.nodes if n.type=='BSDF_PRINCIPLED'][0]; gtree=tree
    def src(inp):
        l=[l for l in tree.links if l.to_socket==pr.inputs[inp]]
        return (l[0].from_socket,None) if l else (None,pr.inputs[inp].default_value)
    cs=src("Base Color"); as_=src("Alpha")
    uvn=nt.nodes.new("ShaderNodeUVMap"); uvn.uv_map="UVMap"
    for n in nt.nodes:
        if n.type=='TEX_IMAGE' and not n.inputs["Vector"].is_linked: nt.links.new(uvn.outputs["UV"],n.inputs["Vector"])
    em=tree.nodes.new("ShaderNodeEmission")
    if gtree is None:
        for l in list(nt.links):
            if l.to_node==out: nt.links.remove(l)
        nt.links.new(em.outputs["Emission"],out.inputs["Surface"])
    else:
        gout=[n for n in tree.nodes if n.type=='GROUP_OUTPUT'][0]
        for l in list(tree.links):
            if l.to_node==gout: tree.links.remove(l)
        tree.links.new(em.outputs["Emission"],gout.inputs[0])
    tex=nt.nodes.new("ShaderNodeTexImage"); tex.image=img; nt.nodes.active=tex
    return t,tree,em,cs,as_,tex
def set_em(tree,em,s):
    for l in list(tree.links):
        if l.to_socket==em.inputs["Color"]: tree.links.remove(l)
    if s[0] is not None: tree.links.new(s[0],em.inputs["Color"])
    else:
        v=s[1]; em.inputs["Color"].default_value=(v[0],v[1],v[2],1) if hasattr(v,'__len__') else (v,v,v,1)
for part,(mn,res) in sprite_parts.items():
    if part not in parts: continue
    obj=bpy.data.objects["EXP_"+part]; me=obj.data; orig=bpy.data.materials[mn]
    restore(part)
    uvl=me.uv_layers["UVMap"]
    polys=[p for p in me.polygons if p.material_index==1] if part=="nose" else list(me.polygons)
    uvs=np.array([uvl.data[li].uv[:] for p in polys for li in p.loop_indices])
    lo=uvs.min(0); hi=uvs.max(0); span=np.maximum(hi-lo,1e-9)
    bk=me.uv_layers.get("BakeUV") or me.uv_layers.new(name="BakeUV")
    for p in me.polygons:
        for li in p.loop_indices:
            if part=="nose" and p.material_index!=1: bk.data[li].uv=(0.0,0.0)
            else: bk.data[li].uv=tuple((np.array(uvl.data[li].uv[:])-lo)/span)
    me.uv_layers.active=bk; bk.active_render=True
    imgs={}
    for kind in ("c","a"):
        im=bpy.data.images.new(f"bk_{part}_{kind}",res,res,alpha=False)
        im.colorspace_settings.name='sRGB' if kind=="c" else 'Non-Color'; imgs[kind]=im
    me.materials.clear()
    t,tree,em,cs,as_,tex=prep_temp(orig,imgs["c"])
    me.materials.append(t)
    if part=="nose": me.materials.append(t)
    restore(part)
    bpy.ops.object.select_all(action='DESELECT'); obj.select_set(True); bpy.context.view_layer.objects.active=obj
    for kind,s in (("c",cs),("a",as_)):
        tex.image=imgs[kind]; set_em(tree,em,s); t.node_tree.nodes.active=tex
        bpy.ops.object.bake(type='EMIT')
    c=np.array(imgs["c"].pixels[:],dtype=np.float32).reshape(res,res,4); a=np.array(imgs["a"].pixels[:],dtype=np.float32).reshape(res,res,4)
    fin=bpy.data.images.new(f"mii_{part}",res,res,alpha=True); fin.colorspace_settings.name='sRGB'
    rgba=c.copy(); rgba[...,3]=a[...,0]; name=f"mii_{part}"
    # Stubble is a "makeup" too, but the page paints every "makeup" material as pink blush. Blender renders it as plain black shading
    # (the bake leaves cyan in it), so give it that and a name of its own.
    if part=="makeup" and np.average(rgba[...,0],weights=rgba[...,3]+1e-9)<0.5: name="mii_stubble"; rgba[...,:3]=0
    fin.pixels.foreach_set(rgba.ravel()); fin.filepath_raw=f"{OUT}/mii_{part}.png"; fin.file_format='PNG'; fin.save(); fin.pack()
    me.uv_layers.remove(me.uv_layers["UVMap"]); me.uv_layers["BakeUV"].name="UVMap"
    fm=bpy.data.materials.new(name); fm.use_nodes=True; nt=fm.node_tree; pr=nt.nodes["Principled BSDF"]
    ti=nt.nodes.new("ShaderNodeTexImage"); ti.image=fin
    nt.links.new(ti.outputs["Color"],pr.inputs["Base Color"]); nt.links.new(ti.outputs["Alpha"],pr.inputs["Alpha"]); pr.inputs["Roughness"].default_value=0.8
    try: fm.blend_method='BLEND'
    except: pass
    me.materials.clear()
    if part=="nose": me.materials.append(mats["mii_skin"]); me.materials.append(fm)
    else: me.materials.append(fm)
    restore(part)
    log[part]=(round(float(rgba[...,3].mean()),3),round(float(rgba[...,:3].mean()),3))
    bpy.data.materials.remove(t); bpy.data.images.remove(imgs["c"]); bpy.data.images.remove(imgs["a"])
sc.render.engine='BLENDER_EEVEE'
for pb,mb in saved["basis"]: pb.matrix_basis=mb
for c,mu in saved["cons"]: c.mute=mu
for t,mu in saved["nla"]: t.mute=mu
if ad: ad.action=saved["action"]
bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
print("JSON>>"+json.dumps({"parts":parts,"log":log,"colors":C}))
