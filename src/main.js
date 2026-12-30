import * as THREE from 'three/webgpu';
import { attribute, mix, normalGeometry, positionGeometry, smoothstep, step, texture, triplanarTexture, uniform, vec2 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const statusEl = document.getElementById('status');
const errEl = document.getElementById('err');
const params = new URLSearchParams(location.search);
const CHAR_DEFS = [   // the lobby's characters: each has its own model, mocap dance and choreography settings
  { id: 'ellen', file: 'mii.glb', label: 'Ellen', def: { startFrame: 158, endFrame: 463, syncEnd: 463, introFrom: 8, beatFrames: 18.15 },
    // her own tee: brown, short sleeves, print on the chest (traced from her reference video)
    wrists: 25,      // her mocap holds both wrists bent about 45 degrees the whole time; straightenWrists() takes that out
    slimArms: 0.8,   // forearms this much thinner, to match her upper arms
    clearArms: true, // her arms brush through her body in the run-up, waiting and walking; clearArms() moves them just outside it
    tee: { color: 0x7a4a42, print: 'ellen-tee.png' },
    pants: { color: 0x3d3838 } },      // wide charcoal pants, gathered at the ankle
  // Jackie danced to Planet Bump (103 BPM) in the reference video: his own beat is 30*60/103 = 17.476 frames. The synced start is the
  // mocap frame (65) that lands half a beat before an eight-count "1" of that song (found by matching the video's audio to the track
  // and the video to the mocap by motion). He dances two eight-counts from there (to 345), then cools down to 402.
  // The mocap starts with his back to the camera and turns around by frame ~44, which reads as a twisted body, so the run-up starts at 44. `rev` resets older saves.
  // height: how tall he stands next to Ellen (6'1" to her 5'1"); stretchBody() adds it to the legs, torso and arms, never the head.
  { id: 'jackie', file: 'jackie.glb', label: 'Jackie', height: 73 / 61, def: { startFrame: 65, endFrame: 402, syncEnd: 345, introFrom: 44, beatFrames: 17.476, rev: 3 } },
  // Dylan also danced to Planet Bump in his reference video (its audio starts 33.79 s into the track, and mocap frame f is video time (f - 2.25) / 30 s).
  // The synced start (82) is half a beat before the eight-count "1" at 2.94 s; two eight-counts take him to 362, then he jumps and settles.
  // travelGain: his steps cover twice the ground the shared travel setting gives, so his slides read like they do in the video.
  // keepLean: his forward leans are real moves (the crouch at 7 s, the fist swing at 9 s), so the lean fix leaves his torso alone.
  { id: 'dylan', file: 'dylan.glb', label: 'Dylan', height: 73 / 61, def: { startFrame: 82, endFrame: 403, syncEnd: 362, introFrom: 12, beatFrames: 17.476 }, travelGain: 2, keepLean: true,
    // his outfit from photos of him battling: big washed pink tee with a faint grain, loose slate pants that stop above black socks, black shoes with three white
    // stripes, and the green event wristband on his right wrist
    tee: { color: 0xecb0b4, loose: true, grain: 0.15, wristband: 0x4fc95a },
    pants: { color: 0x39434f, shape: 'straight', shoes: { color: 0x17171a, stripes: 0xf2f2ee } } },
  // Killab's reference video plays a song we don't have: 101.9 BPM by its snares, so 17.664 mocap frames a beat. Mocap frame f is video time
  // (f - 1) / 30 s. The kick that opens an eight-count falls at 0.85 s (frame 26.5; the beat drops exactly one eight-count later), so that is his "1".
  // Our dances start 1.5 beats before the kick on the song's "1" (`lead`, plus SONG_ONE), which is before his take begins. So his synced start is one
  // eight-count in, at 141, and `introSync` plays the frames before it at the song's tempo too: he is on the beat from his first frame.
  // The dance runs to 457, a few steps into his walk up to the camera, and `walkOff` carries that walk on instead of pulling him back. The joints were matched to the video (tools/blender/video_refine), so his head's lean is
  // real as well as his torso's: keepLean 'all'.
  { id: 'killab', file: 'killab.glb', label: 'Killab', height: 61.8 / 61, def: { startFrame: 141, endFrame: 457, syncEnd: 457, introFrom: 2, beatFrames: 17.664, rev: 3 }, introSync: true, walkOff: true, hatTrick: true, keepLean: 'all',
    // his outfit from Ellen's reference photos: purple baseball cap worn backwards, white tank top, loose grey sweats over black shoes
    cap: { color: 0x5c34a8 },
    muscle: 1,       // a slightly bigger build: 0 is the plain Mii body
    tee: { color: 0xf0efea, tank: true },
    pants: { color: 0x6b737d, shape: 'sweats', shoes: { color: 0x131316 } } },
  // Ro danced to Planet Bump too (his video's audio starts 33.457 s into the track, and mocap frame f is video time (f - 3) / 30 s).
  // Two eight-counts from half a beat before the "1" at 3.27 s take him to 372, then he jumps: his heels meet at 383, on the next "1".
  // hidden: out of the lobby for now (his model isn't loaded either); delete the flag to bring him back.
  { id: 'ro', file: 'ro.glb', label: 'Ro', hidden: true, height: 1.7 / 1.549, def: { startFrame: 92, endFrame: 398, syncEnd: 372, introFrom: 12, beatFrames: 17.476 } },
  // The same Ro with his second take, also to Planet Bump: his video's audio starts 49.026 s into the track, mocap frame f is video time (f - 3) / 30 s.
  // The "1" at 1.68 s puts the synced start at 45; two eight-counts take him to 324, then his hands come down from behind his head.
  { id: 'ro2', file: 'ro2.glb', label: 'Ro 2', height: 1.7 / 1.549, def: { startFrame: 45, endFrame: 339, syncEnd: 324, introFrom: 5, beatFrames: 17.476, rev: 2 } },
].filter(c => !c.hidden);
const CYPHER = params.get('cypher') !== '0';      // dance cypher: dancers ring the floor and take turns in the middle (?cypher=0 for the free-roam lobby)
const CYPHER_R = 2.8;                               // ring radius, metres
const DANCER_COUNT = Math.min(Math.max(parseInt(params.get('n') || String(CHAR_DEFS.length), 10) || 1, 1), 40);   // one of each character; ?n=6 brings doubles back

// ---------- tunables ----------
const WALK_SPEED = 0.75;      // m/s, matched to the walk cycle's stride
const WALK_ELBOW_RELAX = 1.0;   // 0 = original walk elbows, 1 = same bend as idle
const TURN_SPEED = 7.0;       // rad/s
const ARRIVE_DIST = 0.06;
const FADE = 0.25;            // crossfade seconds
const FLOOR_RADIUS = 9;
// music + choreography sync
// defaults come from settings.json (committed with the site); anything saved in this browser wins
const FILE_DEFAULTS = await fetch('./settings.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
const SAVED = { ...FILE_DEFAULTS, ...JSON.parse(localStorage.getItem('miiSync2') || '{}') };
const SAVED_CAM = JSON.parse(localStorage.getItem('miiCam') || 'null') || FILE_DEFAULTS.cam || null;
// the song: tempo and first-beat offset come from analysing the track; downbeat/phrase/nudge are tuned by ear
const SONG = { id: 'planet_bump', title: 'PLANET BUMP (feat. DJ AURA)', file: 'planet_bump.m4a', bpm: 103, offset: 0.03 };
let BPM = SONG.bpm, DETECTED_OFFSET = SONG.offset;
let BEAT = 60 / BPM, BAR = BEAT * 4;
// choreography settings are per character (older settings files kept Ellen's at the top level)
for (const c of CHAR_DEFS) {
  const raw = SAVED.chars?.[c.id], ok = raw && (!c.def.rev || raw.rev === c.def.rev);
  const sv = (ok ? raw : null) ?? (c.id === 'ellen' ? { startFrame: SAVED.startFrame, endFrame: SAVED.endFrame, syncEnd: SAVED.syncEnd, introFrom: SAVED.introFrom } : {});
  c.tune = { ...c.def };
  for (const k of Object.keys(c.def)) if (sv[k] != null) c.tune[k] = sv[k];
}
let startFrame = params.has('start') ? parseInt(params.get('start'), 10) : CHAR_DEFS[0].tune.startFrame; // choreography begins here in the mocap
let endFrameSel = params.has('end') ? parseInt(params.get('end'), 10) : CHAR_DEFS[0].tune.endFrame;       // last frame of the choreography
let syncEnd = CHAR_DEFS[0].tune.syncEnd;       // where the music-synced choreography ends; frames after it up to endFrame are a cooldown
let introFrom = CHAR_DEFS[0].tune.introFrom;    // first mocap frame of the run-up (frames before it are skipped, e.g. the T-pose)
let intro = SAVED.intro ?? true;                // play the mocap frames before startFrame as a run-up that lands on the synced start
let wander = SAVED.wander ?? true;              // after the dance, walk to a random nearby spot (and dance again on arrival)
const WANDER_MIN = 1.5, WANDER_MAX = 3.5;      // metres
let loopDance = SAVED.loop ?? false;          // false: dance once, then ease back to idle
const RETURN_TIME = 1.0;                       // seconds for the body to settle from the last dance pose back to idle
const ENTER_TIME = 0.5;                        // seconds to move from idle into the first dance pose
const STAGGER = 0.04, MAX_STAGGER = 0.3;       // per-joint delay down the skeleton (torso leads, hands/head follow)
const SETTLE_K = 7.5;
const settle = x => 1 - Math.exp(-x) * (1 + x + 0.5 * x * x);        // ease with zero slope at both ends of the blend
const SETTLE_NORM = settle(SETTLE_K);                          // spring stiffness of the ease (critically damped)
const MOCAP_BEAT_FRAMES = 18.15;   // Ellen's dance's own beat, measured from the mocap (~99 BPM); every character's rate is scaled from this
const autoSpeed = () => MOCAP_BEAT_FRAMES / (30 * BEAT);   // playback rate that lines the mocap beat up with the song
// the song's timing tune (older settings files kept it at the top level)
const tune0 = SAVED.songs?.[SONG.id] ?? { beatShift: SAVED.beatShift, phrase: SAVED.phrase, nudgeMs: SAVED.nudgeMs, lead: SAVED.lead, speed: SAVED.speed };
if (tune0.bpm) { BPM = tune0.bpm; BEAT = 60 / BPM; BAR = BEAT * 4; }              // tempo/offset the user tapped in win over the analysis
if (tune0.offset != null) DETECTED_OFFSET = tune0.offset;
let speed = tune0.speed ?? autoSpeed();
let leadBeats = tune0.lead ?? 0.5;             // dance starts this many beats before the downbeat (0.5 = the "and" count)
let beatShift = tune0.beatShift ?? 0;          // which beat of the grid counts as the downbeat (0-3)
let travel = SAVED.travel ?? 0.35;              // 0..1: fraction of the mocap's horizontal travel (steps forward/back/sideways) kept while dancing
let footFix = SAVED.footFix ?? 0.85;           // 0..1: how much to level out toes-down feet (heels off the floor) while planted
let leanFix = SAVED.leanFix ?? 0.5;             // 0..1: how much to straighten the forward torso lean
let phrase = tune0.phrase ?? 0;                // 0/1: which bar of the pair is the "1" of the eight-count
let nudgeMs = tune0.nudgeMs ?? 0;              // fine grid shift
const gridOffset = () => DETECTED_OFFSET + beatShift * BEAT + nudgeMs / 1000;
const LOOP_BLEND_FRAMES = 10; // blend the end of the loop back into its first pose

// ---------- renderer / scene ----------
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
await renderer.init();
const backend = renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL2 (fallback)';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fd8ee);
scene.fog = new THREE.Fog(0x9fd8ee, 18, 40);

const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.1, 100);
const ZOOM = parseFloat(params.get('zoom') || '1');
camera.position.set(0, 0.9 + 5.3 * ZOOM, 9.5 * ZOOM);
camera.lookAt(0, 0.9, 0);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.9, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 2; controls.maxDistance = 24;
controls.maxPolarAngle = Math.PI * 0.47;       // keep the camera above the floor
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
if (SAVED_CAM && !params.has('zoom')) { camera.position.fromArray(SAVED_CAM.pos); controls.target.fromArray(SAVED_CAM.target); }
controls.update();
const camState = () => ({ pos: camera.position.toArray().map(v => +v.toFixed(3)), target: controls.target.toArray().map(v => +v.toFixed(3)) });
controls.addEventListener('end', () => localStorage.setItem('miiCam', JSON.stringify(camState())));

// ---------- music clock ----------
const audio = new Audio('./assets/' + SONG.file); audio.loop = false; audio.preload = 'auto'; audio.volume = 0.8;
let virtualT = 0;                                   // runs before music starts so the beat grid is continuous
// The song loops, but this clock keeps counting up, so a dance that crosses the loop carries on. Each pass counts as a whole number of eight-counts
// (Planet Bump is 31 of them, plus 0.05 s), which keeps the beat grid lined up with the audio on every pass.
let loopBase = 0;                                   // clock time at which the current pass of the song began
const songLength = () => Math.max(1, Math.round((audio.duration || 144.52) / EIGHT)) * EIGHT;
const musicTime = () => (audio.paused ? virtualT : loopBase + audio.currentTime);
const nextBar = t => (Math.floor((t - gridOffset()) / BAR) + 1) * BAR + gridOffset();
// next moment the choreography may start: `leadBeats` before a downbeat, and far enough ahead for the crossfade
let EIGHT = BEAT * 8;
const clipStartFrame = () => (intro ? Math.min(Math.max(1, introFrom), startFrame) : startFrame);   // mocap frame the built clip begins on
const introClip = () => (startFrame - clipStartFrame()) / 30;       // seconds of mocap before the synced start
const introReal = () => introClip();                                          // run-up plays at the mocap's own speed (1x), so it is not part of the music fit
const introOf = t => (t.startFrame - (intro ? Math.min(Math.max(1, t.introFrom), t.startFrame) : t.startFrame)) / 30;   // same, for any character's settings
// choreography may only begin `leadBeats` before the "1" of an eight-count, with enough run-up for the crossfade
const nextDanceStart = t => {
  const g = gridOffset() + phrase * BAR;
  const k = Math.ceil((t + leadBeats * BEAT + FADE - g) / EIGHT);
  return g + k * EIGHT - leadBeats * BEAT;
};

scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb4c8, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 1.7);
sun.position.set(4, 9, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 30 });
scene.add(sun);

// Plaza floor: pale checker in a disc, like a lobby rug
function checkerTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    g.fillStyle = (x + y) % 2 ? '#d6e2ee' : '#bccddf';
    g.fillRect(x * 128, y * 128, 128, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(FLOOR_RADIUS, FLOOR_RADIUS);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const floor = new THREE.Mesh(
  new THREE.CircleGeometry(FLOOR_RADIUS, 64).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.9 })
);
floor.receiveShadow = true;
scene.add(floor);
const rim = new THREE.Mesh(
  new THREE.RingGeometry(FLOOR_RADIUS, FLOOR_RADIUS + 0.35, 64).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x4fb3e6, roughness: 0.6 })
);
rim.position.y = 0.002;
scene.add(rim);

// click marker
const marker = new THREE.Mesh(
  new THREE.RingGeometry(0.16, 0.22, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, depthWrite: false })
);
marker.position.y = 0.01; marker.visible = false;
scene.add(marker);

const selectRing = new THREE.Mesh(
  new THREE.RingGeometry(0.42, 0.5, 40).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0xffd23c, transparent: true, opacity: 0.9, depthWrite: false })
);
selectRing.position.y = 0.012;
scene.add(selectRing);

// ---------- load the Mii ----------
// per-character context: the helpers below (prepClips, buildDance, postureFix, groundClamp...) read these
let gltf, clipsByName, rig = null, probe = null, danceNames, clips, ctx = null;
function useChar(ch) { ctx = ch; gltf = ch.gltf; clipsByName = ch.clipsByName; rig = ch.rig; probe = ch.probe; danceNames = ch.danceNames; clips = ch.clips; }
const CHARS = [];
for (const c of CHAR_DEFS) {
  const g = await new GLTFLoader().loadAsync('./assets/' + c.file + '?v=' + Date.now());
  CHARS.push({ ...c, gltf: g, clipsByName: Object.fromEntries(g.animations.map(a => [a.name, a])), rig: null, probe: null, clips: null,
    danceNames: g.animations.map(a => a.name).filter(n => /^dance_\d+$/.test(n)) });
}
let A = CHARS[0];                                   // the active character: the one the Sync tools edit (the selected dancer's)
const loadTune = ch => { ({ startFrame, endFrame: endFrameSel, syncEnd, introFrom } = ch.tune); };
const storeTune = ch => { Object.assign(ch.tune, { startFrame, endFrame: endFrameSel, syncEnd, introFrom }); };
function withChar(ch, fn) {                         // run fn with another character's settings and clips in place
  storeTune(A); loadTune(ch); useChar(ch);
  try { return fn(); } finally { storeTune(ch); loadTune(A); useChar(A); }
}
storeTune(A);          // (also picks up ?start= / ?end= for the first character)
useChar(A);

// ---------- height ----------
// Every Mii is modelled at the same height. A character with a `height` is made taller here, on load: the legs, torso and arms get longer
// while the head, hands, shoes, shoulders and all widths keep their size, and his clips are refitted to the longer body.
const SHOE_TOP = 0.10, CROTCH = 0.47, CHEST = 0.70;      // T-pose heights: legs stretch between the first two, the torso between the last two
const SHOULDER_X = 0.10, WRIST_X = 0.41;                 // T-pose distances from the middle: the arms stretch between these
const TORSO_SHARE = 0.8, ARM_SHARE = 0.6;                // how much the torso and arms lengthen compared with the legs (1 = the same proportion)
const HANDS_NEAR = 0.15, HANDS_FAR = 0.24;               // wrists closer than this meet where they did before; further apart, the longer arms reach out
function headTop(root) {
  root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(root.getObjectByName('EXP_head'), true).max.y;
}
// bend an arm (upper arm, forearm, hand) so the wrist lands on `to`, keeping the elbow's plane and the way the hand points
function reach([upper, fore, hand], to) {
  const at = o => o.getWorldPosition(new THREE.Vector3()), hq = hand.getWorldQuaternion(new THREE.Quaternion());
  const turn = (b, r) => {                                // rotate a bone by a world-space rotation
    const w = b.getWorldQuaternion(new THREE.Quaternion()).premultiply(r);
    b.quaternion.copy(b.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(w)); b.updateWorldMatrix(false, true);
  };
  const S = at(upper), E = at(fore), H = at(hand), a = S.distanceTo(E), b = E.distanceTo(H);
  const dist = THREE.MathUtils.clamp(S.distanceTo(to), Math.abs(a - b) + 1e-3, a + b - 1e-3);
  const u = S.sub(E), w = H.sub(E), axis = new THREE.Vector3().crossVectors(u, w);
  if (axis.lengthSq() > 1e-10) {
    const bend = Math.acos(THREE.MathUtils.clamp((a * a + b * b - dist * dist) / (2 * a * b), -1, 1));
    turn(fore, new THREE.Quaternion().setFromAxisAngle(axis.normalize(), bend - u.angleTo(w)));
  }
  const S1 = at(upper);
  turn(upper, new THREE.Quaternion().setFromUnitVectors(at(hand).sub(S1).normalize(), to.clone().sub(S1).normalize()));
  hand.quaternion.copy(fore.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(hq)); hand.updateWorldMatrix(false, true);
}
function stretchBody(ch, addY) {
  const root = ch.gltf.scene, before = SkeletonUtils.clone(root);
  root.updateMatrixWorld(true);
  const kLeg = 1 + addY / ((CROTCH - SHOE_TOP) + TORSO_SHARE * (CHEST - CROTCH));
  const kTorso = 1 + (kLeg - 1) * TORSO_SHARE, kArm = 1 + (kLeg - 1) * ARM_SHARE;
  const span = (v, a, b) => Math.min(Math.max(v, a), b) - a;
  const shift = (p, out) => out.set(                      // how far a point of the T-pose moves
    Math.sign(p.x) * span(Math.abs(p.x), SHOULDER_X, WRIST_X) * (kArm - 1),
    span(p.y, SHOE_TOP, CROTCH) * (kLeg - 1) + span(p.y, CROTCH, CHEST) * (kTorso - 1), 0);
  const d = new THREE.Vector3(), v = new THREE.Vector3(), n = new THREE.Vector3();
  // 1) the skin, and the T-pose it is bound to
  const bones = new Map(), done = new Set();              // bone -> how far its joint moves
  root.traverse(o => {
    if (!o.isSkinnedMesh) return;
    const { position: P, normal: N } = o.geometry.attributes;
    if (!done.has(P)) {
      done.add(P);
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i); shift(v, d);
        n.fromBufferAttribute(N, i);
        if (Math.abs(v.x) > SHOULDER_X && Math.abs(v.x) < WRIST_X) n.x /= kArm;
        if (v.y > SHOE_TOP && v.y < CROTCH) n.y /= kLeg; else if (v.y > CROTCH && v.y < CHEST) n.y /= kTorso;
        n.normalize(); N.setXYZ(i, n.x, n.y, n.z);
        v.add(d); P.setXYZ(i, v.x, v.y, v.z);
      }
      P.needsUpdate = N.needsUpdate = true;
      o.geometry.computeBoundingBox(); o.geometry.computeBoundingSphere();
    }
    o.skeleton.bones.forEach((b, i) => {
      const inv = o.skeleton.boneInverses[i];
      if (done.has(inv)) return;
      done.add(inv);
      v.setFromMatrixPosition(inv.clone().invert()); shift(v, d);
      if (!bones.has(b)) bones.set(b, d.clone());
      inv.multiply(new THREE.Matrix4().makeTranslation(-d.x, -d.y, -d.z));
    });
  });
  // 2) the joints. Below the hip and the chest this is the whole change; the head's children all move with it
  const q = new THREE.Quaternion(), moved = new Map();
  const head = root.getObjectByName('head');
  for (const [b, off] of bones) {
    const from = bones.get(b.parent);
    if (!from || b.parent === head) continue;
    b.parent.getWorldQuaternion(q).invert();
    d.copy(off).sub(from).applyQuaternion(q);
    if (d.length() > 1e-5) moved.set(b, d.clone());
  }
  const hip = root.getObjectByName('hip'); hip.position.add(bones.get(hip));
  for (const [b, by] of moved) b.position.add(by);
  // 3) the clips: same moves on the longer body, with the feet as high off the floor as they were
  const A0 = new THREE.AnimationMixer(before), A1 = new THREE.AnimationMixer(root);
  const arm = (r, s) => ['bicep', 'forearm', 'hand'].map(x => r.getObjectByName(x + s));
  const rigs = [before, root].map(r => ({ r, hip: r.getObjectByName('hip'), feet: ['L', 'R'].map(s => r.getObjectByName('foot' + s)), chest: r.getObjectByName('spine002'), arms: ['L', 'R'].map(s => arm(r, s)) }));
  const [was, now] = rigs, W = o => o.getWorldPosition(new THREE.Vector3());
  const low = r => Math.min(...r.feet.map(f => W(f).y));
  for (const clip of ch.gltf.animations) {
    const old = clip.clone();                             // what the original body plays
    for (const t of clip.tracks) {
      const by = t.name.endsWith('.position') && moved.get(root.getObjectByName(t.name.slice(0, -9)));
      if (!by) continue;
      t.values = t.values.slice();                        // clips can share key data
      for (let i = 0; i < t.values.length; i += 3) { t.values[i] += by.x; t.values[i + 1] += by.y; t.values[i + 2] += by.z; }
    }
    const nF = Math.round(clip.duration * 30) + 1, times = new Float32Array(nF);
    const live = [now.hip, ...now.arms.flat()], tracks = live.map(b => clip.tracks.find(t => t.name === b.name + (b === now.hip ? '.position' : '.quaternion')));
    if (tracks.some(t => !t)) continue;
    const vals = tracks.map(t => new Float32Array(nF * t.getValueSize()));
    const a0 = A0.clipAction(old, before), a1 = A1.clipAction(clip, root), keep = live.map(b => b.quaternion.clone());
    a0.play(); a1.play();
    const near = [];                                      // per frame: 1 = hands together, 0 = apart; eased so the arms never snap between the two
    for (let f = 0; f < nF; f++) {
      a0.time = Math.min(f / 30, clip.duration); A0.update(0); before.updateMatrixWorld(true);
      near.push(1 - THREE.MathUtils.smoothstep(W(was.arms[0][2]).distanceTo(W(was.arms[1][2])), HANDS_NEAR, HANDS_FAR));
    }
    const ease = f => { let sum = 0, tot = 0; for (let k = -6; k <= 6; k++) { const w = Math.exp(-k * k / 12); sum += w * near[Math.min(Math.max(f + k, 0), nF - 1)]; tot += w; } return sum / tot; };
    for (let f = 0; f < nF; f++) {
      const time = times[f] = Math.min(f / 30, clip.duration);
      a0.time = a1.time = time; A0.update(0); A1.update(0);
      live.forEach((b, k) => keep[k].copy(b.quaternion));
      before.updateMatrixWorld(true); root.updateMatrixWorld(true);
      const h = was.hip.position;
      v.set(h.x * kLeg, now.hip.position.y + low(was) - low(now), h.z * kLeg).toArray(vals[0], f * 3);   // steps grow with the legs
      const hold = Math.max(near[f], ease(f));
      if (hold > 1e-3) now.arms.forEach((a, k) => {
        const to = was.chest.worldToLocal(W(was.arms[k][2]));
        reach(a, W(a[2]).lerp(now.chest.localToWorld(to), hold));
      });
      now.arms.flat().forEach((b, k) => b.quaternion.toArray(vals[k + 1], f * 4));
      live.forEach((b, k) => b.quaternion.copy(keep[k])); // the mixer skips bones whose keys don't change, so hand them back as it left them
    }
    a0.stop(); a1.stop(); A0.uncacheClip(old); A1.uncacheClip(clip);
    tracks.forEach((t, k) => { t.times = times; t.values = vals[k]; });
  }
  ch.legs = kLeg;
  console.info(`stretchBody: ${ch.label} +${addY.toFixed(3)} m, legs x${kLeg.toFixed(2)}, torso x${kTorso.toFixed(2)}, arms x${kArm.toFixed(2)}`);
}

