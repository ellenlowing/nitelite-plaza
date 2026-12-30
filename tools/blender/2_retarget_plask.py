# Stage 2 for mocap from Plask (Mixamo skeleton, one FBX action per take): retarget it onto a baked Mii and add walk/stand.
# Same direction-aim method as 2_retarget_mocap.py, plus a twist on the spine/neck/head bones so torso and head turns show.
#   FBX=/path/mocap.fbx WALK_FROM=/path/Ellen.blend OUT=/path/stage2.blend [JUMPS=373:389:0.25] blender -b stage1.blend --python 2_retarget_plask.py
# JUMPS puts back jumps that Plask flattened: takeoff frame : landing frame : height in performer metres, comma-separated.
# ROOT_PATH replaces the take's sideways and forward/back movement with a path measured from the footage: a csv with one "x,y" row in
# performer metres per mocap frame (x = performer's left, y = away from the camera). Plask guesses depth badly from a single camera.
# CHEST_HANDS=353:358:369:373 joins the hands in front of the chest: start blending, joined, start leaving, back on the mocap.
# Three more numbers move the meeting point: the left wrist's x, y, z in the rest pose, in metres (the right one mirrors it).
# ARM_KEYS=arms.json overrides limb directions around given frames, where the mocap misread them or a move should be bigger (see dylan_arm_keys.json).
# A pass is for an arm unless it says "limb": "leg" or "limb": "torso" (see ro_pose_keys.json).
# EXTEND=379:398 drops the mocap after the first frame and holds that pose up to the second, for a take that Plask cut short; key the limbs over it.
# HAND_CAP=25 limits how far (degrees) a hand bends away from its forearm; Plask tends to over-bend the wrists.
# JOINTS=joints.npz takes the performer's joints from video_refine/ instead of the FBX (frame = video frame + 1). Its jumps are real, so the
# Mii's own mesh is then set on the floor in every frame, whatever touches it (shoes, knees, hands, belly), plus the measured jump height.
# PLANT=366:398 keeps the lower foot exactly on the floor between these frames, except during JUMPS.
import bpy, math, json, os
import numpy as np
from mathutils import Matrix, Vector
JOINTS = os.environ.get("JOINTS"); FBX = os.environ.get("FBX"); OUT = os.environ["OUT"]; WALK_FROM = os.environ["WALK_FROM"]
JUMPS = [tuple(float(v) for v in j.split(":")) for j in os.environ.get("JUMPS", "").split(",") if j]
CHEST = [float(v) for v in os.environ.get("CHEST_HANDS", "").split(":") if v]; MEET = CHEST[4:] or [0.10, -0.165, 0.70]
PATH = [[float(v) for v in l.split(",")] for l in open(os.environ["ROOT_PATH"]) if l.strip() and l[0] != "#"] if os.environ.get("ROOT_PATH") else None
EXTEND = [int(v) for v in os.environ.get("EXTEND", "").split(":") if v]
PLANT = [int(v) for v in os.environ.get("PLANT", "").split(":") if v]
HAND_CAP = math.radians(float(os.environ.get("HAND_CAP", "180")))
GROUND_WIN = int(os.environ.get("GROUND_WIN", "5"))      # frames either side used to find the floor
assert os.path.abspath(OUT) != bpy.data.filepath
sc = bpy.context.scene; m = bpy.data.objects["Mii Armature"]
with bpy.data.libraries.load(WALK_FROM, link=False) as (lib, dst):
    dst.actions = [a for a in lib.actions if a in ("walk", "stand")]
for a in bpy.data.actions: a.use_fake_user = True
before_o = set(bpy.data.objects); before_a = set(bpy.data.actions)
if not JOINTS: bpy.ops.import_scene.fbx(filepath=FBX)
new_o = [o for o in bpy.data.objects if o not in before_o]
acts = []
if not JOINTS:
    s = next(o for o in new_o if o.type == 'ARMATURE')
    acts = [a for a in bpy.data.actions if a not in before_a]
    src = max(acts, key=lambda a: a.frame_range[1] - a.frame_range[0])      # the other action is a 2-frame T-pose
    s.animation_data.action = src
    if s.animation_data.action_slot is None: s.animation_data.action_slot = src.slots[0]
    f0, f1 = int(src.frame_range[0]), int(src.frame_range[1])
