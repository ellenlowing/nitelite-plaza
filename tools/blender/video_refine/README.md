# Matching a mocap take to its video

For a take filmed from a low angle, where the mocap climbs off the floor, drops the jumps and misreads floor moves (first used on `killab`).
Run in one working folder holding `m.fbx`, `v.mp4` and MediaPipe's `pose.task` (pose_landmarker_heavy); needs bpy, numpy, scipy, jax, mediapipe, opencv.

1. `0_read_fbx.py` reads the mocap joints. `1_track.py` tracks the performer in the video.
2. `2_refine.py` (uses `solve.py`) works out the camera and bends the mocap to the video, with feet, knees and hands held on the floor. The frame offset
   (video frame = mocap frame + 10), the airborne windows and the floor windows at the top are for `killab`; set them per take.
3. `3_head.py` takes the head turns from the video and writes `final.npz` (`killab_joints.npz` here).
4. `JOINTS=final.npz HAND_CAP=25 WALK_FROM=... OUT=...` with `2_retarget_plask.py`, then `3_export_glb.py`.
5. `splice.py character.glb dance.glb out.glb` puts the dance on another character's glb.

Output frame = video frame (30 fps, from 0) + 1. On the page the character needs `keepLean: true`, and the head-lean fix in `postureFix` skipped too.

## JC

`jc_joints.npz` is his take, matched the same way (video frame = mocap frame - 1.5; knee drops, crouch and spin legs keyed by eye because the tracker swapped his legs).
Export: `JOINTS=jc_joints.npz HAND_CAP=25 ARM_KEYS=../jc_pose_keys.json WALK_FROM=... OUT=...` with `2_retarget_plask.py`, then `3_export_glb.py`.
`clear_head.py stage2.blend keys.json` made the arm keys: run it on a stage 2 blend exported without them. It bends raised arms as little as needed to keep the hands outside the Mii's head
(frame windows `WIN` at the top are his).