// ---------- slimmer arms ----------
// A Mii's upper arm thins out as it hangs down from the T-pose while the forearm keeps its full width, so a bare arm steps out at the elbow.
// `slimArms` thins the arm from above the elbow to the wrist; the shoulder and the fist keep their size.
function slimArms(ch) {
  let shirt = null; ch.gltf.scene.traverse(o => { if (o.isSkinnedMesh && o.material.name === 'mii_shirt') shirt = o; });
  if (!shirt) return;
  const P = shirt.geometry.attributes.position, { smoothstep } = THREE.MathUtils, box = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < P.count; i++) {                      // the middle of the arm, from a stretch of plain forearm
    const x = Math.abs(P.getX(i)), y = P.getY(i), z = P.getZ(i);
    if (x > 0.3 && x < 0.4) { box[0] = Math.min(box[0], y); box[1] = Math.max(box[1], y); box[2] = Math.min(box[2], z); box[3] = Math.max(box[3], z); }
  }
  const cy = (box[0] + box[1]) / 2, cz = (box[2] + box[3]) / 2;
  for (let i = 0; i < P.count; i++) {
    const x = Math.abs(P.getX(i)), k = 1 - (1 - ch.slimArms) * smoothstep(x, 0.18, 0.28) * (1 - smoothstep(x, 0.415, 0.45));
    if (k < 1) P.setXYZ(i, P.getX(i), cy + (P.getY(i) - cy) * k, cz + (P.getZ(i) - cz) * k);
  }
  P.needsUpdate = true;
}
for (const ch of CHARS) if (ch.slimArms) slimArms(ch);

// ---------- wrists ----------
// Mocap can read the hands at a constant angle to the forearms, which looks like a twisted wrist on a Mii's round fists. For a character
// with `wrists`, take that constant angle out of the dance and ease every bend to stay under that many degrees, keeping the flicks.
function straightenWrists(ch) {
  const most = THREE.MathUtils.degToRad(ch.wrists), ALONG = new THREE.Vector3(0, 1, 0);      // a hand points along its bone's own Y
  const q = new THREE.Quaternion(), r = new THREE.Quaternion(), d = new THREE.Vector3(), to = new THREE.Vector3(), axis = new THREE.Vector3();
  for (const name of ch.danceNames) for (const s of ['L', 'R']) {
    const t = ch.clipsByName[name].tracks.find(x => x.name === `hand${s}.quaternion`);
    if (!t) continue;
    const mean = new THREE.Vector3(), v = t.values = t.values.slice();
    t.times.forEach((time, i) => { if (time * 30 >= ch.def.introFrom) mean.add(d.copy(ALONG).applyQuaternion(q.fromArray(v, i * 4))); });
    const level = new THREE.Quaternion().setFromUnitVectors(mean.normalize(), ALONG);
    for (let i = 0; i < v.length; i += 4) {
      d.copy(ALONG).applyQuaternion(q.fromArray(v, i));
      to.copy(d).applyQuaternion(level);
      const bend = to.angleTo(ALONG);
      axis.crossVectors(ALONG, to).normalize();
      if (bend > 1e-4) to.copy(ALONG).applyAxisAngle(axis, most * Math.tanh(bend / most));
      r.setFromUnitVectors(d, to).multiply(q).toArray(v, i);
    }
  }
}
for (const ch of CHARS) if (ch.wrists) straightenWrists(ch);

// blush: the exported texture stores cyan RGB under its transparent/soft pixels, which bleeds in as blue-white fringes when filtered.
// Keep only its alpha shape and paint one solid blush colour (stays a normal alpha-blended sprite).
const BLUSH_RGB = [255, 120, 100];
for (const ch of CHARS) ch.gltf.scene.traverse(o => {
  for (const m of [].concat(o.material || [])) {
    if (!/makeup/i.test(m.name) || !m.map || !m.map.image) continue;
    const img = m.map.image, c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height), px = d.data;
    for (let i = 0; i < px.length; i += 4) { px[i] = BLUSH_RGB[0]; px[i + 1] = BLUSH_RGB[1]; px[i + 2] = BLUSH_RGB[2]; }
    g.putImageData(d, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = m.map.wrapS; tex.wrapT = m.map.wrapT;
    tex.anisotropy = 4; tex.needsUpdate = true;
    m.map = tex; m.needsUpdate = true;
  }
});

// ---------- printed tees ----------
// The body is one mesh whose shirt covers the arms and hands too, and its texture layout mirrors left and right, so a print can't use it.
// A character with a `tee` is coloured by where each point sits in the T-pose instead: skin past the sleeve hems, and the print laid flat on
// the front of the chest. It moves with the skin. The print is small on purpose, so it looks soft like an old game texture.
const TEE = { sleeve: 0.2, soft: 0.004, printY: 0.714, printW: 0.18 };      // T-pose metres: hem distance from the middle, edge softness, print centre and width
for (const ch of CHARS) {
  if (!ch.tee?.print || ch.tee.loose) continue;
  const map = await new THREE.TextureLoader().loadAsync('./assets/' + ch.tee.print);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  let skin = null; ch.gltf.scene.traverse(o => { if (o.material?.name === 'mii_skin') skin = o.material.color; });
  ch.gltf.scene.traverse(o => {
    if (o.material?.name !== 'mii_shirt') return;
    const m = new THREE.MeshStandardNodeMaterial({ name: 'mii_shirt', roughness: o.material.roughness, metalness: 0, side: o.material.side });
    const p = positionGeometry, h = TEE.printW * map.image.height / map.image.width;
    const uv = vec2(p.x.div(TEE.printW).add(0.5), p.y.sub(TEE.printY).div(h).add(0.5));
    const ink = texture(map, uv.clamp(0, 1));                         // the picture's border is empty, so clamping leaves the rest of the shirt plain
    const cloth = mix(uniform(new THREE.Color(ch.tee.color)), ink.rgb, ink.a.mul(step(0, normalGeometry.z)));
    m.colorNode = mix(cloth, uniform(skin), smoothstep(TEE.sleeve - TEE.soft, TEE.sleeve + TEE.soft, p.x.abs()));
    o.material = m;
  });
}

// ---------- arms in the idle and the walk ----------
// hang the arms a little wider in the idle and the walk; the dances keep every arm where the mocap has it
function hangWider(ch, degrees) {
  const root = ch.gltf.scene, q = new THREE.Quaternion(), forward = new THREE.Vector3(0, 0, 1);
  root.updateMatrixWorld(true);
  for (const [s, dir] of [['L', 1], ['R', -1]]) {
    const parent = root.getObjectByName('bicep' + s).parent.getWorldQuaternion(new THREE.Quaternion());
    const out = parent.clone().invert().multiply(new THREE.Quaternion().setFromAxisAngle(forward, dir * THREE.MathUtils.degToRad(degrees))).multiply(parent);
    for (const clip of ch.gltf.animations) {
      const t = !ch.danceNames.includes(clip.name) && clip.tracks.find(x => x.name === `bicep${s}.quaternion`);
      if (!t) continue;
      t.values = t.values.slice();
      for (let i = 0; i < t.values.length; i += 4) q.fromArray(t.values, i).premultiply(out).toArray(t.values, i);
    }
  }
}

// ---------- tank tops ----------
// A `tank` tee is painted on the body like the printed one: cloth inside the armholes and below the scooped neck, skin everywhere else.
const TANK = { armpit: 0.69, strapY: 0.765, side: 0.13, strap: 0.070, neck: 0.040, front: 0.752, back: 0.790, rise: 0.085, trim: 0.007 };   // T-pose metres
for (const ch of CHARS) {
  if (!ch.tee?.tank) continue;
  let skin = null; ch.gltf.scene.traverse(o => { if (o.material?.name === 'mii_skin') skin = o.material.color; });
  ch.gltf.scene.traverse(o => {
    if (o.material?.name !== 'mii_shirt') return;
    o.geometry.setAttribute('tpose', o.geometry.attributes.position.clone());      // stretchBody() moves the points later
    const m = new THREE.MeshStandardNodeMaterial({ name: 'mii_shirt', roughness: 0.9, metalness: 0, side: o.material.side });
    const p = attribute('tpose', 'vec3'), x = p.x.abs();
    const arm = mix(TANK.side, TANK.strap, smoothstep(TANK.armpit, TANK.strapY, p.y)).sub(x);                     // how far inside the armhole
    const scoop = mix(TANK.back, TANK.front, step(0, p.z)).add(x.div(TANK.neck).pow(2).mul(TANK.rise)).sub(p.y);  // how far below the neckline
    const inside = arm.min(scoop), cloth = uniform(new THREE.Color(ch.tee.color));
    const trimmed = cloth.mul(mix(0.8, 1, smoothstep(TANK.trim - 0.002, TANK.trim, inside)));
    m.colorNode = mix(uniform(skin), trimmed, smoothstep(-0.001, 0.001, inside));
    o.material = m;
  });
}

// ---------- muscles ----------
// `muscle` fills out the shoulders, upper arms, forearms and chest of the T-pose. The waist, hands and legs stay as they are.
const MUSCLE = { arm: [[0.150, 0.035, 0.26], [0.225, 0.045, 0.38], [0.335, 0.045, 0.17]],      // distance from the middle, spread, how much thicker
  chest: { y: 0.735, spread: 0.065, wide: 0.13 }, pec: { x: 0.052, y: 0.738, rx: 0.056, ry: 0.044, out: 0.011 }, armsOut: 7 };
function addMuscle(ch) {
  let shirt = null; ch.gltf.scene.traverse(o => { if (o.isSkinnedMesh && o.material.name === 'mii_shirt') shirt = o; });
  if (!shirt) return;
  const g = shirt.geometry, P = g.attributes.position, N = g.attributes.normal, { smoothstep } = THREE.MathUtils, bump = (v, at, w) => Math.exp(-(((v - at) / w) ** 2));
  const box = new THREE.Box3(), v = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); v.x = Math.abs(v.x); if (v.x > 0.3 && v.x < 0.4) box.expandByPoint(v); }   // plain forearm: the middle of the arm
  const mid = box.getCenter(new THREE.Vector3()), M = MUSCLE, key = i => [P.getX(i), P.getY(i), P.getZ(i)].map(n => Math.round(n * 1e4)).join();
  const keys = Array.from({ length: P.count }, (_, i) => key(i));                              // points split along texture seams share a place, and must share a normal
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i);
    const x = Math.abs(v.x), arm = smoothstep(x, 0.115, 0.150), k = 1 + ch.muscle * arm * M.arm.reduce((a, [at, w, by]) => a + by * bump(x, at, w), 0);
    const chest = ch.muscle * (1 - arm) * bump(v.y, M.chest.y, M.chest.spread);
    const pec = v.z > 0 ? ch.muscle * (1 - arm) * M.pec.out * bump(x, M.pec.x, M.pec.rx) * bump(v.y, M.pec.y, M.pec.ry) : 0;
    P.setXYZ(i, v.x * (1 + M.chest.wide * chest), mid.y + (v.y - mid.y) * k, mid.z + (v.z - mid.z) * k + pec);
  }
  P.needsUpdate = true;
  const sum = new Map(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), at = j => (g.index ? g.index.getX(j) : j);
  for (let t = 0, n = g.index ? g.index.count : P.count; t < n; t += 3) {
    const f = [at(t), at(t + 1), at(t + 2)];
    a.fromBufferAttribute(P, f[0]); b.fromBufferAttribute(P, f[1]).sub(a); c.fromBufferAttribute(P, f[2]).sub(a); b.cross(c);
    for (const i of f) { if (!sum.has(keys[i])) sum.set(keys[i], new THREE.Vector3()); sum.get(keys[i]).add(b); }
  }
  for (let i = 0; i < P.count; i++) { const n = sum.get(keys[i]); if (n && n.lengthSq() > 0 && P.getY(i) > 0.52) { a.copy(n).normalize(); N.setXYZ(i, a.x, a.y, a.z); } }   // the hem keeps its own, to match the pants
  N.needsUpdate = true;
  hangWider(ch, M.armsOut * ch.muscle);                                                       // so the arms clear the wider chest
}
for (const ch of CHARS) if (ch.muscle) addMuscle(ch);

// ---------- baseball caps ----------
// A `cap` is worn backwards: the brim points behind him and the strap's opening sits on the forehead. It is built on the Mii's own head in the T-pose,
// and the hair is pressed flat under it, easing back to its own shape below the edge.
const HAT_TRICK = params.get('hat') !== '0';                                                    // ?hat=0 keeps the hat on his head: see HatTrick
const CAP = { front: 1.405, back: 1.325, top: 1.672, z: -0.040, rx: 0.345, rz: 0.372,         // edge heights at the forehead and the nape, crown, middle and radii
  full: 2.5, press: 0.95, flare: 2.6,                                                           // how square the crown is; how tight the hair sits, and how fast it widens below
  part: { x: 0.032, lean: 0.48, fringe: 1.6, left: 0.180 },                                                           // where the parting leaves the edge, and how far it leans per metre up
  hole: { w: 0.095, h: 0.085, strap: 0.026 }, brim: { spread: 0.98, length: 0.215, drop: 0.20, curl: 0.05, thick: 0.012 }, seam: 0.72 };
function addCap(ch) {
  const root = ch.gltf.scene, head = root.getObjectByName('head'), v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  const edgeY = z => THREE.MathUtils.lerp(CAP.back, CAP.front, THREE.MathUtils.clamp((z - CAP.z + CAP.rz) / (2 * CAP.rz), 0, 1));
  const ring = u => Math.pow(Math.max(1 - Math.pow(u, CAP.full), 0), 1 / CAP.full);              // crown radius at height u (0 = edge, 1 = top)
  // 1) the hair: cut into small triangles so it can bend, then everything outside the cap is pulled in
  root.getObjectByName('EXP_hair')?.traverse(o => {
    if (!o.isMesh) return;
    if (HAT_TRICK && ch.hatTrick) { const loose = o.clone(false); loose.name = 'hair_loose'; loose.visible = false; o.parent.add(loose); }   // his hair as it is without the cap
    let g = o.geometry.toNonIndexed();
    for (let pass = 0; pass < 2; pass++) {
      const next = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(g.attributes)) {
        const n = a.itemSize, out = new Float32Array(a.count * n * 4), at = (i, c) => a.array[i * n + c];
        for (let t = 0, w = 0; t < a.count; t += 3) for (const [i, j] of [[0, 0], [0, 1], [2, 0], [0, 1], [1, 1], [1, 2], [2, 0], [1, 2], [2, 2], [0, 1], [1, 2], [2, 0]])
          for (let c = 0; c < n; c++) out[w++] = (at(t + i, c) + at(t + j, c)) / 2;
        next.setAttribute(name, new THREE.BufferAttribute(out, n));
      }
      g = next;
    }
    const P = g.attributes.position, inv = o.matrixWorld.clone().invert();
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld);
      const edge = edgeY(v.z), H = CAP.top - edge, h = v.y - edge;
      if (h > 0) v.y = edge + H * 0.93 * (1 - Math.exp(-h / (H * 0.93)) * (1 - Math.min(h / H, 1) ** 4));
      const limit = h > 0 ? CAP.press * ring((v.y - edge) / H) : CAP.press - h * CAP.flare;
      const out = Math.hypot(v.x / CAP.rx, (v.z - CAP.z) / CAP.rz);
      if (out > limit) { v.x *= limit / out; v.z = CAP.z + (v.z - CAP.z) * limit / out; }
      v.applyMatrix4(inv); P.setXYZ(i, v.x, v.y, v.z);
    }
    o.geometry = g;
  });
  // 2) the cap: crown, button and brim in one mesh. `hole` measures from the middle of the opening, `seam` darkens the panel joins
  const pos = [], cols = [], hole = [], index = [];
  const point = (x, y, z, shade = 1, far = 9) => { pos.push(x, y, z); cols.push(shade, shade, shade); hole.push(far); return pos.length / 3 - 1; };
  const quad = (a, b, c, d) => index.push(a, b, c, b, d, c);
  const SIDES = 192, ROWS = 32;
  for (let r = 0; r <= ROWS; r++) for (let c = 0; c <= SIDES; c++) {
    const t = c / SIDES * Math.PI * 2, u = Math.sin(r / ROWS * Math.PI / 2), k = r === ROWS ? 0 : ring(u);
    const z0 = CAP.z + CAP.rz * Math.cos(t), edge = edgeY(z0), up = u * (CAP.top - edge);
    const x = CAP.rx * k * Math.sin(t), z = CAP.z + CAP.rz * k * Math.cos(t);
    const far = Math.cos(t) > 0 ? Math.max(Math.hypot(x / CAP.hole.w, up / CAP.hole.h), up < CAP.hole.strap ? 9 : 0) : 9;
    point(x, edge + up, z, c % (SIDES / 6) === 0 ? CAP.seam : 1, far);
  }
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < SIDES; c++) { const a = r * (SIDES + 1) + c; quad(a, a + 1, a + SIDES + 1, a + SIDES + 2); }
  const button = pos.length / 3;
  for (let r = 0; r <= 6; r++) for (let c = 0; c <= 20; c++) {
    const a = r / 6 * Math.PI / 2, t = c / 20 * Math.PI * 2; point(0.020 * Math.cos(a) * Math.sin(t), CAP.top - 0.003 + 0.014 * Math.sin(a), CAP.z + 0.020 * Math.cos(a) * Math.cos(t), 0.85);
  }
  for (let r = 0; r < 6; r++) for (let c = 0; c < 20; c++) { const a = button + r * 21 + c; quad(a, a + 1, a + 21, a + 22); }
  const N = 48, M = 12, B = CAP.brim, sheet = [];
  for (const under of [0, 1]) {
    sheet.push(pos.length / 3);
    for (let r = 0; r <= M; r++) for (let c = 0; c <= N; c++) {
      const w = c / N * 2 - 1, t = Math.PI + w * B.spread, out = r / M * B.length * Math.sqrt(Math.max(1 - w ** 4, 0));
      const x = (CAP.rx - 0.006) * Math.sin(t), z = CAP.z + (CAP.rz - 0.006) * Math.cos(t);
      point(x * (1 + 0.25 * out), edgeY(z) + 0.012 - out * B.drop - B.curl * (x / CAP.rx) ** 2 * (out / B.length) - under * B.thick, z - out, under ? 0.6 : 1);
    }
  }
  for (let r = 0; r < M; r++) for (let c = 0; c < N; c++) for (const under of [0, 1]) {
    const a = sheet[under] + r * (N + 1) + c, b = a + N + 1;
    if (under) quad(a, b, a + 1, b + 1); else quad(a, a + 1, b, b + 1);
  }
  for (let c = 0; c < N; c++) { const a = sheet[0] + M * (N + 1) + c, b = sheet[1] + M * (N + 1) + c; quad(a, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setAttribute('hole', new THREE.Float32BufferAttribute(hole, 1));
  g.setIndex(index); g.computeVertexNormals();
  const m = new THREE.MeshStandardNodeMaterial({ name: 'mii_cap', color: ch.cap.color, roughness: 0.85, side: THREE.DoubleSide, vertexColors: true });
  m.opacityNode = step(1, attribute('hole', 'float')); m.alphaTest = 0.5;
  const cap = new THREE.Mesh(g, m);
  cap.name = 'cap'; root.add(cap); cap.position.copy(root.worldToLocal(v.set(0, 0, 0))); root.updateMatrixWorld(true);
  head.attach(cap);
  // 3) hair under the opening: a hair-coloured shell just inside the crown carries his fringe on upwards, and stops at his parting (Ellen drew the
  // line), so the forehead shows on the other side of it. A second piece does the same for the hair on his left, clear of the opening
  let hair = null; root.getObjectByName('EXP_hair')?.traverse(o => { if (o.isMesh) hair = o.material; });
  if (!hair) return;
  const shell = new THREE.BufferGeometry(), spots = [], faces = [], COLS = 32, LINES = 12;
  for (const left of [false, true]) for (let r = 0, base = spots.length / 3; r <= LINES; r++) for (let c = 0; c <= COLS; c++) {
    const u = r / LINES * 0.63 - 0.08, k = ring(Math.max(u, 0)) * 0.97, up = u * (CAP.top - CAP.front);
    const to = Math.asin((CAP.part.x + (up > 0 ? CAP.part.lean : CAP.part.fringe) * up) / (CAP.rx * k)), from = Math.asin((CAP.part.left + Math.max(-up, 0)) / CAP.rx);
    const t = left ? THREE.MathUtils.lerp(from, 1.5, c / COLS) : THREE.MathUtils.lerp(-1.5, to, c / COLS), edge = edgeY(CAP.z + CAP.rz * Math.cos(t));
    spots.push(CAP.rx * k * Math.sin(t), edge + u * (CAP.top - edge), CAP.z + CAP.rz * k * Math.cos(t));
    if (r < LINES && c < COLS) { const a = base + r * (COLS + 1) + c, b = a + COLS + 1; faces.push(a, a + 1, b, a + 1, b + 1, b); }
  }
  shell.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3)); shell.setIndex(faces); shell.computeVertexNormals();
  const under = new THREE.Mesh(shell, hair);
  under.name = 'cap_hair'; cap.add(under);
}
for (const ch of CHARS) if (ch.cap) addCap(ch);