P = "mixamorig:"
chain = [("hip", "Hips", "Spine"), ("spine.001", "Spine", "Spine1"), ("spine.002", "Spine1", "Spine2"),
         ("neck", "Neck", "Head"), ("head", "Head", "HeadTop_End"),
         ("collar.L", "LeftShoulder", "LeftArm"), ("bicep.L", "LeftArm", "LeftForeArm"), ("forearm.L", "LeftForeArm", "LeftHand"), ("hand.L", "LeftHand", "LeftHandMiddle1"),
         ("collar.R", "RightShoulder", "RightArm"), ("bicep.R", "RightArm", "RightForeArm"), ("forearm.R", "RightForeArm", "RightHand"), ("hand.R", "RightHand", "RightHandMiddle1"),
         ("thigh.L", "LeftUpLeg", "LeftLeg"), ("calf.L", "LeftLeg", "LeftFoot"), ("foot.L", "LeftFoot", "LeftToeBase"),
         ("thigh.R", "RightUpLeg", "RightLeg"), ("calf.R", "RightLeg", "RightFoot"), ("foot.R", "RightFoot", "RightToeBase")]
names = sorted({x for c in chain for x in c[1:]})
frames = []; AIR = None
if JOINTS:
    z = np.load(JOINTS); jn = [str(n) for n in z["J"]]; f0, f1 = 1, len(z["X"])
    frames = [{n: Vector(x[jn.index(n)]) - Vector((0, 0, float(z["FL"]))) for n in names} for x in z["X"]]; AIR = [float(v) for v in z["air"]]; HEAD_SIDE = [Vector(v) for v in z["head_side"]]
for f in range(f0, f1 + 1) if not JOINTS else ():
    sc.frame_set(f); frames.append({n: s.matrix_world @ s.pose.bones[P + n].head for n in names})
if EXTEND:
    frames = frames[:EXTEND[0] - f0 + 1]; frames += [{n: v.copy() for n, v in frames[-1].items()} for _ in range(EXTEND[1] - EXTEND[0])]; f1 = EXTEND[1]
if PATH:
    assert len(PATH) == len(frames), (len(PATH), len(frames))
    for w, (x, y) in zip(frames, PATH):
        shift = Vector((x - w["Hips"].x, y - w["Hips"].y, 0))
        for n in w: w[n] = w[n] + shift
ARMS = {}                                           # (frame, bone) -> (weight, direction)
if os.environ.get("ARM_KEYS"):
    for p in json.load(open(os.environ["ARM_KEYS"]))["passes"]:
        keys = p["keys"]; at = [k[0] for k in keys]; span = range(math.floor(at[0]) - 1, math.ceil(at[-1]) + 2)
        def lane(values): return lambda f: next((a + (b - a) * (f - t0) / (t1 - t0) for t0, t1, a, b in zip(at, at[1:], values, values[1:]) if t0 <= f <= t1), values[0] if f < at[0] else values[-1])
        def eased(fn, f): return (fn(f - 1) + fn(f) * 2 + fn(f + 1)) / 4
        weight = lane([float(len(k) > 1) for k in keys])
        limb = {"arm": ("bicep", "forearm", "hand"), "leg": ("thigh", "calf", "foot"), "torso": ("spine.001", "spine.002", "neck", "head")}[p.get("limb", "arm")]
        for i, bone in enumerate(limb):
            dirs = [Vector(k[min(i + 1, len(k) - 1)]).normalized() if len(k) > 1 else None for k in keys]
            if dirs[0] is None: dirs[0] = dirs[1]
            if dirs[-1] is None: dirs[-1] = dirs[-2]       # a pass that ends on a full key holds it to the end of the take
            for f in span: ARMS[f, f"{bone}.{p['side']}" if "side" in p else bone] = (eased(weight, f), eased(lane(dirs), f).normalized())
def smooth(u): u = min(max(u, 0.0), 1.0); return u * u * (3 - 2 * u)
def chest_hands(f): return min(smooth((f - CHEST[0]) / (CHEST[1] - CHEST[0])), 1 - smooth((f - CHEST[2]) / (CHEST[3] - CHEST[2]))) if CHEST else 0.0
def jump(f):
    for a, b, h in JUMPS:
        if a < f < b: u = (f - a) / (b - a); return 4 * h * u * (1 - u)
    return 0.0