// ---------- loose tees ----------
// A `loose` tee is its own piece of cloth over the body: a boxy body and wide sleeves melted together, cut open at the neck, the sleeves and
// the hem, and moved by the same bones as the body inside it (no cloth simulation). The body underneath becomes bare arms.
const LOOSE = {    // T-pose metres
  hem: 0.43, neck: 0.868, cuff: 0.24, cell: 0.01, blend: 0.035,
  body: [[0.40, 0.160, 0.132], [0.50, 0.153, 0.132], [0.62, 0.140, 0.130], [0.72, 0.128, 0.114], [0.80, 0.114, 0.090], [0.85, 0.078, 0.070], [0.90, 0.056, 0.058]],   // height, half width, half depth
  sleeve: { y: 0.772, drop: 0.07, r0: 0.058, r1: 0.084 },       // middle at the shoulder, how much it hangs per metre, radius at the shoulder and at the cuff
  follow: 0.19,                                                 // sleeves only follow the arm up to here, so a bent elbow never creases them
  skinFrom: 0.15, band: [0.390, 0.410],                         // where the bare arm starts, and the wristband
  armsOut: 9,                                                   // degrees the arms hang further out when he stands or walks, to clear the wide tee
};
// washed-cotton grain: fine specks, a little longer up and down like knitted threads, over soft faded patches. Mid grey leaves the cloth's colour alone
const GRAIN_TILE = 0.24;                                          // metres of cloth one tile covers
function grainTexture() {
  const n = 128, px = new Uint8Array(n * n * 4);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const speck = Float32Array.from({ length: n * n }, rnd), wave = k => Math.sin(k * Math.PI * 2 / n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const thread = (speck[y * n + x] + speck[((y + 1) % n) * n + x] + speck[((y + 2) % n) * n + x]) / 1.9;
    const faded = (wave(x + 9 * wave(2 * y)) + wave(2 * y + 14 * wave(x) + 40) + wave(3 * x - 2 * y + 70)) / 3;
    const v = Math.min(Math.max(128 + 127 * (0.75 * thread + 0.35 * faded), 0), 255), i = (y * n + x) * 4;
    px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255;
  }
  const t = new THREE.DataTexture(px, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;      // the mipmaps blend the grain away at a distance, so it never flickers
  return t;
}
function addLooseTee(ch) {
  const body = [];
  let shirt = null, skinColor = null;
  ch.gltf.scene.traverse(o => {
    if (o.material?.name === 'mii_skin') skinColor = o.material.color;
    if (!o.isSkinnedMesh || !/^mii_(shirt|pants)$/.test(o.material.name)) return;
    if (o.material.name === 'mii_shirt') shirt = o;
    const { position: P, skinIndex: J, skinWeight: W } = o.geometry.attributes;
    for (let i = 0; i < P.count; i++) if (P.getY(i) > 0.3) body.push([P.getX(i), P.getY(i), P.getZ(i), J, W, i]);
  });
  if (!shirt) return;
  const { hem, neck, cuff, cell, blend, sleeve } = LOOSE;
  const shape = new THREE.CubicInterpolant(LOOSE.body.map(b => b[0]), LOOSE.body.flatMap(b => b.slice(1)), 2, new Float32Array(2));
  const torso = (x, y, z) => {
    const [w, d] = shape.evaluate(y), t = Math.atan2(z / d, x / w), low = THREE.MathUtils.smoothstep(0.72 - y, 0, 0.25);
    return (Math.pow(Math.abs(x / w) ** 2.5 + Math.abs(z / d) ** 2.5, 0.4) - 1) * Math.min(w, d) - 0.004 * low * (Math.cos(t * 7 + 0.8) + 0.5 * Math.cos(t * 12 + y * 9));
  };
  const arm = (x, y, z) => {
    const a = Math.abs(x), u = THREE.MathUtils.clamp((a - 0.1) / (cuff - 0.1), 0, 1.2), r = THREE.MathUtils.lerp(sleeve.r0, sleeve.r1, u);
    return Math.hypot(y - sleeve.y + sleeve.drop * a, z - 0.001, Math.min(a - 0.06, 0)) - r;
  };
  const cloth = (x, y, z) => {                                    // below zero inside; the two shapes melt together over `blend`
    const a = torso(x, y, z), b = arm(x, y, z), h = Math.max(blend - Math.abs(a - b), 0) / blend;
    return Math.min(a, b) - h * h * blend / 4;
  };
  // surface nets: one point in every grid cell the surface passes through, joined up across the grid edges it crosses
  const nx = 2 * Math.round(cuff / cell) + 3, ny = Math.round((neck - hem) / cell) + 3, nz = 36;
  const X = i => (i - (nx - 1) / 2) * cell, Y = j => hem + (j - 1) * cell, Z = k => (k - (nz - 1) / 2) * cell;
  const at = (i, j, k) => i + nx * (j + ny * k), field = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) field[at(i, j, k)] = cloth(X(i), Y(j), Z(k));
  const point = new Map(), pos = [], index = [], links = [];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let e = 0; e < 12; e++) {
      const axis = e >> 2, p = [0, 0, 0]; p[(axis + 1) % 3] = e & 1; p[(axis + 2) % 3] = (e >> 1) & 1;
      const q = p.slice(); q[axis] = 1;
      const a = field[at(i + p[0], j + p[1], k + p[2])], b = field[at(i + q[0], j + q[1], k + q[2])];
      if (a < 0 === b < 0) continue;
      p[axis] = a / (a - b); sx += p[0]; sy += p[1]; sz += p[2]; n++;
    }
    if (!n) continue;
    // the outermost cells are the cut edges: line their points up so the hems are straight
    const x = i === 0 ? -cuff : i === nx - 2 ? cuff : X(i + sx / n), y = j === 0 ? hem : j === ny - 2 ? neck : Y(j + sy / n);
    point.set(at(i, j, k), pos.length / 3); pos.push(x, y, Z(k + sz / n)); links.push(new Set());
  }
  const step3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let k = 1; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) for (let axis = 0; axis < 3; axis++) {
    const a = field[at(i, j, k)], [dx, dy, dz] = step3[axis], b = field[at(i + dx, j + dy, k + dz)];
    if (a < 0 === b < 0) continue;
    const u = step3[(axis + 1) % 3], v = step3[(axis + 2) % 3];
    const c = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([m, n]) => {
      const p = [i - m * u[0] - n * v[0], j - m * u[1] - n * v[1], k - m * u[2] - n * v[2]];
      return p.some(q => q < 0) ? undefined : point.get(at(...p));
    });
    if (c.includes(undefined)) continue;
    if (a < 0) index.push(c[0], c[2], c[1], c[0], c[3], c[2]); else index.push(c[0], c[1], c[2], c[0], c[2], c[3]);
    for (let e = 0; e < 4; e++) { links[c[e]].add(c[(e + 1) % 4]); links[c[(e + 1) % 4]].add(c[e]); }
  }
  // each point follows the bit of body it covers, then the weights are softened so the cloth bends in a curve
  let skin = links.map((_, p) => {
    const x = pos[p * 3], y = pos[p * 3 + 1], z = pos[p * 3 + 2], onArm = arm(x, y, z) < torso(x, y, z);
    const to = onArm ? [THREE.MathUtils.clamp(x, -LOOSE.follow, LOOSE.follow), sleeve.y + (y - sleeve.y) * 0.5, z * 0.5] : [x * 0.7, y, z * 0.8];
    let best = null, near = Infinity;
    for (const q of body) { const d = (q[0] - to[0]) ** 2 + (q[1] - to[1]) ** 2 + (q[2] - to[2]) ** 2; if (d < near) { near = d; best = q; } }
    const w = new Map(), [, , , J, W, i] = best;
    for (let c = 0; c < 4; c++) { const g = W.getComponent(i, c); if (g > 0) w.set(J.getComponent(i, c), (w.get(J.getComponent(i, c)) ?? 0) + g); }
    return w;
  });
  for (let pass = 0; pass < 8; pass++) skin = skin.map((own, p) => {
    const w = new Map(), all = [own, ...[...links[p]].map(n => skin[n])];
    for (const n of all) for (const [j, g] of n) w.set(j, (w.get(j) ?? 0) + g / all.length);
    return w;
  });
  const joints = [], weights = [];
  for (const w of skin) {
    const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((a, x) => a + x[1], 0);
    while (top.length < 4) top.push([0, 0]);
    for (const [j, g] of top) { joints.push(j); weights.push(g / sum); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  g.setIndex(index); g.computeVertexNormals();
  const tee = new THREE.SkinnedMesh(g, new THREE.MeshStandardNodeMaterial({ name: 'mii_loose_tee', color: ch.tee.color, roughness: 0.95, side: THREE.DoubleSide }));
  tee.name = 'loose_tee';
  if (ch.tee.grain) {
    const grain = triplanarTexture(texture(grainTexture()), null, null, uniform(1 / GRAIN_TILE), positionGeometry, normalGeometry).r;
    tee.material.colorNode = uniform(tee.material.color).mul(grain.sub(0.5).mul(2 * ch.tee.grain).add(1));
  }
  tee.position.copy(shirt.position); tee.quaternion.copy(shirt.quaternion); tee.scale.copy(shirt.scale);
  // the body inside: cloth-coloured where the tee covers it, bare arms past that. `tpose` remembers each point's place before stretchBody()
  shirt.geometry.setAttribute('tpose', shirt.geometry.attributes.position.clone());
  const under = new THREE.MeshStandardNodeMaterial({ name: 'mii_shirt', roughness: shirt.material.roughness, metalness: 0, side: shirt.material.side });
  const px = attribute('tpose', 'vec3').x;
  under.colorNode = mix(uniform(tee.material.color), uniform(skinColor), step(LOOSE.skinFrom, px.abs()));
  if (ch.tee.wristband) under.colorNode = mix(under.colorNode, uniform(new THREE.Color(ch.tee.wristband)), step(LOOSE.band[0], px.negate()).mul(step(px.negate(), LOOSE.band[1])));   // his right is -x
  shirt.material = under;
  shirt.parent.add(tee); tee.bind(shirt.skeleton, shirt.bindMatrix);
  hangWider(ch, LOOSE.armsOut);
}
for (const ch of CHARS) if (ch.tee?.loose) addLooseTee(ch);

// ---------- baggy pants ----------
// The Mii's own pants are skin-tight and one piece with the shoes. A character with `pants` gets a loose leg over each of them: an open tube
// from the waist, full around the knee and gathered in at the ankle, moved by the same bones as the leg inside it (no cloth simulation).
const BAGGY = [    // T-pose metres, left leg: height, middle x, middle z, half width, half depth, fold depth
  [0.492, 0.046, 0.001, 0.090, 0.102, 0],
  [0.450, 0.052, 0.001, 0.098, 0.107, 0.001],
  [0.360, 0.070, 0.003, 0.102, 0.108, 0.003],
  [0.250, 0.083, 0.006, 0.110, 0.116, 0.004],
  [0.160, 0.083, 0.000, 0.092, 0.104, 0.003],
  [0.095, 0.079, -0.022, 0.062, 0.088, 0.001],
];
const STRAIGHT = [ // the same for `shape: 'straight'`: loose all the way down with a slight taper, ending above the ankle
  [0.492, 0.046, 0.001, 0.092, 0.104, 0],
  [0.450, 0.050, 0.001, 0.096, 0.105, 0.001],
  [0.360, 0.068, 0.004, 0.084, 0.092, 0.002],
  [0.250, 0.081, 0.012, 0.077, 0.088, 0.003],
  [0.170, 0.081, 0.000, 0.071, 0.090, 0.002],
  [0.122, 0.080, -0.016, 0.065, 0.088, 0.001],
];
const SWEATS = [   // and for `shape: 'sweats'`: wide the whole way, bunching up on top of the shoe
  [0.492, 0.046, 0.001, 0.091, 0.104, 0],
  [0.450, 0.052, 0.001, 0.098, 0.107, 0.001],
  [0.360, 0.068, 0.003, 0.095, 0.103, 0.002],
  [0.250, 0.079, 0.006, 0.094, 0.103, 0.003],
  [0.150, 0.081, -0.004, 0.092, 0.106, 0.004],
  [0.090, 0.079, -0.014, 0.080, 0.106, 0.003],
  [0.066, 0.079, -0.014, 0.068, 0.098, 0.002],
];
const SOCK_TOP = 0.15;                             // hidden inside the pants
// three slanted stripes on both sides of the shoe and a heel tab, all in T-pose metres (the toe points to +z)
const SHOE = { first: -0.046, gap: 0.027, width: 0.015, slant: -0.6, low: 0.022, high: 0.070, heelZ: -0.098, heelY: 0.058 };
const PANT_ROWS = 28, PANT_SIDES = 48;
function addBaggyPants(ch) {
  let legs = null; ch.gltf.scene.traverse(o => { if (o.isSkinnedMesh && o.material.name === 'mii_pants') legs = o; });
  if (!legs) return;
  const { position: P, skinIndex: J, skinWeight: W } = legs.geometry.attributes;
  const cut = { straight: STRAIGHT, sweats: SWEATS }[ch.pants.shape] ?? BAGGY;
  const shape = new THREE.CubicInterpolant(cut.map(b => -b[0]), cut.flatMap(b => b.slice(1)), 5, new Float32Array(5));
  const pos = [], joints = [], weights = [], index = [];
  const v = new THREE.Vector3();
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    const inner = [];                                               // this leg's own skin, to copy the bone weights from
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); if (v.x * side >= -1e-4 && v.y > 0.085) inner.push([v.x * side, v.y, v.z, i]); }
    let skin = [];                                                  // per point: bone -> weight
    for (let r = 0; r <= PANT_ROWS; r++) {
      const y = THREE.MathUtils.lerp(cut[0][0], cut[cut.length - 1][0], r / PANT_ROWS);
      const [cx, cz, rx, rz, fold] = shape.evaluate(-y);
      for (let c = 0; c < PANT_SIDES; c++) {
        const t = c / PANT_SIDES * Math.PI * 2, f = 1 + fold / rx * (Math.cos(t * 7 + 0.6) + 0.5 * Math.cos(t * 11 + 2));
        const x = cx + rx * f * Math.cos(t), z = cz + rz * f * Math.sin(t);
        pos.push(x * side, y, z);
        const nx = Math.max(cx + (x - cx) * 0.6, 0), nz = cz + (z - cz) * 0.6;
        let best = 0, near = Infinity;
        for (const q of inner) { const d = (q[0] - nx) ** 2 + 4 * (q[1] - y) ** 2 + (q[2] - nz) ** 2; if (d < near) { near = d; best = q[3]; } }
        const w = new Map();
        for (let i = 0; i < 4; i++) { const j = J.getComponent(best, i), g = W.getComponent(best, i); if (g > 0) w.set(j, (w.get(j) ?? 0) + g); }
        skin.push(w);
      }
    }
    for (let pass = 0; pass < 4; pass++) skin = skin.map((_, i) => {        // soften the copied weights so the cloth bends in a curve
      const r = Math.floor(i / PANT_SIDES), c = i % PANT_SIDES, w = new Map(), at = (rr, cc) => skin[Math.min(Math.max(rr, 0), PANT_ROWS) * PANT_SIDES + (cc + PANT_SIDES) % PANT_SIDES];
      for (const n of [at(r, c), at(r - 1, c), at(r + 1, c), at(r, c - 1), at(r, c + 1)]) for (const [j, g] of n) w.set(j, (w.get(j) ?? 0) + g / 5);
      return w;
    });
    for (const w of skin) {
      const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((a, x) => a + x[1], 0);
      while (top.length < 4) top.push([0, 0]);
      for (const [j, g] of top) { joints.push(j); weights.push(g / sum); }
    }
    for (let r = 0; r < PANT_ROWS; r++) for (let c = 0; c < PANT_SIDES; c++) {
      const a = base + r * PANT_SIDES + c, b = base + r * PANT_SIDES + (c + 1) % PANT_SIDES, d = a + PANT_SIDES, e = b + PANT_SIDES;
      if (side > 0) index.push(a, b, d, b, e, d); else index.push(a, d, b, b, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  g.setIndex(index); g.computeVertexNormals();
  const cloth = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ name: 'mii_baggy_pants', color: ch.pants.color, roughness: 0.9, side: THREE.DoubleSide }));
  cloth.name = 'baggy_pants';
  cloth.position.copy(legs.position); cloth.quaternion.copy(legs.quaternion); cloth.scale.copy(legs.scale);
  // the tight pants underneath take the cloth's colour, so they never show through at the waist; the shoes keep theirs
  const under = new THREE.MeshStandardNodeMaterial({ name: 'mii_pants', roughness: 0.9, metalness: 0, side: legs.material.side });
  under.colorNode = mix(uniform(legs.material.color), uniform(cloth.material.color), step(SHOE_TOP, positionGeometry.y));
  if (ch.pants.shoes) {
    const p = positionGeometry, tint = c => uniform(new THREE.Color(c)), within = (v, a, b) => step(a, v).mul(step(v, b));
    const along = p.z.add(p.y.mul(SHOE.slant)), side = step(0.45, normalGeometry.x.abs()).mul(within(p.y, SHOE.low, SHOE.high));
    let white = step(p.z, SHOE.heelZ).mul(within(p.y, SHOE.heelY, SHOE_TOP - 0.006));
    for (let i = 0; i < 3; i++) white = white.max(side.mul(within(along, SHOE.first + i * SHOE.gap, SHOE.first + i * SHOE.gap + SHOE.width)));
    const shoe = mix(tint(ch.pants.shoes.color), tint(ch.pants.shoes.stripes ?? ch.pants.shoes.color), white);
    under.colorNode = mix(mix(shoe, tint(0x0a0a0b), step(SHOE_TOP, p.y)), uniform(cloth.material.color), step(SOCK_TOP, p.y));
  }
  legs.material = under;
  legs.parent.add(cloth); cloth.bind(legs.skeleton, legs.bindMatrix);
}
for (const ch of CHARS) if (ch.pants) addBaggyPants(ch);

// everyone is dressed, so now make the tall ones tall: the clothes stretch with the body
const HEAD_TOP = headTop(CHARS[0].gltf.scene);         // Ellen sets the scale
for (const ch of CHARS) {
  const add = ch.height ? ch.height * HEAD_TOP - headTop(ch.gltf.scene) : 0;
  ch.legs = 1; ch.tall = Math.max(add, 0);
  if (add > 0.01) stretchBody(ch, add);
}

// ---------- blinking ----------
// Eyes are flat textures, so a blink swaps in frames with the lid lower. Frame 0 is the model's own texture; the others are drawn from
// the measurements below: the lash line sweeps down over the eyeball and ends as a closed, downward curve.
// Measured in each character's 512 px eye artwork, so re-measure when their eyes change. Lines are curves [x0, y0, bend x, bend y, x1, y1].
const EYES = {
  // lash: the edge of the upper lid. iris: a plain round eye [x, y, radius]; without it the eyeball is taken from the artwork.
  // crease: everything above this height is the fold over the eye, which follows the lid a little.
  ellen: { crease: 206, iris: [187, 290, 72], lash: { width: 40, open: [73, 277, 189, 179, 305, 277], shut: [73, 296, 189, 348, 305, 296] } },
  // ring: the outline around his eye [x, y, x radius, y radius, width]; as the lid closes its top half thins away and its bottom half rises
  jackie: { ring: [202, 268, 130, 101, 31], lash: { width: 27, open: [76, 253, 202, 233, 326, 251], shut: [76, 268, 202, 408, 326, 268] } },
  // wing: the second lash at the outer corner
  dylan: { lash: { width: 39, open: [66, 292, 225, 106, 338, 291], shut: [66, 300, 202, 362, 338, 296] },
    wing: { width: 27, open: [285, 192, 335, 205, 379, 256], shut: [300, 314, 345, 305, 384, 278] } },
  killab: { ring: [235, 257, 142, 115, 32], lash: { width: 44, open: [104, 220, 235, 100, 366, 220], shut: [104, 268, 235, 400, 366, 268] } },
  ro: { iris: [201, 262, 70], lash: { width: 32, open: [76, 301, 258, 15, 351, 306], shut: [76, 300, 214, 360, 351, 304] } },
};
EYES.ro2 = EYES.ro;
const LID_FRAMES = 6;                                             // frames after the open one; the last is fully shut
const BLINK_CLOSE = 0.08, BLINK_HOLD = 0.04, BLINK_OPEN = 0.16;   // seconds: lids drop faster than they lift
const BLINK_GAP = [1.8, 5.5], DOUBLE_BLINK = 0.15;                // seconds between blinks; chance of a quick second one
const isEye = m => /^mii_eye\./.test(m.name);
function lidTexture(map, eye, shut) {
  const img = map.image, c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'), k = img.height / 512;
  g.scale(c.width / 512, c.height / 512);
  const curve = l => l.open.map((v, i) => v + (l.shut[i] - v) * shut);
  const stroke = l => { const [x0, y0, bx, by, x1, y1] = curve(l); g.lineWidth = l.width; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(bx, by, x1, y1); g.stroke(); };
  const [x0, y0, bx, by, x1, y1] = curve(eye.lash);
  const ring = eye.ring, ringLow = ring && ring[3] * (1 - 0.3 * shut);
  g.save();                                                       // eyeball: only what is still below the lid
  g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(bx, by, x1, y1); g.lineTo(x1, 512); g.lineTo(x0, 512); g.clip();
  if (eye.iris) {
    const [ix, iy, ir] = eye.iris, end = eye.lash.shut, low = (end[1] + 2 * end[3] + end[5]) / 4;   // low: the middle of the shut lash line
    g.beginPath(); g.rect(0, 0, 512, iy + ir + (low - iy - ir) * shut ** 6); g.clip();   // the lower lid comes up at the end, so nothing shows when shut
    g.beginPath(); g.arc(ix, iy, ir, 0, Math.PI * 2); g.fill();
  } else {
    if (ring) { g.beginPath(); g.ellipse(ring[0], ring[1], ring[2], ringLow, 0, 0, Math.PI * 2); g.clip(); }
    g.drawImage(img, 0, 0, 512, 512);
  }
  g.restore();
  if (ring) {
    const [rx, ry, w, h, width] = ring;
    g.lineWidth = width; g.beginPath(); g.ellipse(rx, ry, w, ringLow, 0, 0, Math.PI); g.stroke();
    if (shut < 1) { g.lineWidth = width * (1 - shut); g.beginPath(); g.ellipse(rx, ry, w, h * (1 - 0.3 * shut), 0, Math.PI, Math.PI * 2); g.stroke(); }
  }
  stroke(eye.lash);
  if (eye.wing) stroke(eye.wing);
  if (eye.crease) g.drawImage(img, 0, 0, img.width, eye.crease * k, 0, 14 * shut, 512, eye.crease);
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false; tex.colorSpace = map.colorSpace; tex.wrapS = map.wrapS; tex.wrapT = map.wrapT; tex.anisotropy = map.anisotropy;
  renderer.initTexture(tex);                                      // upload now so the first blink doesn't hitch
  return tex;
}
for (const ch of CHARS) {
  const eye = EYES[ch.id];
  if (!eye) continue;
  ch.lids = new Map();                                            // eye material name -> its frames, open to shut
  ch.gltf.scene.traverse(o => {
    for (const m of [].concat(o.material || [])) {
      if (!isEye(m) || !m.map || ch.lids.has(m.name)) continue;
      ch.lids.set(m.name, [m.map, ...Array.from({ length: LID_FRAMES }, (_, i) => lidTexture(m.map, eye, (i + 1) / LID_FRAMES))]);
    }
  });
}
// one per dancer, so two dancers with the same face don't blink together
class Blinker {
  constructor(model, lids) {
    this.eyes = [];
    model.traverse(o => {
      if (!o.isMesh || Array.isArray(o.material) || !lids.has(o.material.name)) return;
      o.material = o.material.clone();                            // clones of a model share materials
      this.eyes.push({ mat: o.material, frames: lids.get(o.material.name) });
    });
    this.frame = 0; this.t = -Math.random() * BLINK_GAP[1];       // negative: seconds until the next blink
  }
  update(dt) {
    this.t += dt;
    let shut = 0;
    if (this.t >= BLINK_CLOSE + BLINK_HOLD + BLINK_OPEN) {
      this.t = Math.random() < DOUBLE_BLINK ? -0.12 : -(BLINK_GAP[0] + Math.random() * (BLINK_GAP[1] - BLINK_GAP[0]));
    } else if (this.t > 0) {
      const down = Math.min(this.t / BLINK_CLOSE, 1), up = Math.max((this.t - BLINK_CLOSE - BLINK_HOLD) / BLINK_OPEN, 0);
      shut = down * (1 - up * up * (3 - 2 * up));
    }
    const frame = Math.round(shut * LID_FRAMES);
    if (frame === this.frame) return;
    this.frame = frame;
    for (const e of this.eyes) e.mat.map = e.frames[frame];
  }
}

// ---------- smiling ----------
// Mouths are flat textures too. A dancer listed here rests on a small closed smile and breaks into the model's own open grin on the big
// moves. The frames in between are drawn from the grin, measured in the 1024 px mouth artwork; the last frame is the artwork itself.
const SMILES = {
  // x: the corners. corner, upper, lower: heights of the corners, the middle of the upper lip and the bottom of the lower lip, [closed, grin].
  // teeth: height of the teeth's lower edge. grins: mocap frames [first, last]: the arm throw at 7 s, coming out of the fist swing at 9 s,
  // and the hands-joined ending with the jump, which lasts until he leaves the middle.
  dylan: { x: [145, 866], corner: [446, 452], upper: [524, 452], lower: [524, 628], width: [42, 44], teeth: [524, 535],
    grins: [[217, 230], [263, 298], [355, Infinity]] },
};
const SMILE_FRAMES = 8;                                           // frames before the full grin; the first is the closed smile
const GRIN_IN = 6, GRIN_OUT = 8;                                  // mocap frames to break into the grin and to relax again
const RELAX_TIME = 0.6;                                           // seconds to relax after leaving the dance
const isMouth = m => /^mii_mouth/.test(m.name);
const ease = x => { const u = Math.min(Math.max(x, 0), 1); return u * u * (3 - 2 * u); };
function smileTexture(map, mouth, open) {
  const c = document.createElement('canvas');
  c.width = map.image.width; c.height = map.image.height;
  const g = c.getContext('2d');
  g.scale(c.width / 1024, c.height / 1024);
  const at = ([a, b]) => a + (b - a) * open, [x0, x1] = mouth.x, w = x1 - x0, y = at(mouth.corner);
  const outline = new Path2D(), bend = to => y + (to - y) * 4 / 3;  // control height that puts the middle of the curve at `to`
  outline.moveTo(x0, y);
  outline.bezierCurveTo(x0 + w * 0.2, bend(at(mouth.lower)), x1 - w * 0.2, bend(at(mouth.lower)), x1, y);
  outline.bezierCurveTo(x1 - w * 0.2, bend(at(mouth.upper)), x0 + w * 0.2, bend(at(mouth.upper)), x0, y);
  outline.closePath();
  g.fillStyle = g.strokeStyle = '#241f1b'; g.lineWidth = at(mouth.width); g.lineJoin = 'round';
  g.fill(outline);
  g.save(); g.clip(outline); g.fillStyle = '#fff'; g.fillRect(x0, 0, w, at(mouth.teeth)); g.restore();
  g.stroke(outline);
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false; tex.colorSpace = map.colorSpace; tex.wrapS = map.wrapS; tex.wrapT = map.wrapT; tex.anisotropy = map.anisotropy;
  renderer.initTexture(tex);                                      // upload now so the first grin doesn't hitch
  return tex;
}
for (const ch of CHARS) {
  const mouth = SMILES[ch.id];
  if (!mouth) continue;
  ch.smiles = new Map();                                          // mouth material name -> its frames, closed smile to grin
  ch.gltf.scene.traverse(o => {
    for (const m of [].concat(o.material || [])) {
      if (!isMouth(m) || !m.map || ch.smiles.has(m.name)) continue;
      ch.smiles.set(m.name, [...Array.from({ length: SMILE_FRAMES }, (_, i) => smileTexture(m.map, mouth, i / SMILE_FRAMES)), m.map]);
    }
  });
}
class Smiler {
  constructor(model, smiles, grins) {
    this.mouths = []; this.grins = grins;
    model.traverse(o => {
      if (!o.isMesh || Array.isArray(o.material) || !smiles.has(o.material.name)) return;
      o.material = o.material.clone();                            // clones of a model share materials
      this.mouths.push({ mat: o.material, frames: smiles.get(o.material.name) });
    });
    this.frame = -1; this.open = 0;                               // open: 0 = closed smile, 1 = grin
  }
  update(dt, mocapFrame) {                                        // mocapFrame: null when not dancing
    if (mocapFrame === null) this.open = Math.max(0, this.open - dt / RELAX_TIME);
    else this.open = Math.max(...this.grins.map(([a, z]) => Math.min(ease((mocapFrame - a) / GRIN_IN + 0.5), 1 - ease((mocapFrame - z + 3) / GRIN_OUT))));
    const frame = Math.round(this.open * SMILE_FRAMES);
    if (frame === this.frame) return;
    this.frame = frame;
    for (const m of this.mouths) m.mat.map = m.frames[frame];
  }
}

function prepClips() {
  const out = {};
  // walk: trim the duplicated loop frame (frame 31 == frame 1)
  out.walk = THREE.AnimationUtils.subclip(clipsByName.walk, 'walk', 1, 30, 30);
  out.walk.duration = 1.0;
  // the walk's elbows are bent ~26 deg (idle ~17); on the arm swinging back that reads as a backward-bent forearm. Relax toward the idle bend.
  for (const t of out.walk.tracks) {
    if (!/^forearm[LR]\.quaternion$/.test(t.name)) continue;
    const idleT = clipsByName.stand.tracks.find(x => x.name === t.name);
    if (!idleT) continue;
    const q0 = new THREE.Quaternion().fromArray(idleT.values, 0), q = new THREE.Quaternion();
    for (let i = 0; i < t.values.length; i += 4) { q.fromArray(t.values, i).slerp(q0, WALK_ELBOW_RELAX).toArray(t.values, i); }
  }
  out.idle = clipsByName.stand;
  if (ctx.clearArms) { out.idle = out.idle.clone(); clearArms(out.idle); clearArms(out.walk); }
  ctx.still = Math.max(roomFor(out.walk), roomFor(out.idle));
  // dances: trim the lead-in, loop it cleanly, pull the root back so dancers stay near where they stopped
  for (const name of danceNames) out[name] = buildDance(name);
  return out;
}
function buildDance(name) {
    const src = clipsByName[name];
    const endFrame = Math.min(endFrameSel, Math.round(src.duration * 30) + 1);
    const clipStart = clipStartFrame();
    const clip = THREE.AnimationUtils.subclip(src, name, clipStart, endFrame, 30);
    // subclip drops static tracks (hair/face offsets, pickers...) whose keys lie outside the range, which lets those
    // bones fall back to the model's rest pose and differ from idle/walk. Put them back as constants.
    const have = new Set(clip.tracks.map(t => t.name));
    for (const t of src.tracks) {
      if (have.has(t.name)) continue;
      const w = t.getValueSize(), v0 = Array.from(t.values.slice(0, w));
      clip.tracks.push(new t.constructor(t.name, [0, clip.duration], [...v0, ...v0]));
    }
    clip.tracks = clip.tracks.filter(t => !t.name.startsWith('Mii Armature.'));
    for (const t of clip.tracks) {
      const n = t.times.length, w = t.getValueSize(), v = t.values;
      if (t.name === 'hip.position') {
        // centre the dance on where idle holds the hip (so entering/leaving doesn't jump sideways), keep a fraction of the drift
        let mx = 0, mz = 0; const cnt = v.length / 3;
        for (let i = 0; i < v.length; i += 3) { mx += v[i]; mz += v[i + 2]; }
        mx /= cnt; mz /= cnt;
        const idleHip = clipsByName.stand.tracks.find(t => t.name === 'hip.position');
        const ix = idleHip ? idleHip.values[0] : 0, iz = idleHip ? idleHip.values[2] : 0;
        const tr = travel * (ctx.travelGain ?? 1);
        for (let i = 0; i < v.length; i += 3) { v[i] = ix + (v[i] - mx) * tr; v[i + 2] = iz + (v[i + 2] - mz) * tr; }
      }
      // blend the last frames toward the first so the loop doesn't pop
      for (let k = 0; loopDance && k < LOOP_BLEND_FRAMES && k < n - 1; k++) {
        const i = n - 1 - k, a = 1 - k / LOOP_BLEND_FRAMES;      // a=1 on the final key
        if (w === 4) {
          const q0 = new THREE.Quaternion().fromArray(v, 0), q1 = new THREE.Quaternion().fromArray(v, i * 4);
          q1.slerp(q0, a).toArray(v, i * 4);
        } else for (let c = 0; c < w; c++) v[i * w + c] += (v[c] - v[i * w + c]) * a;
      }
    }
    postureFix(clip);
    if (ctx.clearArms) clearArms(clip, startFrame - clipStart);
    groundClamp(clip);
    (ctx.rooms ??= {})[name] = roomFor(clip);
    return clip;
}
// A Mii's body is rounder than the dancer's, so mocap arms held close to it cut through. For the first `frames` frames of a clip
// (or all of a looping one), swing // each arm from the shoulder until it lies on the body's
// surface and no further, eased over time; an arm that is already clear is left alone.
const ARM_R = 0.041, FIST_R = 0.056, FIST_AT = 0.05, HIP_ROOM = 0.018;     // forearm and fist sizes, wrist to the middle of the fist, extra room for the pants
const CLEAR_EASE = 8;                                                     // frames the fix fades out over once the dance has started
function clearArms(clip, frames = Infinity) {
  const loops = frames === Infinity;
  const { root, pose } = getRig(), V = () => new THREE.Vector3();
  let shirt = null; root.traverse(o => { if (o.isSkinnedMesh && o.material.name === 'mii_shirt') shirt = o; });
  if (!shirt || frames <= 0) return;
  const fresh = () => pose(clipsByName.stand, 0);          // the rig caches the clip it is on, so step off it to pick up changed keys
  fresh();
  // the torso's outline in the T-pose: half width, front and back every 3 cm of height
  const { position: P, skinIndex: J, skinWeight: W } = shirt.geometry.attributes, { bones: B, boneInverses: inv } = shirt.skeleton;
  const armR = ARM_R * (ctx.slimArms ?? 1), STEP = 0.03, outline = new Map(), v = V();
  for (let i = 0; i < P.count; i++) {
    let top = 0; for (let k = 1; k < 4; k++) if (W.getComponent(i, k) > W.getComponent(i, top)) top = k;
    if (!/hip|spine/.test(B[J.getComponent(i, top)].name)) continue;
    v.fromBufferAttribute(P, i);
    const row = Math.round(v.y / STEP), o = outline.get(row) ?? [0, 0, 0];
    outline.set(row, [Math.max(o[0], Math.abs(v.x)), Math.max(o[1], v.z), Math.max(o[2], -v.z)]);
  }
  const rows = [...outline.keys()], waist = Math.min(...rows), neck = Math.max(...rows.filter(r => outline.get(r)[0] > 0.1));
  const core = ['hip', 'spine001', 'spine002'].map(n => { const i = B.findIndex(b => b.name === n), rest = inv[i].clone().invert(); return { b: B[i], rest, back: inv[i], y: V().setFromMatrixPosition(rest).y }; });
  const out = (p, r, sum) => {                             // add the shortest way out of the torso for a ball at p; returns how deep it was
    let deep = 0; const way = V();
    core.forEach((c, k) => {
      const q = p.clone().applyMatrix4(c.inv);             // where p would be in the T-pose
      if (q.y < (k ? c.y - STEP : (waist - 3) * STEP) || q.y > (k < 2 ? core[k + 1].y + STEP : (neck + 1) * STEP)) return;
      const o = outline.get(Math.min(Math.max(Math.round(q.y / STEP), waist), neck));
      const a = o[0] + r + (q.y < waist * STEP ? HIP_ROOM : 0), b = (q.z > 0 ? o[1] : o[2]) + r, d = Math.hypot(q.x / a, q.z / b);
      if (d >= 1) return;
      const n = V().set(q.x / (a * a), 0, q.z / (b * b)); if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
      n.normalize();                                       // slide along n until it reaches the outline
      const A = (n.x / a) ** 2 + (n.z / b) ** 2, H = q.x * n.x / (a * a) + q.z * n.z / (b * b), len = (-H + Math.sqrt(H * H + A * (1 - d * d))) / A;
      if (len > deep) { deep = len; way.copy(q.addScaledVector(n, len).applyMatrix4(c.fwd)).sub(p); }
    });
    if (deep) sum.add(way);
    return deep;
  };
  const last = Math.round(clip.duration * 30), nF = last + 1, end = Math.min(frames + CLEAR_EASE, last);
  const arms = SIDES.map(s => ({ bones: ARM.map(n => root.getObjectByName(n + s)), wrist: [], elbow: [] }));
  const frame = f => { pose(clip, Math.min(f / 30, clip.duration)); for (const c of core) { c.inv = c.rest.clone().multiply(c.b.matrixWorld.clone().invert()); c.fwd = c.inv.clone().invert(); } };
  // turn the whole arm from the shoulder, so the elbow stays exactly as bent as in the mocap: the wrist goes toward H + dw, the elbow toward E + de
  const swing = (bones, base, S, E, H, dw, de) => {
    bones[0].quaternion.copy(base); bones[0].updateWorldMatrix(false, true);
    const q = new THREE.Quaternion().setFromUnitVectors(H.clone().sub(S).normalize(), H.clone().add(dw).sub(S).normalize());
    const axis = H.clone().sub(S).applyQuaternion(q).normalize(), flat = x => x.addScaledVector(axis, -x.dot(axis));
    const from = flat(E.clone().sub(S).applyQuaternion(q)), to = flat(from.clone().add(de)), far = from.length();
    const roll = Math.atan2(V().crossVectors(from, to).dot(axis), from.dot(to)) * THREE.MathUtils.smoothstep(far, 0.005, 0.03);   // a straight arm has no elbow to roll
    turnBone(bones[0], q.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, roll)));
  };
  const chest = core[2].b, turn = new THREE.Quaternion();
  for (let f = 0; f <= end; f++) {
    frame(f); chest.getWorldQuaternion(turn).invert();
    for (const a of arms) {
      const [S, E, H] = a.bones.map(posOf), dw = V(), de = V(), base = a.bones[0].quaternion.clone();
      for (let pass = 0; pass < 12; pass++) {
        const e = posOf(a.bones[1]), h = posOf(a.bones[2]), fist = V().set(0, FIST_AT, 0).applyMatrix4(a.bones[2].matrixWorld), w = V(), x = V();
        let deep = Math.max(out(fist, FIST_R, w), out(h, armR, w), out(e.clone().lerp(h, 0.6), armR, w), out(e.clone().lerp(h, 0.3), armR, x), out(e, armR, x));
        if (deep < 0.002) break;
        dw.addScaledVector(w, 0.45); de.addScaledVector(x, 0.8); if (!w.lengthSq()) dw.addScaledVector(x, 0.25);
        swing(a.bones, base, S, E, H, dw, de);
      }
      a.bones[0].quaternion.copy(base);                    // the mixer skips bones whose keys don't change, so hand it back as it left it
      a.wrist.push(dw.applyQuaternion(turn)); a.elbow.push(de.applyQuaternion(turn));      // kept relative to the chest, so easing survives her turns
    }
  }
  // ease: hold each push a little longer than it is needed, then smooth
  const smooth = list => {
    const n = list.length, at = i => list[loops ? (i + n) % n : Math.min(Math.max(i, 0), n - 1)];
    const held = list.map((_, i) => { let m = at(i); for (let k = -2; k <= 2; k++) if (at(i + k).length() > m.length()) m = at(i + k); return m; });
    return list.map((_, i) => { const s = V(); let t = 0; for (let k = -8; k <= 8; k++) { const w = Math.exp(-k * k / 18); s.addScaledVector(held[loops ? (i + k + n) % n : Math.min(Math.max(i + k, 0), n - 1)], w); t += w; } return s.divideScalar(t); });
  };
  for (const a of arms) { a.wrist = smooth(a.wrist); a.elbow = smooth(a.elbow); }
  const tracks = arms.map(a => clip.tracks.find(t => t.name === a.bones[0].name + '.quaternion'));
  if (tracks.some(t => !t)) return;
  const times = new Float32Array(nF), vals = tracks.map(() => new Float32Array(nF * 4));
  for (let f = 0; f < nF; f++) {
    times[f] = Math.min(f / 30, clip.duration); frame(f); chest.getWorldQuaternion(turn);
    const fade = loops ? 1 : 1 - THREE.MathUtils.smoothstep(f, frames, end);
    arms.forEach((a, i) => {
      const base = a.bones[0].quaternion.clone();
      if (f <= end && fade > 0) {
        const dw = a.wrist[f].clone().applyQuaternion(turn).multiplyScalar(fade), de = a.elbow[f].clone().applyQuaternion(turn).multiplyScalar(fade);
        if (dw.length() + de.length() > 1e-4) swing(a.bones, base, ...a.bones.map(posOf), dw, de);
      }
      a.bones[0].quaternion.toArray(vals[i], f * 4); a.bones[0].quaternion.copy(base);
    });
  }
  tracks.forEach((t, i) => { t.times = times; t.values = vals[i]; });
  fresh();
}
// how far from the spot she stands on any part of the body gets during a clip, metres
function roomFor(clip) {
  const { root, pose } = getRig(), v = new THREE.Vector3(), pts = [];
  root.traverse(o => {
    if (!o.isMesh) return;
    const n = o.geometry.attributes.position.count, step = Math.max(1, Math.floor(n / 120));
    for (let i = 0; i < n; i += step) pts.push([o, i]);
  });
  let r = 0;
  for (let t = 0; t <= clip.duration; t += 0.1) {
    pose(clip, t);
    for (const [o, i] of pts) { o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld); r = Math.max(r, Math.hypot(v.x, v.z)); }
  }
  return r;
}
// Level the feet and straighten the torso lean. The retarget aimed the Mii's bones along the mocap's,
// which leaves the feet pitched toes-down (heels in the air) and the body leaning further forward than the idle.
function getRig() {
  if (rig) return rig;
  const root = SkeletonUtils.clone(gltf.scene), mixer = new THREE.AnimationMixer(root);
  let cur = null, act = null;
  const pose = (c, t) => {
    if (cur !== c) { mixer.stopAllAction(); if (cur) mixer.uncacheClip(cur); act = mixer.clipAction(c); act.play(); cur = c; }
    act.time = t; mixer.update(0); root.updateMatrixWorld(true);
  };
  return (rig = ctx.rig = { root, pose });
}
function postureFix(clip) {
  if (footFix <= 0 && leanFix <= 0) return;
  const { root, pose } = getRig();
  const UP = new THREE.Vector3(0, 1, 0), wq = new THREE.Quaternion(), pq = new THREE.Quaternion(), R = new THREE.Quaternion();
  const f = new THREE.Vector3(), fh = new THREE.Vector3(), side = new THREE.Vector3(), tmp = new THREE.Vector3();
  const P = n => root.getObjectByName(n).getWorldPosition(new THREE.Vector3());
  // 1) feet: which local axis points along the foot in the idle pose, and how high the ankle sits there
  pose(clipsByName.stand, 0.5);
  const feet = footFix <= 0 ? [] : ['footL', 'footR'].map(name => {
    const b = root.getObjectByName(name); b.getWorldQuaternion(wq);
    let best = null;
    for (const a of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) {
      const w = a.clone().applyQuaternion(wq), h = Math.hypot(w.x, w.z);
      if (!best || h > best.h) best = { a, h, w };
    }
    const sgn = Math.sign(best.w.z) || 1;
    return { name, b, axis: best.a, sgn, pitch0: Math.atan2(best.w.y * sgn, best.h), y0: P(name).y, track: clip.tracks.find(t => t.name === name + '.quaternion') };
  }).filter(i => i.track);
  // 2) torso and head lean (measured from the hip -> neck and neck -> head directions, relative to the way she faces)
  const lean = (a, b) => {
    const l = P('thighL').sub(P('thighR')); f.crossVectors(l, UP).normalize();
    const u = P(b).sub(P(a)); return Math.atan2(u.dot(f), u.y);
  };
  const lean0 = { torso: (pose(clipsByName.stand, 0.5), lean('hip', 'neck')), head: lean('neck', 'head') };
  const torso = leanFix <= 0 ? [] : ['spine001', 'neck'].map(name => ({ name, b: root.getObjectByName(name), track: clip.tracks.find(t => t.name === name + '.quaternion') })).filter(i => i.track);
  const all = [...feet, ...torso]; if (!all.length) return;
  const t0 = all[0].track.times[0], t1 = all[0].track.times[all[0].track.times.length - 1];
  const nF = Math.round((t1 - t0) * 30) + 1, times = new Float32Array(nF);
  const vals = all.map(() => new Float32Array(nF * 4)); const sums = all.map(() => 0);
  const fixBone = (i, n, fi, angle, axis) => {            // rotate bone i about a world axis by `angle`, written into its track
    let q = i.b.quaternion.clone();
    if (Math.abs(angle) > 1e-5) {
      i.b.getWorldQuaternion(wq); R.setFromAxisAngle(axis, angle); wq.premultiply(R);
      i.b.parent.getWorldQuaternion(pq); q = pq.invert().multiply(wq); sums[n] += angle;
    }
    q.toArray(vals[n], fi * 4);
  };
  for (let fi = 0; fi < nF; fi++) {
    const t = Math.min(t0 + fi / 30, t1); times[fi] = t; pose(clip, t);
    // read everything from the uncorrected pose first
    const lt = torso.length ? lean('hip', 'neck') - lean0.torso : 0, lh = torso.length ? lean('neck', 'head') - lean0.head : 0;
    const lat = new THREE.Vector3().crossVectors(UP, f).normalize();                // lateral axis (left), f = facing from lean()
    all.forEach((i, n) => {
      if (feet.includes(i)) {
        const b = i.b; b.getWorldQuaternion(wq);
        f.copy(i.axis).applyQuaternion(wq).multiplyScalar(i.sgn); fh.set(f.x, 0, f.z); const h = fh.length();
        const d = Math.atan2(f.y, h) - i.pitch0;                              // negative = toes pointing down more than at idle
        let w = h > 0.3 ? 1 : 0;
        b.getWorldPosition(tmp); w *= Math.min(Math.max(1 - (tmp.y - i.y0) / 0.08, 0), 1);   // only while planted
        let ang = 0, ax = side;
        if (d < 0 && w > 0) { fh.divideScalar(h); ax = side.crossVectors(UP, fh).normalize().clone(); ang = footFix * d * w; }
        fixBone(i, n, fi, ang, ax);
      } else if (i.name === 'spine001') fixBone(i, n, fi, ctx.keepLean ? 0 : -leanFix * Math.max(lt, 0), lat);
      else fixBone(i, n, fi, ctx.keepLean === 'all' ? 0 : -leanFix * Math.max(lh - lt, 0), lat);
    });
    f.set(0, 0, 0);
  }
  all.forEach((i, n) => { i.track.times = times; i.track.values = vals[n]; });
  console.info('postureFix: mean rotation ' + all.map((i, n) => `${i.name} ${(sums[n] / nF * 180 / Math.PI).toFixed(1)}°`).join(', '));
}