toe = sum(((w["LeftToeBase"] - w["LeftFoot"]) + (w["RightToeBase"] - w["RightFoot"]) for w in frames), Vector())
flip = toe.y > 0                                    # the Mii faces -Y
Rz = Matrix.Rotation(math.pi, 3, 'Z') if flip else Matrix.Identity(3)
frames = [{n: Rz @ v for n, v in w.items()} for w in frames]
hips0 = frames[0]["Hips"].copy(); k = 0.431 / (float(z["hip_height"]) if JOINTS else hips0.z)      # Mii hip height / performer hip height
bones = m.data.bones; rest = {b.name: b.matrix_local.copy() for b in bones}
act = bpy.data.actions["baked mii animation"].copy(); act.name = "dance_1"; act.use_fake_user = True
driven = {c[0] for c in chain} | {"COG", "ctrl.torso"}       # ctrl.torso: the template's own animation sways it up to 14 degrees, on top of the mocap
cons = [("neck", "IK"), ("head", "Copy Rotation"), ("forearm.L", "IK"), ("forearm.R", "IK"), ("hand.L", "Copy Rotation"), ("hand.R", "Copy Rotation"),
        ("calf.L", "IK"), ("calf.R", "IK"), ("foot.L", "Copy Rotation"), ("foot.R", "Copy Rotation")]
for layer in act.layers:
    for st in layer.strips:
        for cb in st.channelbags:
            for fc in list(cb.fcurves):
                if not fc.data_path.startswith('pose.bones["'): continue
                bn = fc.data_path.split('"')[1]
                if bn in driven or (any(bn == c[0] for c in cons) and '.influence' in fc.data_path): cb.fcurves.remove(fc)
(m.animation_data or m.animation_data_create()).action = act
for pb in m.pose.bones: pb.rotation_mode = 'QUATERNION'
m.pose.bones["ctrl.torso"].matrix_basis.identity()
twist_of = {"hip": "hip", "spine.001": "mid", "spine.002": "chest", "neck": "neck", "head": "head"}
sax = {}                                            # each bone's local left-right axis (the Mii's left is +X)
for n in twist_of:
    v = rest[n].to_3x3().inverted() @ Vector((1, 0, 0)); i = max(range(3), key=lambda a: abs(v[a]))
    e = Vector((0, 0, 0)); e[i] = 1 if v[i] > 0 else -1; sax[n] = e
# Hands joined at the chest, solved on the Mii itself because its arms are much shorter than the performer's. Positions are in the rest pose, left side.
WRIST, PALM, ELBOW_OUT = Vector(MEET), Vector((-1, -0.1, 0.35)).normalized(), Vector((0.6, 0.1, -1))
LEN = {n: (bones[n].tail_local - bones[n].head_local).length for n in ("bicep.L", "forearm.L")}
def chest_arm(n, M, base_m):
    """Direction for an arm bone that brings this hand to the middle of the chest."""
    side = Vector((1 if n.endswith(".L") else -1, 1, 1)); body = M["spine.002"] @ rest["spine.002"].inverted(); turn = body.to_3x3()
    if n.startswith("collar"): return turn @ (bones[n].tail_local - bones[n].head_local).normalized()
    if n.startswith("hand"): return turn @ (PALM * side)
    wrist = body @ (WRIST * side); at = base_m.translation
    if n.startswith("forearm"): return (wrist - at).normalized()
    to = wrist - at; a, b = LEN["bicep.L"], LEN["forearm.L"]; c = min(to.length, (a + b) * 0.999); to.normalize()
    bend = math.acos(max(-1, min(1, (a * a + c * c - b * b) / (2 * a * c))))
    pole = turn @ (ELBOW_OUT * side); pole = (pole - to * pole.dot(to)).normalized()
    return to * math.cos(bend) + pole * math.sin(bend)