// Lift the hip wherever the dance would push the feet through the floor
// (the Mii's legs are shorter than the mocap performer's, so deep bends sink the shoes).
function groundClamp(clip) {
  const hipT = clip.tracks.find(t => t.name === 'hip.position');
  if (!hipT) return;
  if (!probe) {
    const root = SkeletonUtils.clone(gltf.scene);
    const meshes = []; root.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });   // shirt + pants are separate meshes
    const mixer = new THREE.AnimationMixer(root);
    const tmp = new THREE.Vector3();
    const pose = (c, t) => {
      mixer.stopAllAction(); mixer.uncacheClip(c);
      const act = mixer.clipAction(c); act.play(); act.time = t; mixer.update(0);
      root.updateMatrixWorld(true);
    };
    const vyOf = (m, i) => { m.getVertexPosition(i, tmp); tmp.applyMatrix4(m.matrixWorld); return tmp.y; };
    pose(clipsByName.stand, 0);
    // the shoes belong to whichever skinned mesh reaches lowest in the idle pose
    let body = null, lowest = Infinity;
    for (const m of meshes) {
      const n = m.geometry.attributes.position.count; let lo = Infinity;
      for (let i = 0; i < n; i++) lo = Math.min(lo, vyOf(m, i));
      if (lo < lowest) { lowest = lo; body = m; }
    }
    const n = body.geometry.attributes.position.count;
    const feet = []; for (let i = 0; i < n; i++) if (vyOf(body, i) < lowest + 0.12) feet.push(i);   // shoe vertices
    probe = ctx.probe = { minY: Math.max(lowest, 0), feet, pose, vy: i => vyOf(body, i) };   // never let the soles go below y = 0
    console.info(`groundClamp: shoe mesh '${body.name}', idle sole y = ${lowest.toFixed(3)}, ${feet.length} shoe vertices`);
  }
  const { minY, feet, pose, vy } = probe;
  // resample the hip at every frame (the exporter keeps sparse keys), then add the lift
  const t0 = hipT.times[0], t1 = hipT.times[hipT.times.length - 1];
  const nF = Math.round((t1 - t0) * 30) + 1;
  const times = new Float32Array(nF), vals = new Float32Array(nF * 3), off = new Array(nF);
  for (let f = 0, k = 0; f < nF; f++) {
    const t = Math.min(t0 + f / 30, t1);
    while (k < hipT.times.length - 2 && hipT.times[k + 1] < t) k++;
    const ta = hipT.times[k], tb = hipT.times[k + 1] ?? ta, u = tb > ta ? (t - ta) / (tb - ta) : 0;
    times[f] = t;
    for (let c = 0; c < 3; c++) vals[f * 3 + c] = hipT.values[k * 3 + c] + ((hipT.values[(k + 1) * 3 + c] ?? hipT.values[k * 3 + c]) - hipT.values[k * 3 + c]) * u;
    pose(clip, t);
    let m = Infinity; for (const v of feet) m = Math.min(m, vy(v));
    off[f] = Math.max(0, minY - m);
  }
  const sm = off.map((_, i) => Math.max(off[i], (off[i - 1] ?? 0) * 0.6, (off[i + 1] ?? 0) * 0.6));
  for (let f = 0; f < nF; f++) vals[f * 3 + 1] += sm[f];
  hipT.times = times; hipT.values = vals;
  console.info(`groundClamp: raised hip up to ${Math.max(...sm).toFixed(3)} m on ${sm.filter(v => v > 0.002).length}/${nF} frames`);
}

// ---------- waiting in the ring ----------
// While someone else has the middle, everybody in the ring keeps busy: clapping on 2, 4, 6 and 8, grooving from foot to foot, or watching
// with hands on hips. There is no mocap for these: the arms move between a few poses worked out below for each character's own arm length,
// and the body moves on top of the idle, all placed by the music clock.
const RING_MOVES = ['clap', 'groove', 'clap', 'watch'];           // each dancer goes through these, one step apart from their neighbour, so half the ring always claps
const RING_EIGHTS = 2;                                            // eight-counts before moving on to the next one
const RING_FADE = 0.5;                                            // seconds to ease from one to the next
const LOOK_MAX = 0.9, LOOK_EASE = 5;                              // how far heads turn to follow whoever is in the middle (radians), and how fast
const SIDES = ['L', 'R'], ARM = ['bicep', 'forearm', 'hand'], LEG = ['thigh', 'calf', 'foot'];
const _u = new THREE.Vector3(), _v = new THREE.Vector3(), _r = new THREE.Quaternion(), _w = new THREE.Quaternion();
const posOf = o => o.getWorldPosition(new THREE.Vector3());
function turnBone(b, r) {                                         // rotate a bone by a world-space rotation
  b.getWorldQuaternion(_w).premultiply(r);
  b.quaternion.copy(b.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(_w)); b.updateWorldMatrix(false, true);
}
// put the end of a two-bone limb on `to`, with the elbow or knee pointing toward `pole` (a direction)
function placeLimb([upper, lower, end], to, pole) {
  const S = posOf(upper), a = S.distanceTo(posOf(lower)), b = posOf(lower).distanceTo(posOf(end));
  const dir = to.clone().sub(S), dist = THREE.MathUtils.clamp(dir.length(), Math.abs(a - b) + 1e-3, a + b - 1e-4); dir.normalize();
  const along = (a * a + dist * dist - b * b) / (2 * dist), out = Math.sqrt(Math.max(a * a - along * along, 0));
  const joint = S.clone().addScaledVector(dir, along).addScaledVector(pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize(), out);
  const aim = (bone, tip, at) => { const o = posOf(bone); turnBone(bone, _r.setFromUnitVectors(_u.copy(posOf(tip)).sub(o).normalize(), _v.copy(at).sub(o).normalize())); };
  aim(upper, lower, joint);
  aim(lower, end, S.addScaledVector(dir, dist));
}
// arm poses, for the left arm: where the wrist goes (x out from where the hands touch, y from the shoulder, z forward; all in arm lengths),
// where the elbow points, and how far the hand swings up from hanging (radians)
const PALM = 0.035;                                               // wrist to the middle when the hands touch, metres
const RING_POSES = {
  swingUp: { wrist: [0.27, -0.42, 0.60], elbow: [0.6, -1, -0.5], hand: 1.9 },
  swingDown: { wrist: [0.44, -0.72, 0.22], elbow: [0.6, -0.3, -1], hand: 1.1 },
  hips: { wrist: [0.39, -0.80, 0.10], elbow: [1, 0, -0.5], hand: 0.5 },
};
// the clap, from Ellen's own video: together below the chin on the count, up and apart, a big scoop down and out on the count between,
// back up wide, and in. `at` runs over the two counts from one clap to the next.
const CLAP_KEYS = [
  { at: 0, wrist: [0, -0.22, 0.72], elbow: [0.8, -1, -0.2], hand: 2.4 },
  { at: 0.13, wrist: [0, -0.20, 0.72], elbow: [0.8, -1, -0.2], hand: 2.5 },
  { at: 0.34, wrist: [0.58, -0.02, 0.58], elbow: [0.8, -1, -0.3], hand: 2.6 },
  { at: 0.60, wrist: [0.78, -0.55, 0.38], elbow: [0.6, -0.8, -0.8], hand: 1.6 },
  { at: 0.84, wrist: [0.72, -0.06, 0.50], elbow: [0.8, -1, -0.3], hand: 2.4 },
];
const CLAP_STEPS = 48;                                            // the clap is worked out at this many moments
function clapPose(at) {                                           // a smooth curve through the keys; still while the hands are together
  const n = CLAP_KEYS.length, key = i => ({ ...CLAP_KEYS[(i + n) % n], at: CLAP_KEYS[(i + n) % n].at + Math.floor(i / n) });
  let i = 0; while (i < n - 1 && CLAP_KEYS[i + 1].at <= at) i++;
  const K = [i - 1, i, i + 1, i + 2].map(key), d = K[2].at - K[1].at, u = (at - K[1].at) / d;
  const slope = (f, k) => (K[k].wrist[0] === 0 ? 0 : (f(K[k + 1]) - f(K[k - 1])) / (K[k + 1].at - K[k - 1].at) * d);
  const mix = f => { const a = f(K[1]), b = f(K[2]), u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * slope(f, 1) + (3 * u2 - 2 * u3) * b + (u3 - u2) * slope(f, 2); };
  return { wrist: [0, 1, 2].map(c => mix(k => k.wrist[c])), elbow: [0, 1, 2].map(c => mix(k => k.elbow[c])), hand: mix(k => k.hand) };
}
function ringPoses() {                                            // side -> [upper arm, forearm, hand] rotations, for each pose and each moment of the clap
  const { root, pose } = getRig();
  pose(clipsByName.stand, 0);
  const solve = p => Object.fromEntries(SIDES.map(s => {
    const m = s === 'L' ? 1 : -1, bones = ARM.map(n => root.getObjectByName(n + s)), rest = bones.map(b => b.quaternion.clone());
    const S = posOf(bones[0]), len = S.distanceTo(posOf(bones[1])) + posOf(bones[1]).distanceTo(posOf(bones[2]));
    const hang = bones[2].getWorldQuaternion(new THREE.Quaternion()).premultiply(_r.setFromAxisAngle(_u.set(1, 0, 0), -p.hand));
    placeLimb(bones, new THREE.Vector3(m * (PALM + p.wrist[0] * len), S.y + p.wrist[1] * len, S.z + p.wrist[2] * len), new THREE.Vector3(m * p.elbow[0], p.elbow[1], p.elbow[2]));
    bones[2].quaternion.copy(bones[1].getWorldQuaternion(new THREE.Quaternion()).invert().multiply(hang));
    const out = bones.map(b => b.quaternion.clone());
    bones.forEach((b, i) => { b.quaternion.copy(rest[i]); }); root.updateMatrixWorld(true);
    return [s, out];
  }));
  const out = { clap: Array.from({ length: CLAP_STEPS }, (_, i) => solve(clapPose(i / CLAP_STEPS))) };
  for (const [name, p] of Object.entries(RING_POSES)) out[name] = solve(p);
  return out;
}
// The eight-count the dances are lined up with was tuned by ear for them, and its "1" is the last beat (8) of the song's own count: in both
// songs the kick marks the beat after it. The ring counts like the song does, so its 2, 4, 6 and 8 are the backbeat.
const SONG_ONE = 1;                                               // beats from the dances' "1" to the song's
const ringBeat = () => (musicTime() - gridOffset()) / BEAT - phrase * 4 - SONG_ONE;       // beats since the song's "1"; whole numbers are the counts
const ringMove = (beat, place) => RING_MOVES[(((Math.floor(beat / 8 / RING_EIGHTS) + place) % RING_MOVES.length) + RING_MOVES.length) % RING_MOVES.length];
const clapAt = beat => ((((beat - 1) / 2) % 1) + 1) % 1;           // 0 = clapping, on counts 2, 4, 6 and 8
for (const ch of CHARS) withChar(ch, () => { ch.clips = prepClips(); ch.poses = ringPoses(); });
useChar(A);

const scrub = { frame: 158 };
const _q = new THREE.Quaternion();
// ---------- dancer ----------
const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

// one step of a walk toward `target`; w = { pos, yaw }. Returns how squarely she faces the way she's going (0..1).
function stepWalk(w, target, gentle, pace, dt, arc = false) {
  const dx = target.x - w.pos.x, dz = target.z - w.pos.z, dist = Math.hypot(dx, dz);
  const want = Math.atan2(dx, dz);              // the model faces +Z
  const diff = angleDiff(w.yaw, want);
  w.yaw += Math.sign(diff) * Math.min(Math.abs(diff), (gentle ? TURN_SPEED * 0.3 : TURN_SPEED) * dt);
  // walk only once mostly facing the target
  const align = Math.max(gentle ? 0.6 : 0, Math.cos(angleDiff(w.yaw, want)));   // gentle walks keep moving while they turn
  if (arc) { w.pos.x += Math.sin(w.yaw) * WALK_SPEED * pace * dt; w.pos.z += Math.cos(w.yaw) * WALK_SPEED * pace * dt; return 1; }   // keep striding forward and curve round to the target
  const move = Math.min(dist, WALK_SPEED * pace * dt * align * align);
  w.pos.x += dx / dist * move; w.pos.z += dz / dist * move;
  return align;
}

// ---------- personal space (free roam) ----------
// Every dancer claims the floor they are using: the spot they stand or dance on, or the path they are walking plus room
// to dance at the end of it. A new walk may only cross floor nobody else has claimed, so two dancers never meet.
const ROOM_GAP = 0.15;                // clear floor kept between two dancers, metres
const PASS_DIST = 0.15;               // a corner of a route counts as reached from here
const ROUTE_CELL = 0.25;              // grid size for finding a way around, metres
const ROUTE_WAIT = 4;                 // seconds a clicked dancer waits for the way to clear before settling for the nearest spot they can reach
const claimsOf = others => others.flatMap(o => o.claims());
const clearance = (x, z, claims) => { let m = Infinity; for (const c of claims) m = Math.min(m, Math.hypot(x - c.x, z - c.z) - c.r); return m; };
// dancers who already stand too close (a very full floor) may still walk apart, just never closer
const loosen = (d, claims) => claims.map(c => ({ ...c, r: Math.min(c.r, Math.hypot(d.root.position.x - c.x, d.root.position.z - c.z) - d.char.still - ROOM_GAP) }));
function tracePath(d, stops, gentle) {          // the floor a walk through `stops` will really cover, turns included
  const w = { pos: d.root.position.clone(), yaw: d.yaw }, path = [w.pos.clone()];
  let last = path[0];
  stops.forEach((s, i) => {
    const near = i === stops.length - 1 ? ARRIVE_DIST : PASS_DIST;
    for (let n = 0; n < 2000 && Math.hypot(s.x - w.pos.x, s.z - w.pos.z) >= near; n++) {
      stepWalk(w, s, gentle, d.char.legs, 1 / 30);
      if (last.distanceTo(w.pos) > 0.12) path.push(last = w.pos.clone());
    }
  });
  path.push(stops[stops.length - 1].clone());
  return path;
}
const pathClear = (d, path, claims) => path.every(p => clearance(p.x, p.z, claims) >= d.char.still + ROOM_GAP);
// a way to the free spot closest to `to`, around everyone else: { stops, off } (off = how far that spot is from `to`), or null
function findRoute(d, to, claims, loose) {
  const lim = FLOOR_RADIUS - 0.4, half = Math.ceil(lim / ROUTE_CELL), W = 2 * half + 1, from = d.root.position;
  const walk = d.char.still + ROOM_GAP + 0.05, at = i => new THREE.Vector3((i % W - half) * ROUTE_CELL, 0, (Math.floor(i / W) - half) * ROUTE_CELL);
  const open = new Uint8Array(W * W), prev = new Int32Array(W * W).fill(-2), cost = new Float32Array(W * W).fill(Infinity);
  for (let i = 0; i < W * W; i++) { const p = at(i); open[i] = Math.hypot(p.x, p.z) <= lim && clearance(p.x, p.z, loose) >= walk ? 1 : 0; }
  const lineClear = (a, b) => {
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / 0.1));
    for (let k = 1; k <= n; k++) if (clearance(a.x + (b.x - a.x) * k / n, a.z + (b.z - a.z) * k / n, loose) < walk) return false;
    return true;
  };
  // flood the reachable floor from the grid points next to her
  let wave = [];
  for (let i = 0; i < W * W; i++) {
    const p = at(i), l = p.distanceTo(from);
    if (open[i] && l < ROUTE_CELL * 1.5 && lineClear(from, p)) { prev[i] = -1; cost[i] = l; wave.push(i); }
  }
  while (wave.length) {
    const next = new Set();
    for (const i of wave) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const x = i % W + dx, z = Math.floor(i / W) + dz, j = z * W + x;
      if ((!dx && !dz) || x < 0 || z < 0 || x >= W || z >= W || !open[j]) continue;
      const c = cost[i] + Math.hypot(dx, dz) * ROUTE_CELL;
      if (c < cost[j] - 1e-4) { cost[j] = c; prev[j] = i; next.add(j); }
    }
    wave = [...next];
  }
  let end = -1, off = Infinity;
  for (let i = 0; i < W * W; i++) {
    if (prev[i] === -2) continue;
    const p = at(i), l = p.distanceTo(to);
    if (l < off && clearance(p.x, p.z, claims) >= d.room + ROOM_GAP) { off = l; end = i; }
  }
  if (end < 0) return null;
  const cells = []; for (let i = end; i >= 0; i = prev[i]) cells.unshift(at(i));
  if (off < ROUTE_CELL && clearance(to.x, to.z, claims) >= d.room + ROOM_GAP && lineClear(cells[cells.length - 1], to)) { cells.push(to.clone()); off = 0; }
  const stops = [];                               // keep only the corners
  for (let a = from, k = 0; k < cells.length;) {
    let far = k; for (let j = cells.length - 1; j > k; j--) if (lineClear(a, cells[j])) { far = j; break; }
    stops.push(a = cells[far]); k = far + 1;
  }
  return { stops, off };
}

// ---------- the hat trick ----------
// In Killab's video the cap falls off in the floor move, lies there, gets scooped up by his right foot, flies over his head and is caught in his
// left hand; he ends with it in his right. Times are mocap frames, read off the video; places are the Mii's own metres, facing +z.
// `size`: the cap is as big as a Mii's head, so it shrinks a little while it's off, or it would hide his legs and his face.
const HAT = { off: 296.5, land: 306, scoop: 340, hooked: 343, fly: 350, caught: 373, pass: 429, passed: 432, size: 0.72, peak: 1.72,
  floor: { at: [0.60, 0.225, 0.46], crown: [0.93, -0.12, 0.10], brim: [0, 1, 0] },
  // how it turns in the air: [frame, where the crown points, where the brim points]. The toes flick the brim down, right and up again, and the open side comes round to the camera
  tumble: [[351.5, [-0.35, 0.94, -0.1], [-0.94, -0.35, 0]], [353.5, [-0.93, 0.35, -0.2], [-0.35, -0.93, 0]], [356, [-0.80, -0.35, -0.50], [0.55, -0.83, 0]], [359, [-0.30, -0.20, -0.93], [1, 0, 0]], [362, [-0.12, -0.15, -0.98], [0.72, 0.70, 0]], [367, [0.05, -0.12, -0.99], [0, 1, 0]]],
  raise: { from: 414, up: 418, to: 428, down: 431, along: [-0.84, 0.50, 0.30], crown: [-0.55, -0.50, 0.65] },   // both hands on it, held up beside his face
  toe: 0.13, grip: [0, 1.29, -0.50], fist: 0.05, back: 0.8, hop: 0.55, room: 0.50 };                      // toe: ankle to where it hooks; back: seconds from hand to head after the dance; room: how far its middle stays from the middle of his head
class HatTrick {
  constructor(dancer) {
    const get = n => dancer.model.getObjectByName(n);
    this.d = dancer; this.cap = get('cap'); this.head = get('head'); this.foot = get('footR'); this.hands = [get('handL'), get('handR')];
    this.hair = get('EXP_hair'); this.loose = get('hair_loose');
    this.rest = this.cap.matrix.clone(); this.cap.matrixAutoUpdate = false;
    this.mid = new THREE.Vector3(0, CAP.front + 0.10, CAP.z);                                 // the cap's middle, which it turns around
    this.from = null; this.t = 0;
  }
  // a pose is { p: the cap's middle, q: its turn, s: its size }, in the model's space
  pose(m) { const o = { p: this.mid.clone().applyMatrix4(m), q: new THREE.Quaternion(), s: 1 }; m.decompose(new THREE.Vector3(), o.q, _v); o.s = _v.x; return o; }
  matrix(o) { return new THREE.Matrix4().compose(this.mid.clone().multiplyScalar(-o.s).applyQuaternion(o.q).add(o.p), o.q, _v.setScalar(o.s)); }
  mix(a, b, u, v = u) { return { p: a.p.clone().lerp(b.p, u), q: a.q.clone().slerp(b.q, v), s: THREE.MathUtils.lerp(a.s, b.s, u) }; }
  turn(crown, brim) {                                                                         // the crown points along `crown`, the brim as near `brim` as it can
    const y = crown.clone().normalize(), z = brim.clone().addScaledVector(y, -brim.dot(y)).normalize().negate();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z));
  }
  bone(b) { return this.inv.clone().multiply(b.matrixWorld); }
  axis(m, i) { return new THREE.Vector3().setFromMatrixColumn(m, i).normalize(); }
  onHead() { return this.pose(this.bone(this.head).multiply(this.rest)); }
  onFloor() { const f = HAT.floor, v = a => new THREE.Vector3(...a); return { p: v(f.at), q: this.turn(v(f.crown), v(f.brim)), s: HAT.size }; }
  onFoot() {                                                                                  // hanging off the toes, brim up his shin
    const m = this.bone(this.foot), y = this.axis(m, 1), up = this.axis(m, 2);
    return { p: new THREE.Vector3().setFromMatrixPosition(m).addScaledVector(y, HAT.toe), q: this.turn(y, up), s: HAT.size };
  }
  inHand(i, f) {                                                                               // held by the brim, the crown sticking out past the fist
    const m = this.bone(this.hands[i]), y = this.axis(m, 1), q = this.turn(this.axis(m, 2), y.clone().negate()), R = HAT.raise, g = new THREE.Vector3(...HAT.grip);
    q.slerp(this.turn(new THREE.Vector3(...R.crown), new THREE.Vector3(...R.along).negate()), ease((f - R.from) / (R.up - R.from)) * ease((R.down - f) / (R.down - R.to)));
    const p = new THREE.Vector3().setFromMatrixPosition(m).addScaledVector(y, HAT.fist).sub(g.sub(this.mid).multiplyScalar(HAT.size).applyQuaternion(q));
    return { p, q, s: HAT.size };
  }
  clear(o, k = 1) {
    const c = new THREE.Vector3(0, 1.25, 0).applyMatrix4(this.bone(this.head).multiply(this.rest)), d = o.p.clone().sub(c), n = d.length();
    if (n < HAT.room) o.p.addScaledVector(d.divideScalar(Math.max(n, 1e-3)), (HAT.room - n) * k);
    return o;
  }
  // thrown from a to b with a constant pull downward, over `peak` metres
  flight(a, b, u, peak) {
    const o = this.mix(a, b, u), top = Math.max(peak, a.p.y, b.p.y) + 1e-3, up = Math.sqrt(top - a.p.y), down = Math.sqrt(top - b.p.y), k = u * (up + down) - up;
    o.p.y = top - k * k;
    return o;
  }
  at(f) {
    const H = HAT, u = (a, b) => THREE.MathUtils.clamp((f - a) / (b - a), 0, 1), spin = (o, axis, a) => { o.q.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, a)); return o; };
    if (f < H.off) return null;
    if (f < H.land) {                                                                         // slips off and drops; where he let go of it is remembered
      this.drop ??= this.onHead();
      const v = u(H.off, H.land), o = this.mix(this.drop, this.onFloor(), v, Math.min(v * 1.3, 1)), out = Math.sin(Math.PI * v ** 0.8);
      o.p.x += 0.26 * out; o.p.z += 0.16 * out; o.p.y = THREE.MathUtils.lerp(this.drop.p.y, H.floor.at[1], v * v) + 0.08 * out;   // clear of his forehead
      return o;
    }
    if (f < H.scoop) { const o = this.onFloor(), t = f - H.land; o.p.y += 0.035 * Math.abs(Math.sin(t * 0.7)) * Math.exp(-t * 0.35); return spin(o, new THREE.Vector3(0, 0, 1), 0.22 * Math.sin(t * 0.7) * Math.exp(-t * 0.25)); }
    if (f < H.hooked) return this.mix(this.onFloor(), this.onFoot(), ease(u(H.scoop, H.hooked)));
    if (f < H.fly) { this.kick = null; return this.onFoot(); }
    if (f < H.caught) {
      this.kick ??= this.onFoot();
      const v = u(H.fly, H.caught), o = this.flight(this.kick, this.inHand(0, f), v, H.peak); o.p.z += 0.20 * Math.sin(Math.PI * v); o.p.x += 0.16 * Math.sin(Math.PI * v ** 0.7);   // round his head
const T = [[H.fly, this.kick.q], ...H.tumble.map(([at, c, b]) => [at, this.turn(new THREE.Vector3(...c), new THREE.Vector3(...b))]), [H.caught, this.inHand(0, f).q]];
      const n = T.findLastIndex(([at]) => f >= at); o.q.copy(T[n][1]).slerp(T[n + 1][1], (f - T[n][0]) / (T[n + 1][0] - T[n][0]));
      return this.clear(o, ease(v * 6));
    }
    if (f < H.pass) return this.clear(this.inHand(0, f));
    return f < H.passed ? this.mix(this.inHand(0, f), this.inHand(1, f), ease(u(H.pass, H.passed))) : this.inHand(1, f);
  }
  update(dt) {
    const d = this.d, f = d.state === 'dance' ? d.actions.dance.time * 30 + 1 : d.state === 'scrub' ? scrub.frame + 1 : null;
    d.root.updateWorldMatrix(true, true); this.inv = d.model.matrixWorld.clone().invert();
    let o = null, on = false;                                                                 // on: low enough to press the hair flat again
    if (f !== null) {
      if (f < HAT.off) this.drop = null;
      if (f < HAT.fly) this.kick = null;
      o = this.at(f); this.held = f >= HAT.passed; this.last = o; this.t = 0;
    } else if (this.last) {                                                                   // the dance is over: flip it back onto his head
      const u = (this.t += dt) / HAT.back;
      if (u < 1) {
        const from = this.held ? this.inHand(1, 999) : this.last, to = this.onHead(); o = this.flight(from, to, ease(u), to.p.y + HAT.hop);
        o.s = THREE.MathUtils.lerp(from.s, 1, ease(u)); o.q.premultiply(new THREE.Quaternion().setFromAxisAngle(this.axis(this.bone(this.head), 0), 2 * Math.PI * ease(u / 0.65))); this.clear(o, ease((0.7 - u) / 0.15)); on = u > 0.88;
      } else this.last = null;
    }
    this.cap.matrix.copy(o ? this.bone(this.head).invert().multiply(this.matrix(o)) : this.rest); this.cap.matrixWorldNeedsUpdate = true;
    this.loose.visible = !!o && !on; this.hair.traverse(h => { if (h.isMesh && h !== this.loose) h.visible = !o || on; });
    this.cap.getObjectByName('cap_hair').visible = !o || on;
  }
}