prev = {}; deltas = []; ankles = []
for fi, Wp in enumerate(frames):
    f = f0 + fi; M = {}
    delta = k * (Wp["Hips"] - Vector((hips0.x, hips0.y, 0))) - Vector((0, 0, 0.431))
    Mc = Matrix.Translation(delta) @ rest["COG"]; M["COG"] = Mc; M["ctrl.torso"] = Mc @ rest["COG"].inverted() @ rest["ctrl.torso"]
    sv = {"hip": Wp["LeftUpLeg"] - Wp["RightUpLeg"], "chest": Wp["LeftArm"] - Wp["RightArm"]}
    sv["mid"] = sv["hip"].normalized() + sv["chest"].normalized(); sv["neck"] = sv["head"] = sv["chest"]
    if AIR: sv["head"] = HEAD_SIDE[fi]; sv["neck"] = sv["chest"].normalized() + sv["head"]
    for n, a, b in chain:
        par = bones[n].parent.name
        if par not in M: M[par] = M[bones[par].parent.name] @ rest[bones[par].parent.name].inverted() @ rest[par]
        base_m = M[par] @ rest[par].inverted() @ rest[n]
        b3 = base_m.to_3x3().normalized()
        cur = b3 @ Vector((0, 1, 0)); d = (Wp[b] - Wp[a]).normalized()
        if n[:-2] in ("collar", "bicep", "forearm", "hand") and chest_hands(f) > 0: d = d.slerp(chest_arm(n, M, base_m), chest_hands(f))
        if n.startswith("hand"):
            arm = M[n.replace("hand", "forearm")].to_3x3().normalized() @ Vector((0, 1, 0)); bend = arm.angle(d)
            if bend > HAND_CAP: d = arm.slerp(d, HAND_CAP / bend)
        w, aim = ARMS.get((f, n), (0, None))
        if w > 0: d = d.slerp(aim, w)
        new3 = cur.rotation_difference(d).to_matrix() @ b3
        if n in twist_of:
            t = sv[twist_of[n]]; t = t - d * t.dot(d)
            if t.length > 1e-4:
                t.normalize(); side = new3 @ sax[n]
                new3 = Matrix.Rotation(math.atan2(side.cross(t).dot(d), side.dot(t)), 3, d) @ new3
        q = (b3.inverted() @ new3).to_quaternion()
        if n in prev and prev[n].dot(q) < 0: q.negate()      # stay on the same side, so in-between frames don't spin
        prev[n] = q.copy()
        pb = m.pose.bones[n]; pb.rotation_quaternion = q; pb.keyframe_insert("rotation_quaternion", frame=f)
        M[n] = Matrix.Translation(base_m.translation) @ new3.to_4x4()
    deltas.append(delta); ankles.append(min(M["foot.L"].translation.z, M["foot.R"].translation.z))
# Plask lets the whole body float up and down over a take, and the Mii's legs are not the performer's. So find the floor from the Mii's own
# lowest ankle around each frame, hold it at the rest pose's ankle height, and add the jumps on top.
def around(v, i): return v[max(0, i - GROUND_WIN):i + GROUND_WIN + 1]
floor = [min(around(ankles, i)) for i in range(len(ankles))]
floor = [sum(around(floor, i)) / len(around(floor, i)) for i in range(len(floor))]
if PLANT:
    raw = list(ankles)
    for a, b, h in JUMPS:                           # in the air the floor carries on from the takeoff to the landing
        for f in range(math.ceil(a), math.floor(b) + 1):
            u = (f - a) / (b - a); raw[f - f0] = ankles[math.floor(a) - f0] * (1 - u) + ankles[math.ceil(b) - f0] * u
    for i in range(len(floor)):
        w = min(smooth((f0 + i - PLANT[0]) / 5), 1 - smooth((f0 + i - PLANT[1]) / 5)); floor[i] += (raw[i] - floor[i]) * w
stand = rest["foot.L"].translation.z; pc = m.pose.bones["COG"]; inv = rest["COG"].to_3x3().inverted()
for i, d in enumerate(deltas):
    pc.location = inv @ (d + Vector((0, 0, stand - floor[i] + k * jump(f0 + i)))); pc.keyframe_insert("location", frame=f0 + i)
def lowest():
    dg = bpy.context.evaluated_depsgraph_get(); low = math.inf
    for o in bpy.data.objects:
        if not o.name.startswith("EXP_") or o.type != "MESH": continue
        ev = o.evaluated_get(dg); me = ev.to_mesh(); co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); ev.to_mesh_clear()
        M = np.array(ev.matrix_world); low = min(low, float((co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3])[:, 2].min()))
    return low
for bn, cn in cons:
    c = m.pose.bones[bn].constraints[cn]; c.influence = 0; c.keyframe_insert("influence", frame=f0)
if AIR:
    lift = []
    for i in range(len(deltas)): sc.frame_set(f0 + i); lift.append(k * AIR[i] - lowest())
    for i, l in enumerate(lift):
        sc.frame_set(f0 + i); pc.location = pc.location + inv @ Vector((0, 0, l)); pc.keyframe_insert("location", frame=f0 + i)
    print("lift", [round(l, 3) for l in lift[::10]])
sc.frame_start = f0; sc.frame_end = f1; sc.render.fps = 30
for o in new_o: bpy.data.objects.remove(o, do_unlink=True)
for a in acts: bpy.data.actions.remove(a)
bpy.ops.wm.save_as_mainfile(filepath=OUT)
print("JSON>>" + json.dumps({"range": [f0, f1], "flip": flip, "k": k, "floor_range": [min(floor) - stand, max(floor) - stand]}))