class Dancer {
  constructor({ position, char, danceClip = 'dance_1' }) {
    this.char = char;
    this.tag = document.createElement('div'); this.tag.className = 'tag'; this.tag.textContent = char.label; document.getElementById('labels').appendChild(this.tag);
    this.home = position.clone();   // her place in the ring
    this.mission = null;             // 'perform' (heading to the middle) | 'home' (heading back to the ring)
    const clips = char.clips, clipsByName = char.clipsByName;
    this.root = new THREE.Group();
    this.model = SkeletonUtils.clone(char.gltf.scene);
    this.root.add(this.model);
    this.root.position.copy(position);
    this.model.traverse(o => {
      if (o.isSkinnedMesh || o.isMesh) {
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const transparent = mats.some(m => m.transparent);
        o.castShadow = !transparent;
        if (transparent) mats.forEach(m => { m.depthWrite = false; });
        // The face parts are see-through sprites a few cm apart, sorted by their centres, so a tilted head could draw an eye or the blush over
        // the glasses. Glasses always go last; heads and hair still hide them, because those are solid.
        if (mats.some(m => /^mii_glasses/.test(m.name))) o.renderOrder = 1;
      }
    });
    this.blinker = char.lids ? new Blinker(this.model, char.lids) : null;
    this.smiler = char.smiles ? new Smiler(this.model, char.smiles, SMILES[char.id].grins) : null;
    this.hat = HAT_TRICK && char.hatTrick ? new HatTrick(this) : null;
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = {
      idle: this.mixer.clipAction(clips.idle),
      walk: this.mixer.clipAction(clips.walk),
      dance: this.mixer.clipAction(clips[danceClip]),
    };
    this.danceName = danceClip;
    this.actions.scrub = this.mixer.clipAction(clipsByName[danceClip]); this.actions.scrub.timeScale = 0;
    this.danceDur = clips[danceClip].duration;
    this.actions.dance.timeScale = 0;       // dance time is driven by the music clock, not the mixer
    this.danceStart = 0; this.waitUntil = null;
    this.slot = null;                // cypher: the synced start this walk to the middle is timed for
    this.bones = [];
    this.model.traverse(o => {
      if (!o.isBone) return;
      let depth = 0; for (let p = o.parent; p && p !== this.model; p = p.parent) depth++;
      this.bones.push({ bone: o, depth, root: o.name === 'hip', q: new THREE.Quaternion(), p: new THREE.Vector3(), mq: new THREE.Quaternion(), mp: new THREE.Vector3(), ov: false });
    });
    this.tr = null;
    this.ring = { clap: 0, groove: 0, watch: 0 }; this.look = 0; this.lastBeat = 0;      // how much of each ring move is showing, and which way the head is turned
    this.part = Object.fromEntries(this.bones.map(b => [b.bone.name, b]));
    this.state = null;
    this.target = null;
    this.yaw = 0;
    this.faceYaw = null;
    this.route = []; this.path = [];    // free roam: corners still to walk to, and the floor claimed for the walk
    this.wish = null;                   // a clicked spot she can't get to yet
    this.settling = null;               // the spot she just danced on, hers until the last pose has settled
    this.setState('idle');
    // remember the exact pose she has on first load, to return to after a dance
    this.mixer.update(0);
    for (const b of this.bones) { b.q0 = b.bone.quaternion.clone(); b.p0 = b.bone.position.clone(); b.s0 = b.bone.scale.clone(); }
    // invisible pick proxy
    this.hit = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.9 + char.tall, 8), new THREE.MeshBasicMaterial({ visible: false }));
    this.hit.position.y = 0.95 + char.tall / 2; this.hit.userData.dancer = this;
    this.root.add(this.hit);
    scene.add(this.root);
  }
  mocapFrame() {                              // the mocap frame on show, or null when not dancing
    if (this.state === 'scrub') return scrub.frame;
    return this.state === 'dance' ? this.char.tune.startFrame + (this.actions.dance.time - this.runUp()) * 30 : null;
  }
  runUp() { return introOf(this.char.tune); }                                   // seconds of mocap before this character's synced start
  introRate() { return this.char.introSync ? this.rate() : 1; }                 // the run-up plays at the mocap's own speed, or at the song's tempo with `introSync`
  introT() { return this.runUp() / this.introRate(); }                          // how long the run-up takes on the floor
  danceEnd() { return this.danceStart + (loopDance ? Infinity : (this.danceDur - this.runUp()) / this.rate()); }   // music time when the choreography is over
  curtain(start) { return start - this.introT() - ENTER_TIME; }                 // music time to be on the spot for a dance whose synced start is `start`
  rate() { return speed * this.char.tune.beatFrames / MOCAP_BEAT_FRAMES; }      // playback rate: the song's tempo fit, scaled for this character's own mocap beat
  get room() { return this.char.rooms[this.danceName]; }
  claims() {                                  // the floor this dancer needs, as circles
    const { x, z } = this.root.position, { still } = this.char, out = [];
    const dancing = this.state === 'dance' || this.state === 'scrub' || this.waitUntil !== null;
    out.push({ x, z, r: dancing ? this.room : still });
    if (this.settling) out.push({ x: this.settling.x, z: this.settling.z, r: this.room });
    if (this.state === 'walk' && this.target) {
      for (const p of this.path) out.push({ x: p.x, z: p.z, r: still });
      const end = this.route[this.route.length - 1] ?? this.target;
      out.push({ x: end.x, z: end.z, r: this.room });
    }
    return out;
  }
  others() { return dancers.filter(o => o !== this); }
  follow(stops, path, soft = 0) {             // walk a checked route
    this.walkTo(stops[0], soft);
    this.route = stops.slice(1).map(p => p.clone().setY(0)); this.path = path;
  }
  // go to `point` without crossing anyone; around them if needed, and to the closest free spot if it's taken. False: no way through yet.
  goClear(point, anywhere = false) {
    const claims = claimsOf(this.others()), loose = loosen(this, claims), to = point.clone().setY(0);
    let stops = [to], path = tracePath(this, stops, false);
    if (clearance(to.x, to.z, claims) < this.room + ROOM_GAP || !pathClear(this, path, loose)) {
      const found = findRoute(this, to, claims, loose);
      if (!found || (found.off > 2.5 && !anywhere)) return false;
      stops = found.stops; path = tracePath(this, stops, false);
    }
    this.follow(stops, path);
    return true;
  }
  sendTo(point) {
    this.mission = null; this.wish = null;
    if (this.goClear(point)) return;
    this.target = null; this.route = []; this.path = []; this.waitUntil = null;
    this.setState('idle', FADE, this.state === 'dance' ? RETURN_TIME : 0);         // stand aside until the way is clear
    this.wish = { point: point.clone(), t: 0, next: 0.25 };
  }
  setDance(clip) {
    const st = this.state;
    this.mixer.stopAllAction();
    this.mixer.uncacheClip(this.actions.dance.getClip());
    this.actions.dance = this.mixer.clipAction(clip); this.actions.dance.timeScale = 0;
    this.danceDur = clip.duration;
    this.state = null; this.setState(st);
  }
  // procedural pose transition: remember the current pose, then each joint springs from it to the new animation
  snapshot(dur) {
    for (const b of this.bones) { b.q.copy(b.bone.quaternion); b.p.copy(b.bone.position); }
    this.tr = { t: 0, dur };
    for (const k in this.ring) this.ring[k] = 0;      // the remembered pose already has the ring move in it
    this.look = 0;
  }
  // The mixer only writes a bone when its own cached value changes (static idle tracks never do), so any
  // override must be undone before the next mixer.update or the bone stays stuck on the overridden value.
  undoTransition() {
    for (const b of this.bones) if (b.ov) { b.bone.quaternion.copy(b.mq); b.bone.position.copy(b.mp); b.ov = false; }
  }
  applyTransition(dt) {
    if (!this.tr) return;
    const tr = this.tr; tr.t += dt;
    let done = true;
    for (const b of this.bones) {
      const delay = Math.min(b.depth * STAGGER, MAX_STAGGER);
      const u = Math.min(Math.max((tr.t - delay) / tr.dur, 0), 1);
      if (u < 1) done = false;
      const e = u >= 1 ? 1 : settle(SETTLE_K * u) / SETTLE_NORM;   // smooth settle, normalised to land exactly on 1
      if (e >= 1) continue;
      _q.copy(b.bone.quaternion);
      b.mq.copy(b.bone.quaternion); b.mp.copy(b.bone.position); b.ov = true;
      b.bone.quaternion.copy(b.q).slerp(_q, e);
      b.bone.position.copy(b.p).lerp(b.mp, e);   // blend from the snapshot toward the live (un-overridden) position; all joints so nothing pops
    }
    if (done) this.tr = null;
  }
  // in the ring with nothing to do: not the one in the middle, and not about to dance
  get waiting() { return cypher.on && this.state === 'idle' && !this.target && this.waitUntil === null && cypher.current !== this; }
  // clap, groove or watch on top of whatever the clips are playing
  ringMoves(dt) {
    const beat = ringBeat(), w = this.ring;
    const now = this.waiting ? ringMove(beat, dancers.indexOf(this)) : group.on && this.state === 'idle' && !this.target ? group.moveFor(this) : null;
    let all = 0;
    for (const k in w) { w[k] = THREE.MathUtils.clamp(w[k] + (k === now ? dt : -dt) / RING_FADE, 0, 1); all += w[k]; }
    // follow whoever has the middle, or is on the way there
    let to = 0;
    if (now && cypher.current) {
      cypher.current.part.hip.bone.getWorldPosition(_v).sub(this.root.position);
      to = THREE.MathUtils.clamp(angleDiff(this.yaw, Math.atan2(_v.x, _v.z)), -LOOK_MAX, LOOK_MAX);
    }
    this.look += (to - this.look) * (1 - Math.exp(-LOOK_EASE * dt));
    if (all <= 0 && Math.abs(this.look) < 1e-3) return;
    const own = name => {                             // about to change this bone: keep the clip's value for undoTransition
      const b = this.part[name];
      if (!b.ov) { b.mq.copy(b.bone.quaternion); b.mp.copy(b.bone.position); b.ov = true; }
      return b.bone;
    };
    const clap = ease(w.clap), groove = ease(w.groove), watch = ease(w.watch);
    const side = Math.cos(Math.PI * beat), down = 0.5 + 0.5 * Math.cos(2 * Math.PI * beat);   // side: one foot on each count; down: lowest on the count
    const slow = Math.sin(Math.PI * beat / 8), k = this.char.legs;
    this.root.rotation.y = this.yaw; this.root.updateWorldMatrix(true, true);
    // hips: shift over one foot, knees giving on the count, feet staying where they are
    const legs = SIDES.map(s => LEG.map(n => own(n + s))), feet = legs.map(l => [posOf(l[2]), l[2].getWorldQuaternion(new THREE.Quaternion())]);
    const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)), left = new THREE.Vector3(fwd.z, 0, -fwd.x), up = new THREE.Vector3(0, 1, 0);
    const over = (0.05 * side * groove + 0.03 * slow * watch) * k, hip = own('hip');
    hip.position.x += over;                           // the hip's parent is not rotated, so its x is her left
    hip.position.y -= ((0.012 + 0.035 * down) * groove + (0.008 + 0.022 * down) * clap + 0.008 * watch) * k;
    hip.updateWorldMatrix(false, true);
    const tilt = (name, axis, angle) => turnBone(own(name), new THREE.Quaternion().setFromAxisAngle(axis, angle));
    tilt('hip', fwd, 0.05 * side * groove + 0.04 * slow * watch);
    legs.forEach((l, i) => {
      placeLimb(l, feet[i][0], fwd);
      l[2].quaternion.copy(l[1].getWorldQuaternion(_w).invert().multiply(feet[i][1])); l[2].updateWorldMatrix(false, true);
    });
    // chest and head
    tilt('spine001', fwd, -0.10 * side * groove - 0.06 * slow * watch);
    tilt('spine002', up, 0.14 * side * groove);
    tilt('neck', up, this.look * 0.4);
    tilt('head', up, this.look * 0.6 - 0.10 * side * groove);
    tilt('head', left, (0.07 * groove + 0.05 * clap + 0.04 * watch) * down);
    // arms
    const sum = clap + groove + watch, P = this.char.poses, c = clapAt(beat) * CLAP_STEPS, c0 = P.clap[Math.floor(c) % CLAP_STEPS], c1 = P.clap[(Math.floor(c) + 1) % CLAP_STEPS];
    if (sum > 0) for (const s of SIDES) {
      const swing = 0.5 + (s === 'L' ? 0.5 : -0.5) * side;
      ARM.forEach((n, i) => {
        const q = own(n + s).quaternion, mix = new THREE.Quaternion().slerpQuaternions(c0[s][i], c1[s][i], c % 1);
        mix.slerp(_r.slerpQuaternions(P.swingDown[s][i], P.swingUp[s][i], swing), groove / Math.max(clap + groove, 1e-6));
        mix.slerp(P.hips[s][i], watch / sum);
        q.slerp(mix, Math.min(sum, 1));
      });
    }
  }
  setState(next, fade = FADE, soft = 0) {
    if (this.state === next) return;
    if (soft && this.state === 'dance' && this.char.walkOff) this.stepOff();
    if (soft) this.snapshot(soft);
    if (this.state === 'dance') this.settling = { x: this.root.position.x, z: this.root.position.z, t: RETURN_TIME + MAX_STAGGER };
    if (next === 'idle' && this.state === 'dance') {          // back to the original standing pose
      this.mixer.stopAllAction();
      for (const b of this.bones) { b.bone.quaternion.copy(b.q0); b.bone.position.copy(b.p0); b.bone.scale.copy(b.s0); }
    }
    const prev = this.actions[this.state], cur = this.actions[next];
    if (prev && soft) prev.stop();                         // hard switch: stop the old action first
    cur.reset().setEffectiveWeight(1).setEffectiveTimeScale(next === 'dance' ? 0 : 1).play();
    if (prev && !soft) prev.crossFadeTo(cur, fade, false);
    if (next === 'walk' && this.char.walkOff && prev === this.actions.dance) { cur.time = this.strideAt(); this.arc = true; }
    this.state = next;
  }
  // a `walkOff` dance ends walking away from its spot. Leave him where his body is, rather than letting the hips slide back to where he started
  stepOff() {
    const hip = this.model.getObjectByName('hip'), idle = this.char.clipsByName.stand.tracks.find(t => t.name === 'hip.position').values, d = new THREE.Vector3(hip.position.x - idle[0], 0, hip.position.z - idle[2]);
    hip.position.x -= d.x; hip.position.z -= d.z;
    hip.parent.getWorldQuaternion(_q); d.applyQuaternion(_q);
    this.root.position.x += d.x; this.root.position.z += d.z;
  }
  // the moment of the walk cycle whose legs are closest to the remembered pose, so the next step carries on from the last one
  strideAt() {
    const clip = this.actions.walk.getClip(), legs = SIDES.flatMap(s => ['thigh', 'calf'].map(b => [clip.tracks.find(t => t.name === `${b}${s}.quaternion`), this.bones.find(o => o.bone.name === b + s)])).filter(([t, b]) => t && b);
    let best = 0, near = Infinity;
    const at = legs.map(([t]) => t.createInterpolant());
    for (let time = 0; time < clip.duration; time += 1 / 60) {
      const off = legs.reduce((sum, [, b], i) => sum + b.q.angleTo(_q.fromArray(at[i].evaluate(time))) ** 2, 0);
      if (off < near) { near = off; best = time; }
    }
    return best;
  }
  walkTo(point, soft = 0) {
    this.target = point.clone().setY(0); this.route = []; this.path = []; this.wish = null;
    this.faceYaw = null; this.waitUntil = null; this.gentle = false; this.slot = null; this.arc = false;
    this.setState('walk', FADE, soft);
  }
  goHome(soft = 0) {          // back to her place in the ring, then face the middle
    this.mission = 'home';
    this.walkTo(this.home, soft);
    this.gentle = soft > 0;
  }
  rearm() {          // wait idle for the next eight-count on the current song's clock
    this.setState('idle');
    this.danceStart = nextDanceStart(musicTime() + this.introT());
    this.waitUntil = this.danceStart - this.introT() - ENTER_TIME;
  }
  wanderOff() {      // walk on the way she's facing, or the nearest direction with free floor; the dance pose settles into the walk
    const lim = FLOOR_RADIUS - 0.8, claims = claimsOf(this.others()), loose = loosen(this, claims), side = Math.random() < 0.5 ? 1 : -1;
    for (let k = 0; k < 36; k++) {
      const turn = Math.ceil(Math.floor(k / 2) / 2) * (Math.floor(k / 2) % 2 ? side : -side) * (Math.PI / 9);   // 0, then 20 degrees to either side, 40... two distances each
      const r = WANDER_MIN + Math.random() * (WANDER_MAX - WANDER_MIN);
      const p = this.root.position.clone().add(new THREE.Vector3(Math.sin(this.yaw + turn) * r, 0, Math.cos(this.yaw + turn) * r)).setY(0);
      const edge = Math.hypot(p.x, p.z);
      if (edge > lim) p.multiplyScalar((lim * 0.85) / edge);                       // near the rim: bend the path back inward
      if (clearance(p.x, p.z, claims) < this.room + ROOM_GAP) continue;
      const path = tracePath(this, [p], true);
      if (!pathClear(this, path, loose)) continue;
      this.follow([p], path, RETURN_TIME);
      this.gentle = true;                                                          // any turning happens gradually during the walk
      return;
    }
    this.setState('idle', FADE, RETURN_TIME); this.rearm();                        // boxed in: dance here again
  }
  update(dt) {
    this.blinker?.update(dt);
    const beat = ringBeat();
    if (this.state === 'idle' && Math.abs(beat - this.lastBeat - dt / BEAT) > 0.25) this.snapshot(RING_FADE);   // the music jumped (new tempo): ease over to the new count
    this.lastBeat = beat;
    if (this.waitUntil !== null && (musicTime() >= this.waitUntil || musicTime() < this.waitUntil - 2 * BAR)) { this.waitUntil = null; this.setState('dance', FADE, ENTER_TIME); }
    if (this.state === 'scrub') this.actions.scrub.time = scrub.frame / 30;
    if (this.state === 'dance') {
      const S = this.runUp(), spd = this.rate();
      const loop = (this.danceDur - S) / spd;   // real seconds from the synced start to the end of the clip
      const el = musicTime() - this.danceStart;   // 0 = the synced start; negative = the run-up before it
      if (loopDance) {
        const ph = ((el % loop) + loop) % loop;
        this.actions.dance.time = Math.min(this.danceDur, S + ph * spd);
        this.danceFrac = ph / loop;
      } else if (el >= loop || el < -(this.introT() + 2 * BAR)) {
        this.danceFrac = 1;                                  // choreography finished
        if (group.on) group.finished(this);                   // cheer on whoever is still dancing
        else if (cypher.on) cypher.finished(this);            // back to the ring; the next dancer takes the middle
        else if (wander) this.wanderOff(); else this.setState('idle', FADE, RETURN_TIME);   // walk off, or settle back to idle
      } else {
        // before the synced start: original mocap speed (unless `introSync`); from the synced start on: tempo-fitted speed
        const tc = el < 0 ? S + Math.max(el * this.introRate(), -S) : S + el * spd;
        this.actions.dance.time = Math.min(this.danceDur, Math.max(0, tc));
        this.danceFrac = Math.max(0, el) / loop;
      }
    }
    if (this.settling && (this.settling.t -= dt) <= 0) this.settling = null;
    if (this.wish) {
      const w = this.wish; w.t += dt;
      if (w.t >= w.next) { w.next = w.t + 0.25; this.goClear(w.point, w.t > ROUTE_WAIT); }   // walking there clears the wish
    }
    this.undoTransition();
    this.mixer.update(dt);
    this.applyTransition(dt);
    this.smiler?.update(dt, this.mocapFrame());
    if (this.state === 'walk' && this.target) {
      const d = this.target.clone().sub(this.root.position); d.y = 0;
      const dist = d.length();
      while (this.path.length > 1 && this.path[1].distanceTo(this.root.position) <= this.path[0].distanceTo(this.root.position)) this.path.shift();   // floor behind her is free again
      if (this.route.length && dist < PASS_DIST) {
        this.target = this.route.shift();
      } else if (dist < ARRIVE_DIST && this.mission === 'home') {
        this.target = null; this.mission = null; this.gentle = false;
        this.faceYaw = Math.atan2(-this.root.position.x, -this.root.position.z);   // back in the ring, facing the middle
        this.setState('idle');
      } else if (dist < ARRIVE_DIST && this.mission === 'group') {
        this.target = null; this.mission = null; this.gentle = false;
        this.faceYaw = group.yaw;                                                  // in formation, facing the camera; the group says when to dance
        this.setState('idle');
      } else if (dist < ARRIVE_DIST) {
        this.target = null; this.mission = null;
        // arrive: turn to face the camera, then dance
        const toCam = camera.position.clone().sub(this.root.position);
        this.faceYaw = Math.atan2(toCam.x, toCam.z);
        // wait (idle) for the next bar line, then launch the choreography on the one
        this.setState('idle');
        const early = this.slot === null ? Infinity : this.curtain(this.slot) - musicTime();   // seconds in hand; a walk timed by the cypher has next to none
        this.danceStart = Math.abs(early) < 1 ? this.slot : nextDanceStart(musicTime() + this.introT());          // leave room for the run-up before the synced start
        this.waitUntil = this.curtain(this.danceStart); this.slot = null;
      } else {
        // on the way to a slot in the cypher: walk a little faster or slower to get there right on time
        const pace = this.slot === null ? 1 : THREE.MathUtils.clamp((dist - ARRIVE_DIST) / (WALK_SPEED * this.char.legs * Math.max(this.curtain(this.slot) - musicTime(), 0.01)), 0.8, 1.25);
        const w = { pos: this.root.position, yaw: this.yaw };
        const align = stepWalk(w, this.target, this.gentle, this.char.legs * pace, dt, this.arc);
        if (Math.abs(angleDiff(w.yaw, Math.atan2(this.target.x - w.pos.x, this.target.z - w.pos.z))) < 0.1) this.arc = false;
        this.yaw = w.yaw;
        this.actions.walk.timeScale = (0.4 + 0.6 * align) * pace;
      }
    } else if (this.faceYaw !== null) {
      const diff = angleDiff(this.yaw, this.faceYaw);
      this.yaw += Math.sign(diff) * Math.min(Math.abs(diff), TURN_SPEED * 0.6 * dt);
    }
    this.root.rotation.y = this.yaw;
    this.ringMoves(dt);
    this.hat?.update(dt);
  }
}

// spawn
const dancers = [];
for (let i = 0; i < DANCER_COUNT; i++) {
  const a = (i / DANCER_COUNT) * Math.PI * 2, r = DANCER_COUNT === 1 ? 0 : 2 + (i % 3) * 1.3;
  const rr = CYPHER ? CYPHER_R : r;
  const d = new Dancer({ position: new THREE.Vector3(Math.sin(a) * rr, 0, Math.cos(a) * rr), char: CHARS[i % CHARS.length] });
  if (CYPHER) d.yaw = Math.atan2(-d.root.position.x, -d.root.position.z);   // everyone faces the middle
  dancers.push(d);
}
// the cypher: dancers ring the floor; one at a time takes the middle for a full dance, then rejoins the ring.
// Dances can only start on an eight-count, so the next dancer stays in the ring until it's time to go, and walks in to arrive right on their start.
const WALK_OFF_TIME = 2;            // extra seconds for a `walkOff` dancer, who curves round in front of the middle before leaving
const CLEAR_TIME = 2.5;             // seconds between the end of a dance and the next dancer reaching the middle, so the two pass each other with room
const cypher = {
  on: CYPHER, order: [], idx: -1, current: null,
  next: null,                       // on the way in while `current` is still finishing
  plan: null,                       // who goes next, when they leave the ring, and the synced start they walk in for
  start() {
    this.on = true; this.order = dancers.slice(); this.idx = -1; this.current = this.next = this.plan = null;
    for (const d of dancers) if (d.state !== 'idle' || d.target || d.waitUntil !== null || d.home.distanceTo(d.root.position) > 2 * ARRIVE_DIST) { d.mission = null; d.goHome(d.state === 'dance' ? RETURN_TIME : 0); }
  },
  stop() { this.on = false; this.current = this.next = this.plan = null; for (const d of dancers) { d.mission = null; d.slot = null; } },
  tick() {
    if (!this.on || this.next || (this.current && this.current.state !== 'dance')) return;
    const now = musicTime(), free = this.current ? this.current.danceEnd() + (this.current.char.walkOff ? WALK_OFF_TIME : 0) : -Infinity;      // when the middle is free
    if (free === Infinity) return;
    let i = this.idx, d = null;
    for (let k = 1; k <= this.order.length && !d; k++) {                                     // next in line who is standing in the ring
      const o = this.order[(this.idx + k) % this.order.length];
      if (o !== this.current && o.state === 'idle' && !o.target && o.waitUntil === null) { d = o; i = (this.idx + k) % this.order.length; }
    }
    if (!d) return;
    const p = this.plan, stale = !p || p.d !== d || Math.abs(p.free - free) > 0.01 || now > p.leave + 0.5 || p.leave > Math.max(now, free) + 2 * EIGHT;
    if (stale) {
      const walk = Math.max(0, Math.hypot(d.root.position.x, d.root.position.z) - ARRIVE_DIST) / (WALK_SPEED * d.char.legs);
      const start = nextDanceStart(Math.max(now + walk, free + CLEAR_TIME) + ENTER_TIME + d.introT());
      this.plan = { d, i, free, start, leave: d.curtain(start) - walk };
    }
    if (now < this.plan.leave) return;
    d.mission = 'perform'; d.walkTo(new THREE.Vector3(0, 0, 0)); d.slot = this.plan.start;
    this.idx = this.plan.i; this.plan = null;
    if (this.current) this.next = d; else this.current = d;
  },
  finished(d) {
    d.goHome(RETURN_TIME);
    if (d === this.current) { this.current = this.next; this.next = null; } else if (d === this.next) this.next = null;
  },
};
// the group dance: everybody drops what they're doing, walks into a formation facing the camera and bounces on the beat. Each dancer then plays
// their own run-up, timed so that all the dances hit the same "1" together. Afterwards the lobby goes back to what it was doing.
const GROUP_COL = 2.3, GROUP_ROW = 2.0;       // metres between neighbours in a row, and between rows (every other row stands in the gaps)
const GROUP_READY = 1.2;                      // seconds everyone gets in formation, at the least, before the first run-up
const GROUP_CHEER = 1.5;                      // seconds together after the last dance
const GROUP_TALL = 6;                         // how strongly shorter dancers are put in front (square metres of extra walking it's worth)
const GROUP_TWINS = 4;                        // the same for two dancers with the same face side by side
const GROUP_BUMP = 200;                       // the same for walks that would run into each other
const GROUP_NEAR = 2 * Math.max(...CHARS.map(c => c.still)) + 0.05;       // bodies closer than this touch
const WALK_TICK = 0.1;                        // walks are compared at this many seconds apart
function walkTrack(d, from, yaw, to, gentle) {                            // where she is at every WALK_TICK of a walk
  const w = { pos: from.clone(), yaw }, out = [w.pos.clone()];
  for (let n = 1; n < 3000 && Math.hypot(to.x - w.pos.x, to.z - w.pos.z) >= ARRIVE_DIST; n++) {
    stepWalk(w, to, gentle, d.char.legs, WALK_TICK / 3);
    if (n % 3 === 0) out.push(w.pos.clone());
  }
  out.push(to.clone());
  return out;
}
function tracksBump(a, b) {                                               // seconds two walks spend too close (whoever arrives first stands there)
  let t = 0;
  for (let i = 0, n = Math.max(a.length, b.length); i < n; i++) {
    const p = a[Math.min(i, a.length - 1)], q = b[Math.min(i, b.length - 1)];
    if (Math.hypot(p.x - q.x, p.z - q.z) < GROUP_NEAR) t += WALK_TICK;
  }
  return t;
}
const countEl = document.getElementById('count');
const group = {
  on: false, resume: null, roaming: new Set(), yaw: 0,
  start: 0,                         // the synced start everyone shares, in music time
  done: new Set(),                  // who has finished their dance
  cheer: 0, shown: '',
  begin() {
    this.resume = cypher.on;
    this.roaming = new Set(cypher.on ? [] : dancers.filter(d => d.state === 'dance' || d.state === 'walk' || d.waitUntil !== null || d.wish));      // free roam: who was busy walking and dancing
    cypher.stop();
    this.on = true; this.done.clear(); this.cheer = 0;
    this.yaw = Math.atan2(camera.position.x, camera.position.z);      // the formation is centred on the floor
    const walks = this.formation();
    dancers.forEach((d, i) => {
      const soft = d.state === 'dance' || d.state === 'scrub';
      d.walkTo(walks[i].to, soft ? RETURN_TIME : 0);
      d.mission = 'group'; d.gentle = soft;
    });
    this.arm(Math.max(...walks.map(w => w.time)));
    groupLabel();
  },
  // the first shared "1" that leaves everyone time to walk over, get ready and play their run-up
  arm(walk) {
    this.start = nextDanceStart(musicTime() + walk + GROUP_READY + ENTER_TIME + Math.max(...dancers.map(d => d.introT())));
  },
  spots() {                         // rows facing the camera, the front one first
    const n = dancers.length, per = n <= 3 ? n : n === 4 ? 2 : Math.ceil(Math.sqrt(1.5 * n)), rows = Math.ceil(n / per), out = [];
    for (let i = n, row = rows - 1; i > 0; i -= per, row--) {
      const k = Math.min(per, i), shift = rows > 1 ? (row % 2 === (per - k) % 2 ? -0.25 : 0.25) : 0;      // half a place off the row behind, short rows too
      for (let c = 0; c < k; c++) out.push({ x: (c - (k - 1) / 2 + shift) * GROUP_COL, z: ((rows - 1) / 2 - row) * GROUP_ROW, row });
    }
    const fit = Math.min(1, (FLOOR_RADIUS - 0.8) / Math.max(...out.map(p => Math.hypot(p.x, p.z)), 1e-6)), s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    return out.map(p => ({ row: p.row, at: new THREE.Vector3((p.x * c + p.z * s) * fit, 0, (p.z * c - p.x * s) * fit) }));
  },
  // who stands where: short walks, short dancers in front, and nobody bumping on the way in (or back to the ring). Swaps pairs until none helps.
  formation() {
    const spots = this.spots(), n = dancers.length, tallest = Math.max(...dancers.map(d => d.char.tall), 1e-6);
    const walks = dancers.map(d => spots.map(({ at, row }) => {
      const track = walkTrack(d, d.root.position, d.yaw, at, d.state === 'dance' || d.state === 'scrub');
      return {
        to: at, time: track.length * WALK_TICK, track, back: this.resume ? walkTrack(d, at, this.yaw, d.home, false) : null,
        cost: d.root.position.distanceToSquared(at) + GROUP_TALL * row * (1 - d.char.tall / tallest),
      };
    }));
    const pick = dancers.map((_, i) => i);
    const seen = new Map();         // the same pairs come up again and again
    const bump = (i, j) => {
      if (i > j) [i, j] = [j, i];
      const key = ((i * n + pick[i]) * n + j) * n + pick[j];
      if (!seen.has(key)) { const a = walks[i][pick[i]], b = walks[j][pick[j]]; seen.set(key, tracksBump(a.track, b.track) + (a.back ? tracksBump(a.back, b.back) : 0)); }
      return seen.get(key);
    };
    const twins = (i, j) => dancers[i].char === dancers[j].char && walks[i][pick[i]].to.distanceTo(walks[j][pick[j]].to) < 1.2 * GROUP_COL;
    const clash = (i, j) => GROUP_BUMP * bump(i, j) + (twins(i, j) ? GROUP_TWINS : 0);
    const costOf = (i, j) => {      // everything that depends on where these two stand
      let c = walks[i][pick[i]].cost + walks[j][pick[j]].cost + clash(i, j);
      for (let k = 0; k < n; k++) if (k !== i && k !== j) c += clash(i, k) + clash(j, k);
      return c;
    };
    let best = null, least = Infinity;
    for (let tries = n <= 12 ? 40 : 1; tries > 0; tries--) {      // swapping can get stuck, so start over from a few random line-ups and keep the best
      for (let round = 0, better = true; better && round < 12; round++) {
        better = false;
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
          const was = costOf(i, j);
          [pick[i], pick[j]] = [pick[j], pick[i]];
          if (costOf(i, j) < was - 1e-6) better = true; else [pick[i], pick[j]] = [pick[j], pick[i]];
        }
      }
      let sum = 0;
      for (let i = 0; i < n; i++) { sum += walks[i][pick[i]].cost; for (let j = i + 1; j < n; j++) sum += clash(i, j); }
      if (sum < least) { least = sum; best = pick.slice(); }
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pick[i], pick[j]] = [pick[j], pick[i]]; }
    }
    return dancers.map((_, i) => walks[i][best[i]]);
  },
  moveFor(d) { return this.done.has(d) ? 'clap' : 'groove'; },
  finished(d) { this.done.add(d); d.setState('idle', FADE, RETURN_TIME); },
  replan() {                        // the clock changed (new song, new tempo): everyone gets ready again where they are
    this.done.clear(); this.cheer = 0;
    let walk = 0;
    for (const d of dancers) {
      d.waitUntil = null;
      if (d.state === 'dance') d.setState('idle', FADE, RETURN_TIME);
      if (d.target) walk = Math.max(walk, walkTrack(d, d.root.position, d.yaw, d.target, d.gentle).length * WALK_TICK);
    }
    this.arm(walk);
  },
  tick(dt) {
    if (!this.on) return;
    const now = musicTime();
    for (const d of dancers) {
      if (d.state !== 'idle' || d.target || this.done.has(d)) continue;
      const at = d.curtain(this.start);
      d.danceStart = this.start; d.waitUntil = at - now < BAR ? at : null;            // someone who gets there late joins in, in time with the rest
    }
    if (this.done.size === dancers.length && (this.cheer += dt) > GROUP_CHEER) return this.end();
    const beats = (this.start + leadBeats * BEAT - now) / BEAT;                        // to the "1"
    this.show(beats > 3 ? 'Get ready' : beats > 0 ? String(Math.ceil(beats)) : beats > -2 ? 'Go!' : '');
  },
  show(text) {
    if (text === this.shown) return;
    this.shown = text; countEl.textContent = text; countEl.classList.toggle('big', text !== '' && text !== 'Get ready');
    countEl.classList.remove('pop'); void countEl.offsetWidth; if (text) countEl.classList.add('pop');
  },
  end() {                           // back to the cypher, or to roaming
    this.on = false; this.show('');
    for (const d of dancers) { d.mission = null; d.waitUntil = null; }
    if (this.resume) cypher.start();
    else for (const d of dancers) {
      d.target = null; d.gentle = false;
      if (d.state !== 'idle') d.setState('idle', FADE, d.state === 'dance' ? RETURN_TIME : 0);
    }
    if (!this.resume && wander) for (const d of dancers) if (this.roaming.has(d)) d.wanderOff();
    groupLabel();
  },
};
function groupLabel() { document.getElementById('groupBtn').textContent = group.on ? '★ Stop group dance' : '★ Group dance'; }
let selected = dancers[0];
function selectDancer(d) {          // the Sync tools follow the selected dancer's character
  selected = d;
  if (d.char !== A) { storeTune(A); A = d.char; loadTune(A); useChar(A); refreshLabels(); }
}

// ---------- input ----------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
let markerAge = 0;

let downX = 0, downY = 0;
renderer.domElement.addEventListener('pointerdown', ev => { downX = ev.clientX; downY = ev.clientY; });
renderer.domElement.addEventListener('pointerup', ev => {
  if (ev.button !== 0 || Math.hypot(ev.clientX - downX, ev.clientY - downY) > 5) return;   // a drag orbits the camera
  ndc.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(dancers.map(d => d.hit), false);
  if (hits.length) { selectDancer(hits[0].object.userData.dancer); return; }
  if (group.on) return;                                     // nobody leaves the formation
  const p = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(groundPlane, p)) return;
  const r = Math.hypot(p.x, p.z);
  if (r > FLOOR_RADIUS - 0.4) p.multiplyScalar((FLOOR_RADIUS - 0.4) / r);
  if (cypher.on) { selected.mission = null; selected.walkTo(p); }
  else { selected.sendTo(p); p.copy(selected.route[selected.route.length - 1] ?? selected.target ?? p); }   // the marker shows where they'll really end up
  marker.position.set(p.x, 0.01, p.z); marker.visible = true; markerAge = 0;
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- loop ----------
const _tp = new THREE.Vector3(), TAG_H = 1.85;   // a Mii is ~0.95 m tall; tags float far above it
const clock = new THREE.Clock();
let fpsAcc = 0, fpsN = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (audio.paused) virtualT += dt; else virtualT = musicTime();      // kept up to date, so the clock never jumps when the audio stops at the end of the song
  controls.update();
  syncUI.tick();
  cypher.tick();
  group.tick(dt);
  for (const d of dancers) d.update(dt);
  for (const d of dancers) {          // name tags, well above the heads so they never cover the motion
    _tp.set(d.root.position.x, TAG_H + d.char.tall, d.root.position.z).project(camera);
    const vis = _tp.z < 1 && Math.abs(_tp.x) < 1.2;
    d.tag.style.display = vis ? 'block' : 'none';
    if (vis) d.tag.style.transform = `translate(-50%, -100%) translate(${(_tp.x * 0.5 + 0.5) * innerWidth}px, ${Math.max(70, (-_tp.y * 0.5 + 0.5) * innerHeight)}px)`;
    d.tag.classList.toggle('on', group.on ? d.state === 'dance' : cypher.current === d);
  }
  selectRing.position.x = selected.root.position.x;
  selectRing.position.z = selected.root.position.z;
  markerAge += dt;
  if (marker.visible) {
    const s = 1 + 0.15 * Math.sin(markerAge * 8);
    marker.scale.set(s, s, s);
    if (selected.state !== 'walk' && !selected.wish) marker.visible = false;
  }
  renderer.render(scene, camera);
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 0.5) { statusEl.textContent = `${backend} · ${DANCER_COUNT} dancer${DANCER_COUNT > 1 ? 's' : ''} · ${Math.round(fpsN / fpsAcc)} fps · ${selected.char.label}: ${selected.state}${cypher.on && cypher.current ? ` · cypher: ${cypher.current.char.label} in the middle` : ''}${group.on ? ' · group dance' : ''}`; fpsAcc = fpsN = 0; }
});

// ---------- music button ----------
const musicBtn = document.getElementById('music');
musicBtn.addEventListener('click', async () => {
  if (audio.paused) {
    loopBase = Math.floor(virtualT / songLength()) * songLength();
    audio.currentTime = virtualT - loopBase;                  // continue from the current beat position
    try { await audio.play(); musicBtn.textContent = '♪ Pause music'; } catch (e) { console.warn(e); }
  } else {
    virtualT = musicTime(); audio.pause(); musicBtn.textContent = '♪ Play music';
  }
});
audio.addEventListener('ended', () => {                       // loop the song
  virtualT = loopBase += songLength(); audio.currentTime = 0;
  audio.play().catch(e => { console.warn(e); musicBtn.textContent = '♪ Play music'; });
});
addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); musicBtn.click(); } });
// pause the music when the tab/pane is hidden or closed
const pauseMusic = () => { if (!audio.paused) musicBtn.click(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseMusic(); });
addEventListener('pagehide', pauseMusic);

// ---------- now playing, tempo ----------
const nowEl = document.getElementById('nowPlaying');
const showSong = () => { nowEl.textContent = `♪ ${SONG.title} · ${+BPM.toFixed(1)} BPM · dance at ${(speed * 100).toFixed(0)}% speed`; };
// dancers re-plan on a changed clock: anyone mid-dance walks off (or settles) and re-syncs; anyone waiting gets a fresh start
function replanDancers() {
  if (group.on) { group.replan(); return; }
  for (const d of dancers) {
    if (d.state === 'dance' && cypher.on) cypher.finished(d);      // the cypher sends the next dancer in on the new clock
    else if (d.state === 'dance') { if (wander) d.wanderOff(); else d.rearm(); }
    else if (d.waitUntil !== null) d.rearm();
  }
}
// change this song's tempo (and optionally where the beats fall); the dance speed follows
function setTempo(bpm, offset) {
  virtualT = musicTime() - loopBase; loopBase = 0;        // the beat grid is measured from the start of the song
  BPM = Math.min(Math.max(bpm, 40), 240); BEAT = 60 / BPM; BAR = BEAT * 4; EIGHT = BEAT * 8;
  if (offset !== undefined) DETECTED_OFFSET = offset;
  speed = autoSpeed(); lastBeat = null;
  replanDancers(); refreshLabels(); showSong();
}

// ---------- sync tools panel ----------
const $ = id => document.getElementById(id);
const rawLast = () => Math.round(A.clipsByName[A.danceNames[0]].duration * 30) + 1;
const tuneNow = () => ({ bpm: +BPM.toFixed(3), offset: +DETECTED_OFFSET.toFixed(4), beatShift, phrase, nudgeMs, lead: leadBeats, speed: +speed.toFixed(5) });
const songsObj = () => ({ [SONG.id]: tuneNow() });
const charsObj = () => { storeTune(A); return Object.fromEntries(CHARS.map(c => [c.id, { ...c.tune }])); };
const common = () => { const e = charsObj().ellen ?? Object.values(charsObj())[0]; return { startFrame: e.startFrame, endFrame: e.endFrame, syncEnd: e.syncEnd, introFrom: e.introFrom, chars: charsObj() }; };   // top-level frames stay Ellen's, for older readers
const save = () => localStorage.setItem('miiSync2', JSON.stringify({ ...common(), loop: loopDance, intro, wander, song: SONG.id, songs: songsObj(), footFix, leanFix, travel }));
function rebuildDances(all = false) {    // all: a setting every character shares changed (posture, travel...)
  const targets = all ? CHARS : [A];
  for (const ch of targets) withChar(ch, () => { for (const n of ch.danceNames) ch.clips[n] = buildDance(n); });
  for (const d of dancers) if (targets.includes(d.char)) d.setDance(d.char.clips[d.danceName]);
}
function refreshLabels() {
  $('eSlider').value = endFrameSel; $('eVal').textContent = endFrameSel; $('loopOn').checked = loopDance; $('introOn').checked = intro; $('iSlider').value = Math.min(introFrom, startFrame); $('iVal').textContent = Math.min(introFrom, startFrame); $('iSlider').disabled = !intro; $('wanderOn').checked = wander;
  $('fSlider').value = startFrame; $('fVal').textContent = startFrame; $('phVal').textContent = phrase ? 'eight starts on bar 2 of the pair' : 'eight starts on bar 1 of the pair';
  $('bVal').textContent = `downbeat = grid beat ${beatShift + 1}`;
  $('nudge').value = nudgeMs; $('nVal').textContent = `${nudgeMs > 0 ? '+' : ''}${nudgeMs} ms`;
  $('footSl').value = footFix * 100; $('footVal').textContent = `${Math.round(footFix * 100)}%`;
  $('travelSl').value = travel * 100; $('travelVal').textContent = `${Math.round(travel * 100)}%`;
  $('leanSl').value = leanFix * 100; $('leanVal').textContent = `${Math.round(leanFix * 100)}%`;
  $('speed').value = speed * 100; $('sVal').textContent = `${(speed * 100).toFixed(1)}%`;
  $('lead').value = leadBeats; $('lVal').textContent = leadBeats === 0 ? 'on the 1' : `${leadBeats} beat${leadBeats === 1 ? '' : 's'} early`;
  const effSpeed = speed * A.tune.beatFrames / MOCAP_BEAT_FRAMES;
  const beats = (syncEnd - startFrame) / (30 * BEAT * effSpeed);
  $('sSlider').value = syncEnd; $('syncVal').textContent = syncEnd;
  $('lenVal').textContent = `${beats.toFixed(1)} beats = ${(beats / 8).toFixed(2)} eight-counts (target 2.00)`;
  showSong(); $('bpmIn').value = +BPM.toFixed(2);
  $('beatVal').textContent = `1 beat = ${(30 * BEAT * effSpeed).toFixed(2)} mocap frames`;
  $('charBeat').value = A.tune.beatFrames; $('charName').textContent = A.label;
  save();
}
function setStart(f) {
  startFrame = Math.min(Math.max(Math.round(f), 1), endFrameSel - 30);
  scrub.frame = startFrame; refreshLabels(); rebuildDances();
}
function setIntroFrom(f) {
  introFrom = Math.min(Math.max(Math.round(f), 1), startFrame);
  scrub.frame = introFrom; refreshLabels(); rebuildDances();
}
function setEnd(f) {
  endFrameSel = Math.min(Math.max(Math.round(f), startFrame + 30), rawLast());
  scrub.frame = endFrameSel; refreshLabels(); rebuildDances();
}
function shiftGrid(fn) {            // keep already-dancing dancers in step with the moved grid
  const before = gridOffset(); fn(); const delta = gridOffset() - before;
  group.start += delta;
  for (const d of dancers) { d.danceStart += delta; if (d.slot !== null) d.slot += delta; }
  refreshLabels();
}
$('fSlider').addEventListener('input', e => setStart(+e.target.value));
document.querySelectorAll('#tools button[data-f]').forEach(b => b.addEventListener('click', () => setStart(startFrame + +b.dataset.f)));
$('scrubOn').addEventListener('change', e => {
  scrub.frame = startFrame;
  if (e.target.checked) selected.setState('scrub'); else selected.setState('idle');
});
$('useCur').addEventListener('click', () => {
  if (selected.state !== 'dance') return;
  setStart(clipStartFrame() + selected.actions.dance.time * 30);
});
$('eSlider').addEventListener('input', e => setEnd(+e.target.value));
document.querySelectorAll('#tools button[data-e]').forEach(b => b.addEventListener('click', () => setEnd(endFrameSel + +b.dataset.e)));
$('useCurEnd').addEventListener('click', () => { if (selected.state === 'dance') setEnd(clipStartFrame() + selected.actions.dance.time * 30); });
$('iSlider').addEventListener('input', e => setIntroFrom(+e.target.value));
document.querySelectorAll('#tools button[data-i]').forEach(b => b.addEventListener('click', () => setIntroFrom(introFrom + +b.dataset.i)));
$('useCurIntro').addEventListener('click', () => { if (selected.state === 'dance') setIntroFrom(clipStartFrame() + selected.actions.dance.time * 30); });
$('introOn').addEventListener('change', e => { intro = e.target.checked; save(); rebuildDances(true); });
$('wanderOn').addEventListener('change', e => { wander = e.target.checked; refreshLabels(); });
$('loopOn').addEventListener('change', e => { loopDance = e.target.checked; refreshLabels(); rebuildDances(true); });
$('phraseFlip').addEventListener('click', () => { phrase = 1 - phrase; lastBeat = null; refreshLabels(); });
$('bPrev').addEventListener('click', () => shiftGrid(() => { beatShift = (beatShift + 3) % 4; }));
$('bNext').addEventListener('click', () => shiftGrid(() => { beatShift = (beatShift + 1) % 4; }));
$('nudge').addEventListener('input', e => shiftGrid(() => { nudgeMs = +e.target.value; }));
$('speed').addEventListener('input', e => { speed = +e.target.value / 100; refreshLabels(); });
$('footSl').addEventListener('input', e => { footFix = +e.target.value / 100; refreshLabels(); });
$('footSl').addEventListener('change', () => rebuildDances(true));
$('leanSl').addEventListener('input', e => { leanFix = +e.target.value / 100; refreshLabels(); });
$('leanSl').addEventListener('change', () => rebuildDances(true));
$('travelSl').addEventListener('input', e => { travel = +e.target.value / 100; refreshLabels(); });
$('travelSl').addEventListener('change', () => rebuildDances(true));
$('speedAuto').addEventListener('click', () => { speed = MOCAP_BEAT_FRAMES / (30 * BEAT); refreshLabels(); });
$('charBeat').addEventListener('change', e => { const v = parseFloat(e.target.value); if (v > 4 && v < 80) { A.tune.beatFrames = v; } refreshLabels(); });
$('lead').addEventListener('input', e => { leadBeats = +e.target.value; refreshLabels(); });
$('fit16').addEventListener('click', () => { syncEnd = Math.round(startFrame + 16 * 30 * BEAT * speed * A.tune.beatFrames / MOCAP_BEAT_FRAMES); if (endFrameSel < syncEnd) setEnd(syncEnd); else refreshLabels(); });
$('sSlider').addEventListener('input', e => { syncEnd = +e.target.value; refreshLabels(); });
const cypherWanted = () => (group.on ? group.resume : cypher.on);
const setCypher = on => {
  if (group.on) group.resume = on;                                         // takes effect when the group dance is over
  else if (on) { for (const d of dancers) d.wish = null; cypher.start(); }
  else {
    const going = dancers.filter(d => d.state === 'walk' && d.target).map(d => [d, d.target]);
    cypher.stop();
    for (const [d] of going) d.target = null;                              // whoever was crossing the floor finishes the walk, now around the others
    for (const [d, to] of going) d.sendTo(to);
  }
  $('cypherBtn').textContent = on ? '◎ Cypher: on' : '◎ Cypher: off';
};
$('cypherBtn').addEventListener('click', () => setCypher(!cypherWanted()));
addEventListener('keydown', e => { if (e.code === 'KeyC' && !e.metaKey && !e.ctrlKey) setCypher(!cypherWanted()); });
const toggleGroup = () => { if (group.on) group.end(); else group.begin(); };
$('groupBtn').addEventListener('click', toggleGroup);
addEventListener('keydown', e => { if (e.code === 'KeyG' && !e.metaKey && !e.ctrlKey && !e.repeat) toggleGroup(); });
$('cypherBtn').textContent = cypher.on ? '◎ Cypher: on' : '◎ Cypher: off';
if (cypher.on) cypher.start();
const toggleTools = () => { const t = $('tools'); t.style.display = t.style.display === 'block' ? 'none' : 'block'; };
$('toolsBtn').addEventListener('click', toggleTools);
addEventListener('keydown', e => { if (e.code === 'KeyD' && !e.metaKey && !e.ctrlKey) toggleTools(); });

let actx = null, lastBeat = null, readoutT = 0;
function click(freq) {
  actx ??= new AudioContext();
  const o = actx.createOscillator(), g = actx.createGain();
  o.frequency.value = freq; o.connect(g); g.connect(actx.destination);
  g.gain.setValueAtTime(0.25, actx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.06);
  o.start(); o.stop(actx.currentTime + 0.07);
}
const syncUI = {
  tick() {
    if ($('tools').style.display !== 'block') return;
    const t = musicTime(), bi = Math.floor((t - gridOffset()) / BEAT);
    if (bi !== lastBeat) {
      lastBeat = bi; const n = (((bi - phrase * 4) % 8) + 8) % 8;     // count 0..7 within the eight
      [...$('beats').children].forEach((el, k) => { el.className = k === n ? (n === 0 ? 'on down' : n === 4 ? 'on mid' : 'on') : ''; });
      if ($('metro').checked) click(n === 0 ? 1800 : n === 4 ? 1350 : 1000);
    }
    if (performance.now() - readoutT > 100) {
      readoutT = performance.now();
      const d = selected;
      $('readout').textContent = d.state === 'dance'
        ? `mocap frame ${Math.round(clipStartFrame() + d.actions.dance.time * 30)} · ${musicTime() < d.danceStart ? 'run-up (not synced)' : `synced from frame ${startFrame}`}`
        : d.state === 'scrub' ? `frozen on mocap frame ${scrub.frame}` : `state: ${d.state}`;
    }
  },
};
refreshLabels();
window.dancers = dancers; window.THREE_ = THREE; window.cypher = cypher; // debug handles

// ---------- tap tempo: tap along with the music to set this song's BPM and where the beats fall ----------
let taps = [], tapResult = null;
function tapBeat() {
  const t = musicTime() - loopBase, last = taps[taps.length - 1];
  if (last !== undefined && (t - last > 2.0 || t < last)) taps = [];
  taps.push(t); tapResult = null;
  if (taps.length >= 4) {
    const iv = taps.slice(1).map((x, k) => x - taps[k]).sort((a, b) => a - b), T0 = iv[iv.length >> 1];
    const ks = taps.map(x => Math.round((x - taps[0]) / T0)), n = taps.length;
    const mk = ks.reduce((a, b) => a + b, 0) / n, mt = taps.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0; for (let i = 0; i < n; i++) { num += (ks[i] - mk) * (taps[i] - mt); den += (ks[i] - mk) ** 2; }
    if (den > 0) {
      const T = num / den, a = mt - T * mk;
      tapResult = { bpm: 60 / T, offset: ((a % T) + T) % T };
    }
  }
  $('tapOut').textContent = tapResult ? `${taps.length} taps → ${tapResult.bpm.toFixed(1)} BPM` : `${taps.length} tap${taps.length === 1 ? '' : 's'} (keep tapping on the beat)`;
  $('tapApply').disabled = !tapResult;
}
$('tapBtn').addEventListener('click', tapBeat);
addEventListener('keydown', e => { if (e.code === 'KeyT' && !e.metaKey && !e.ctrlKey && !e.repeat) tapBeat(); });
$('tapApply').addEventListener('click', () => {
  if (!tapResult) return;
  setTempo(tapResult.bpm, tapResult.offset);
  $('tapOut').textContent = `applied: ${BPM.toFixed(1)} BPM`; taps = []; tapResult = null; $('tapApply').disabled = true;
});
$('bpmIn').addEventListener('change', e => { const v = parseFloat(e.target.value); if (v > 0) setTempo(v); });

// ---------- copy settings (to paste into settings.json) ----------
const settingsObj = () => ({ ...common(), loop: loopDance, intro, wander, song: SONG.id, songs: songsObj(), footFix, leanFix, travel, cam: camState() });
$('copySettings').addEventListener('click', async () => {
  const out = JSON.stringify(settingsObj(), null, 2);
  $('settingsOut').value = out; $('settingsOut').style.display = 'block';
  try { await navigator.clipboard.writeText(out); $('copySettings').textContent = 'Copied ✓'; } catch { $('settingsOut').select(); }
  setTimeout(() => { $('copySettings').textContent = 'Copy settings'; }, 2000);
});
// write straight into settings.json (needs `python3 serve.py`, which has the save endpoint)
$('saveSettings').addEventListener('click', async () => {
  const btn = $('saveSettings'), note = $('saveNote');
  try {
    const r = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settingsObj()) });
    const j = await r.json();
    if (!r.ok || !j.ok) throw new Error(j.error || r.status);
    btn.textContent = 'Saved ✓'; note.textContent = 'written to settings.json';
  } catch (e) {
    btn.textContent = 'Not saved'; note.textContent = 'start the site with: python3 serve.py  (or use Copy settings)';
  }
  setTimeout(() => { btn.textContent = 'Save to settings.json'; }, 2500);
});


