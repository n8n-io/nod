// The paper renderer. Every character is a small model folded from card: flat
// triangles, each lit on its own, with the grain of the sheet in it, a pale
// line where it was scored and folded and a dark one where two edges were
// glued. The eyes are cut from another sheet and stuck on.
//
// All avatars share one WebGL context. A frame is drawn there and copied to
// the avatar's own canvas, so any number of them can be on a page.
//
// There is a second finish, flat: the same models with the lamp, the folds
// and the grain all taken away, one flat colour to a piece. Nothing in it says
// depth except how the outline and the features move as the character turns.

import { restPose } from './rig.js';
import { roles, rgb, PAPER, ORANGE } from './palette.js';
import { build, seeded } from './mesh.js';
import { MODELS, FLOOR } from './models.js';

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aCentre;
layout(location=3) in vec3 aEdge;
layout(location=4) in vec3 aHeight;
layout(location=5) in vec4 aSway;      // pivot, amount
layout(location=6) in vec4 aFace;      // tone, spin, eyes here, light
layout(location=7) in vec3 aSheet;     // grain u, grain v, the part's own tone

uniform mat3 uRot, uCam;
uniform vec2 uOffset, uScale, uSway;
uniform vec3 uView;
uniform float uGrow, uFloor, uPivot;
uniform int uPass;          // 1 while the lamp's view is drawn, to find what is in shadow
uniform vec3 uLamp;         // the way to the lamp
uniform vec4 uLight;        // how strong the lamp is, the room, the sky above and the fill from the right
uniform float uNear;        // how much what is nearer looms larger

out vec3 vObj, vBary, vEdge, vHeight, vShade;
out vec4 vFace;
out vec3 vSheet;
out vec2 vLight;            // from the lamp, from everywhere else
out vec3 vPos, vNorm;       // where this is and which way it faces, as the camera sees it

// The lamp is up and to the left, a little in front, unless the style moves
// it. What it sees is drawn first, from its own side, so the model can throw
// shadows on itself.
const vec3 FILL = normalize(vec3(0.62, 0.10, 0.60));
vec3 lamp(vec3 p){
  vec3 lx = normalize(cross(vec3(0.0, 1.0, 0.0), uLamp));
  vec3 ly = cross(uLamp, lx);
  return vec3(dot(p, lx) / 0.98, dot(p, ly) / 0.98, -dot(p, uLamp) / 1.6);
}

void main(){
  // Coming together and coming apart: each face is a scrap that turns and
  // shrinks about its own centre, a little way off the model, its turn in the queue set by chance.
  float g = clamp(uGrow * 1.7 - aFace.y * 0.7, 0.0, 1.0);
  g = g * g * (3.0 - 2.0 * g);
  vec3 local = aPos - aCentre;
  float spin = (1.0 - g) * (aFace.x - 0.5) * 4.0;
  vec3 turned = (local * cos(spin) + cross(aNormal, local) * sin(spin)) * g;
  // Worked out as a move away from the corner itself, not rebuilt from the
  // face's centre: rebuilt, the faces sharing a corner each round it a hair
  // differently, and hairline cracks open along the seams. Whole, the move is
  // exactly nothing and every corner meets its neighbours'.
  vec3 p = aPos + (turned - local) + aNormal * (1.0 - g) * 0.26;
  vec3 n = aNormal;

  // Loose parts trail behind the body: they lean about where they are joined on.
  if(aSway.w > 0.0){
    float a = uSway.x * aSway.w;
    float c = cos(a), s = sin(a);
    vec3 q = p - aSway.xyz;
    q.xy = mat2(c, s, -s, c) * q.xy;
    q.y *= 1.0 + uSway.y * aSway.w;
    p = q + aSway.xyz;
    n.xy = mat2(c, s, -s, c) * n.xy;
  }

  // Squash and breath work from the ground up, so the feet stay put.
  p.y = uFloor + (p.y - uFloor) * uScale.y;
  p.xz *= uScale.x;

  vec3 pivot = vec3(0.0, uPivot, 0.0);
  p = uRot * (p - pivot) + pivot;
  p.xy += uOffset;
  p = uCam * p;
  n = normalize(uCam * (uRot * n));

  if(uPass == 1){
    gl_Position = vec4(lamp(p), 1.0);
    return;
  }
  // Looked up a hair off the face, so no face shades itself.
  vShade = lamp(p + n * 0.016) * 0.5 + 0.5;

  vPos = p;
  vNorm = n;
  float key = max(dot(n, uLamp), 0.0);
  float sky = 0.5 + 0.5 * n.y;
  float fill = max(dot(n, FILL), 0.0);
  vLight = vec2(uLight.x * key, uLight.y + uLight.z * sky + uLight.w * fill);

  vObj = aPos;
  int corner = gl_VertexID % 3;
  vBary = vec3(corner == 0, corner == 1, corner == 2);
  vEdge = aEdge;
  vHeight = aHeight;
  vFace = vec4(aFace.xy, aFace.z * step(0.02, aNormal.z), aFace.w);
  vSheet = aSheet;

  float w = 1.0 - p.z * uNear;
  gl_Position = vec4((p.xy - uView.xy) / uView.z, -p.z * 0.5 * w, w);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vObj, vBary, vEdge, vHeight, vShade;
in vec4 vFace;
in vec3 vSheet;
in vec2 vLight;
in vec3 vPos, vNorm;

uniform sampler2D uGrain;
uniform sampler2D uLie;     // which way the card slopes, up close: see wrinkles()
uniform vec3 uLamp;
uniform vec4 uLight;
uniform highp sampler2DShadow uShade;
uniform vec3 uRamp[4];
uniform vec3 uPale[4];      // white card, for the few pieces cut from it whatever the colour
uniform vec3 uCard[4];      // the card the eyes are cut from, for what is folded from it
uniform vec3 uOrange[4];    // orange card, for a beak, whatever the colour
uniform vec3 uInk;
uniform vec4 uEye;          // look.xy, open left, open right
uniform vec2 uReach;        // how far the eyes travel at the edge of a look, across and up
uniform vec4 uEyeAt;        // x, y, size, how tall
uniform vec2 uMood;          // each eye: 1 a smiling arc, -1 closed (left, right)
uniform vec2 uScrunch;       // each eye: 1 screwed up into a chevron that points at the nose
uniform float uEyeScale, uSeen;
uniform float uFlat;        // 1 for the flat finish
uniform float uFade;        // how much of it is still there, as it goes
uniform float uSticker;     // 1 while the eyes are drawn as dots of card stuck on over their whites
uniform float uPrint;       // 1 if the eyes are printed on the faces marked for them
// The style: see STYLE below for what each of these is.
uniform vec4 uTone;         // thrown shadows, creases, contrast, saturation
uniform vec4 uPaper;        // variation from face to face, drift across one, grain, grain size
uniform vec4 uFolds;        // fold lines, seams, valleys, edge lift
uniform vec2 uDrawn;        // line width, the shadow under a stuck-on eye
uniform vec4 uWrinkle;      // wrinkle size, then how strong: wrinkles, crumple, crimping at the folds
uniform float uCrimp;       // how far from a fold the crimping reaches
out vec4 outColor;

const vec3 FILL = normalize(vec3(0.62, 0.10, 0.60));

// Deep in a crease, turned away, facing the room, catching the lamp.
vec3 ramp(vec3 r[4], float t){
  vec3 c = mix(r[0], r[1], clamp(t / 0.33, 0.0, 1.0));
  c = mix(c, r[2], clamp((t - 0.33) / 0.31, 0.0, 1.0));
  return mix(c, r[3], clamp((t - 0.64) / 0.36, 0.0, 1.0));
}

// How much of a pixel a line of half-width w covers, d away from its middle.
float line(float d, float w, float f){
  return clamp((d + w) / f + 0.5, 0.0, 1.0) - clamp((d - w) / f + 0.5, 0.0, 1.0);
}

// One eye, as a distance: a dot that flattens as it closes, an arc when it
// smiles and the same arc turned over when it sleeps, or a chevron when it is
// screwed up tight, its point towards the nose. Each eye has its own. The
// left eye is worked out as the right one seen in a mirror.
float oneEye(vec2 q, bool left){
  float side = left ? -1.0 : 1.0;
  vec2 e = vec2(q.x * side, q.y) - uEyeAt.xy;
  e -= vec2(uEye.x * uReach.x * side, uEye.y * uReach.y);
  float R = uEyeAt.z * uEyeScale;
  float mood = left ? uMood.x : uMood.y;
  float sc = left ? uScrunch.x : uScrunch.y;
  float am = abs(mood);
  float shut = max(am, sc);
  float open = left ? uEye.z : uEye.w;
  float tall = uEyeAt.w * max(open * (1.0 - shut), 0.08);
  float ball = (length(e / vec2(1.0, tall)) - R) * min(tall, 1.0);
  // Squinting, it is not a squashed oval but a bar as wide and as tall as that
  // oval would be, each end rounded right off into a semicircle.
  float squint = smoothstep(0.95, 0.75, open * (1.0 - shut));
  if(squint > 0.0){
    vec2 half_ = vec2(R, R * tall);
    float round_ = min(half_.x, half_.y);
    vec2 d = abs(e) - half_ + round_;
    float bar = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - round_;
    ball = mix(ball, bar, squint);
  }
  if(shut <= 0.35) return ball;
  float line;
  if(sc > am){
    // Two strokes from a point on the side nearest the nose, out and up, out and
    // down, each cut off square at its far end as the arcs are.
    vec2 c = vec2(e.x, abs(e.y));
    vec2 a = vec2(-0.62 * R, 0.0), b = vec2(0.66 * R, 0.7 * R);
    vec2 pa = c - a, ba = b - a;
    float along = dot(pa, ba) / length(ba);
    line = length(pa - ba * clamp(along / length(ba), 0.0, 1.0)) - R * 0.3 * smoothstep(0.35, 1.0, sc);
    line = max(line, along - length(ba));
  } else {
    vec2 t = vec2(e.x, e.y * sign(mood) + R * 0.45);
    line = abs(length(t) - R * 1.05) - R * 0.36 * smoothstep(0.35, 1.0, am);
    line = max(line, -t.y + R * 0.3);
  }
  return shut > 0.7 ? line : min(ball, line);
}

// Both eyes: the nearer of the two, everywhere. Splitting the face down the
// middle instead, each half measuring only to its own eye, makes the distance
// jump there when the eyes look aside, and the softened edge of that jump is
// drawn as a faint dark line down the face.
float eye(vec2 q){
  return min(oneEye(q, true), oneEye(q, false));
}

void main(){
  bool plain = uFlat > 0.5;
  bool orange = vSheet.z > 14.0;
  bool card = !orange && vSheet.z > 10.5;
  bool ink = !orange && !card && vSheet.z > 7.0;
  bool pale = !orange && !card && !ink && vSheet.z > 3.0;
  float own = ink ? 0.0 : orange ? vSheet.z - 16.0 : card ? vSheet.z - 12.0 : pale ? vSheet.z - 5.0 : vSheet.z;

  // The flat finish stops here: the sheet's own colour, and a piece cut from
  // a lighter or darker run of it keeps that difference and nothing else.
  float t = 0.64 + own, light = 0.4545, tooth = 0.0;

  if(!plain){
    vec2 at = vSheet.xy / uPaper.w;
    vec3 g1 = texture(uGrain, at).rgb;
    vec3 g2 = texture(uGrain, at * 2.63 + 0.37).rgb;
    tooth = (g1.r - 0.5) * 0.6 + (g2.r - 0.5) * 0.4;
    float mottle = g1.b - 0.5;

    // How much of the lamp reaches here: sixteen looks around the spot, for a soft edge.
    float lit = 0.0;
    for(int i = 0; i < 4; i++) for(int j = 0; j < 4; j++)
      lit += texture(uShade, vec3(vShade.xy + (vec2(float(i), float(j)) - 1.5) * (1.7 / 512.0), vShade.z - 0.004));

    // Seen large, the card is not quite flat. It bows a little, it keeps the
    // soft creases of having been handled, and beside each fold it is pinched
    // into small pleats that run out from the fold. None of that is modelled:
    // the sheet's slope at this spot leans the face a little to or from the
    // lamp, and the line of the fold beside it wavers.
    vec2 from = vLight;
    float waver = 0.0;
    if(uWrinkle.y + uWrinkle.z + uWrinkle.w > 0.0){
      vec2 on = vSheet.xy / uWrinkle.x;
      vec4 broad = texture(uLie, on) * 2.0 - 1.0;
      vec4 fine = texture(uLie, on * 2.3 + 0.31) * 2.0 - 1.0;
      // How the sheet and the face lie on the screen, which turns a slope
      // across the sheet into a lean of the face as the camera sees it.
      vec3 n = normalize(vNorm);
      vec3 px = dFdx(vPos), py = dFdy(vPos);
      vec3 r1 = cross(py, n), r2 = cross(n, px);
      float det = dot(px, r1);
      vec2 sx = dFdx(vSheet.xy), sy = dFdy(vSheet.xy);
      float span = sx.x * sy.y - sx.y * sy.x;
      float per = abs(span) > 1e-12 ? 1.0 / span : 0.0;
      // The pleats: for each fold this face ends at, which way along the
      // sheet runs beside it, and an uneven rise and fall that way, dying
      // out with distance from the fold.
      vec3 above = vBary * vHeight;
      vec3 ax = dFdx(above), ay = dFdy(above);
      vec2 pleats = vec2(0.0);
      for(int i = 0; i < 3; i++){
        vec2 beside = vec2(ay[i] * sx.x - ax[i] * sy.x, ay[i] * sx.y - ax[i] * sy.y) * per;
        float along = dot(on, beside);
        float pinch = step(0.5, vEdge[i]) * exp(-above[i] / uCrimp);
        float rise = texture(uLie, vec2(along * 1.4 + float(i) * 0.37, above[i] * 1.2 + 0.11)).b * 2.0 - 1.0;
        pleats += beside * rise * pinch;
        waver += rise * pinch * uWrinkle.w;
      }
      vec2 slope = broad.rg * uWrinkle.y + fine.ba * uWrinkle.z + pleats * uWrinkle.w;
      if(abs(det) > 0.0){
        n = normalize(abs(det) * n - sign(det) * (slope.x * (sx.x * r1 + sy.x * r2) + slope.y * (sx.y * r1 + sy.y * r2)));
        from = vec2(uLight.x * max(dot(n, uLamp), 0.0), uLight.y + uLight.z * (0.5 + 0.5 * n.y) + uLight.w * max(dot(n, FILL), 0.0));
      }
    }
    light = from.x * mix(1.0 - uTone.x, 1.0, lit / 16.0) + from.y;

    // No two faces are quite alike: each sits a touch lighter or darker than
    // its angle says, and light drifts a little across it.
    t = light + (vFace.x - 0.5) * uPaper.x + own;
    float turn = vFace.y * 6.2832;
    t += dot(vObj, vec3(cos(turn), sin(turn), cos(turn * 1.7))) * uPaper.y;
    t += vObj.y * 0.05;
    t *= mix(1.0 - uTone.y, 1.0, vFace.w);

    vec3 d = vBary * vHeight + waver * 0.006;
    vec3 f = max(fwidth(d), vec3(1e-5));
    float seam = 0.0, fold = 0.0, valley = 0.0, lip = 0.0;
    for(int i = 0; i < 3; i++){
      float kind = vEdge[i];
      if(kind > 2.5){
        valley = max(valley, 1.0 - smoothstep(0.0, 0.07, d[i]));
        seam = max(seam, line(d[i], 0.0030 * uDrawn.x, f[i]));
      } else if(kind > 1.5){
        // A cut edge is never quite straight, and the card beside it lifts a little.
        float w = 0.0034 * uDrawn.x * (0.55 + 0.9 * g1.b);
        seam = max(seam, line(d[i], w, f[i]));
        lip = max(lip, line(d[i] - 0.012, 0.006, f[i] * 1.5));
      } else if(kind > 0.5){
        fold = max(fold, line(d[i], 0.0032 * uDrawn.x, f[i]));
      }
    }
    t -= valley * uFolds.z;
    t += lip * uFolds.w;
    t += fold * uFolds.x;
    t -= seam * uFolds.y;

    // Grain shows most where the light rakes across the sheet.
    t += (tooth * mix(0.15, 0.085, clamp(light, 0.0, 1.0)) + mottle * 0.055 + (g2.g - 0.5) * 0.05) * uPaper.z;
    if(!gl_FrontFacing) t *= 0.72;
    // More contrast pushes every tone further from the sheet's own colour.
    t = 0.64 + (t - 0.64) * uTone.z;
  }

  // Noses and beaks are cut from the same sheet as the eyes.
  vec3 col = ink ? uInk * (plain ? 1.0 : 0.62 + 0.62 * t) : orange ? ramp(uOrange, t) : card ? ramp(uCard, t) : pale ? ramp(uPale, t) : ramp(uRamp, t);
  col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, uTone.w);

  // An eye on white card is its own dot of black card, stuck on over the white:
  // only the dot is drawn, and its thin shadow, so where it runs past the
  // edge of the white it overhangs instead of being cut off.
  if(uSticker > 0.5){
    float de = eye(vObj.xy);
    float aa = max(fwidth(de), 1e-5);
    float a = (1.0 - smoothstep(-aa, aa, de)) * uSeen;
    float under = eye(vObj.xy + vec2(-0.007, 0.010));
    float sh = uDrawn.y * (1.0 - smoothstep(-aa, aa * 1.5 + 0.006, under)) * uSeen * (1.0 - uFlat);
    float alpha = a + (1.0 - a) * sh;
    if(alpha < 0.002) discard;
    vec3 dot_ = (pale ? vec3(0.106) : uInk) * (0.90 + 0.22 * light) + tooth * 0.05;
    outColor = vec4(dot_ * a, alpha) * uFade;
    return;
  }

  if(vFace.z > 0.5 && uPrint > 0.5){
    float de = eye(vObj.xy);
    float aa = max(fwidth(de), 1e-5);
    // The stuck-on dot stands a hair proud and throws a thin shadow down and to the right.
    float under = eye(vObj.xy + vec2(-0.007, 0.010));
    col *= 1.0 - uDrawn.y * (1.0 - smoothstep(-aa, aa * 1.5 + 0.006, under)) * uSeen * (1.0 - uFlat);
    // On a face cut from the same card as the eyes, reverse their contrast.
    vec3 eyeInk = pale ? vec3(0.106) : uInk;
    if(card) eyeInk = uCard[2].r < 0.5 ? uPale[3] : vec3(0.106);
    vec3 dot_ = eyeInk * (0.90 + 0.22 * light) + tooth * 0.05;
    col = mix(col, dot_, (1.0 - smoothstep(-aa, aa, de)) * uSeen);
  }
  outColor = vec4(col * uFade, uFade);
}`;

// The soft shadow a model throws on the ground it stands on.
const SHADOW_VERT = `#version 300 es
void main(){
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;
const SHADOW_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec3 uView;
uniform vec4 uShadow;     // centre x, floor y, half width, strength
uniform float uSpill;     // how far it spills to the side away from the lamp
out vec4 outColor;
void main(){
  vec2 at = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  vec2 p = at * uView.z + uView.xy;
  vec2 d = p - uShadow.xy;
  // A dark core right under the model and a wider, fainter spill away from the lamp.
  vec2 a = d / vec2(uShadow.z * 0.92, uShadow.z * 0.16);
  vec2 b = (d - vec2(uShadow.z * uSpill, -0.012)) / vec2(uShadow.z * 1.25, uShadow.z * 0.26);
  float s = (exp(-dot(a, a) * 1.5) * 0.30 + exp(-dot(b, b) * 1.3) * 0.16) * uShadow.w;
  // It has died away by the edge of the picture, however wide the model.
  s *= 1.0 - smoothstep(0.62, 0.98, abs(at.x));
  outColor = vec4(vec3(0.05, 0.05, 0.09) * s, s);
}`;

let gl = null;
let glCanvas = null;
let prog = null, shadowProg = null;
let uni = {}, shadowUni = {};
let lampView = null, lampDepth = null;
let state = 'untried';
let listening = false;
const live = new Set();
// A character can be cut another way for a dark page (its spec's dark). Which
// page it is on is looked up as it is drawn, and every avatar draws again when
// the page's theme changes.
const darkPage = () => document.documentElement.dataset.theme === 'dark';
new MutationObserver(() => {
  for (const redraw of live) redraw();
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
// The most pixels an avatar is drawn at: the customizer's hero, at its
// largest, on a screen with two pixels to the point.
const MAX = 1024;
const LAMP = 512;

// Which finish every avatar is drawn in. It is one choice for the whole page,
// kept between visits and shared with any other page that is open.
const FINISH = 'nod-avatar-finish';
let flat = false;
try {
  flat = localStorage.getItem(FINISH) === 'flat';
} catch {}
export const finish = () => (flat ? 'flat' : 'paper');
// Whoever shows the choice asks to hear when it changes, here or in another tab.
const shown = new Set();
export const onFinish = (fn) => shown.add(fn);
function showFinish(name) {
  if ((name === 'flat') === flat) return;
  flat = name === 'flat';
  for (const redraw of live) redraw();
  for (const fn of shown) fn(finish());
}
export function setFinish(name) {
  showFinish(name);
  try {
    localStorage.setItem(FINISH, finish());
  } catch {}
}
window.addEventListener('storage', (e) => e.key === FINISH && showFinish(e.newValue));

// How an avatar comes and goes: from scraps of paper that scatter and gather
// ('scraps'), folded up from flat nets of card ('net'), or built face by
// face ('build'). Kept and shared the same way as the finish. Build is the
// default; the key changed when it became so, so a choice kept from before
// starts over at Build once.
const MOTION = 'nod-avatar-motion-2';
const MOTIONS = ['scraps', 'net', 'build'];
let moves = 'build';
try {
  localStorage.removeItem('nod-avatar-motion');
  if (MOTIONS.includes(localStorage.getItem(MOTION))) moves = localStorage.getItem(MOTION);
} catch {}
export const motion = () => moves;
const heard = new Set();
export const onMotion = (fn) => heard.add(fn);
function showMotion(name) {
  if (!MOTIONS.includes(name) || name === moves) return;
  moves = name;
  for (const fn of heard) fn(moves);
}
export function setMotion(name) {
  showMotion(name);
  try {
    localStorage.setItem(MOTION, moves);
  } catch {}
}
window.addEventListener('storage', (e) => e.key === MOTION && showMotion(e.newValue));

// How the card is lit, printed, folded and seen: one style for every avatar on
// the page. These are the values the avatars are drawn with as they stand;
// setStyle changes any of them, which is how the dials (dials.js) tune the look.
export const STYLE = {
  light: {
    // Where the lamp is: to the left or right of the model, and how high.
    side: -0.5, height: 0.72,
    // How strong it is, then the light of the room, of the sky above, and the
    // fill that comes from the right.
    lamp: 0.62, room: 0.16, sky: 0.17, fill: 0.09,
    // How dark the shadow one part throws on another is, and the dark where
    // two parts meet.
    shadows: 0.78, creases: 0.58,
  },
  paper: {
    // How far the tones spread from the sheet's own colour, and how much colour is in them.
    contrast: 1, saturation: 1,
    // No two faces are quite alike: how much lighter or darker each sits, and
    // how much the light drifts across one.
    variation: 0.1, drift: 0.07,
    // The grain of the sheet: how strongly it shows, and how coarse it is.
    grain: 1, grainSize: 1,
  },
  folds: {
    // The pale line of a scored fold, the dark line of a glued seam, the shade
    // in a fold that turns inwards, and the lift of the card beside a cut edge.
    foldLines: 0.11, seams: 0.3, valleys: 0.1, edgeLift: 0.035,
    // How wide those lines are drawn.
    lineWidth: 1,
  },
  eyes: {
    // Larger or smaller, further apart or closer, higher or lower on the face,
    // and the shadow under an eye that is stuck on.
    size: 1, spacing: 1, height: 0, shadow: 0.2,
  },
  ground: {
    // The shadow on the ground: how dark, and how wide.
    shadow: 1, width: 1,
  },
  camera: {
    // Seen from a little above, in degrees, so the top faces show; how much
    // what is nearer looms larger; and how large the model is in its frame.
    tilt: 7.45, perspective: 0.14, zoom: 1,
  },
  wrinkles: {
    // Only for an avatar shown large: the card bows and keeps soft creases
    // (amount, and how large they are), is finely crumpled all over
    // (crumple), and is pinched into small pleats beside its folds (crimp,
    // and how far from the fold they reach).
    amount: 0.25, size: 1.6, crumple: 0.02, crimp: 0.3, crimpReach: 0.05,
    // The size, in CSS pixels, at which any of it starts to show. It is all
    // there at twice that.
    fromSize: 110,
  },
};
const style = structuredClone(STYLE);
export const getStyle = () => structuredClone(style);
// Takes any part of a style, laid out as STYLE is, and draws every avatar again.
export function setStyle(next = {}) {
  for (const [group, values] of Object.entries(next)) {
    if (!style[group] || typeof values !== 'object' || !values) continue;
    for (const [key, value] of Object.entries(values)) if (key in style[group] && Number.isFinite(value)) style[group][key] = value;
  }
  for (const redraw of live) redraw();
}

// Slow, smooth noise that repeats: `cells` of it to a sheet, looked up at a
// point of the sheet from 0 to 1 each way.
function clouds(rand, cells) {
  const grid = Float32Array.from({ length: cells * cells }, () => rand());
  const g = (x, y) => grid[((y + cells) % cells) * cells + ((x + cells) % cells)];
  return (u, v) => {
    const fx = u * cells, fy = v * cells;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    let ux = fx - ix, uy = fy - iy;
    ux = ux * ux * (3 - 2 * ux);
    uy = uy * uy * (3 - 2 * uy);
    return (g(ix, iy) * (1 - ux) + g(ix + 1, iy) * ux) * (1 - uy) + (g(ix, iy + 1) * (1 - ux) + g(ix + 1, iy + 1) * ux) * uy;
  };
}

// A second sheet, for how the card lies when it is seen large: not how high
// it stands at each point but which way it slopes there, which is what the
// light goes by. In red and green, the slow bowing of a sheet and the soft
// straight creases that handling leaves in it. In blue and alpha, the fine
// crumple of card that has been bent. It repeats as the grain does, and it is
// only made once an avatar is large enough to show it.
let lie = null;
function wrinkles() {
  if (lie) return;
  const S = 512;
  const rand = seeded('wrinkles');
  const at = (x, y) => ((y + S) % S) * S + ((x + S) % S);
  const bow = new Float32Array(S * S), crease = new Float32Array(S * S), crumple = new Float32Array(S * S);
  const slow = clouds(rand, 2), mid = clouds(rand, 5), tight = clouds(rand, 21), tighter = clouds(rand, 46);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      bow[y * S + x] = slow(u, v) / 2 + mid(u, v) / 9;
      // Ridges where the noise crosses its middle, as sharp as a bent edge.
      crumple[y * S + x] = (1 - Math.abs(2 * tight(u, v) - 1)) / 21 + (1 - Math.abs(2 * tighter(u, v) - 1)) / 80;
    }
  }
  // Each crease is a short straight line, up or down: the card slopes away
  // from it on both sides, steepest right at the line and level again a
  // little way off, and it runs out to nothing at either end.
  for (let k = 0; k < 46; k++) {
    const cx = Math.floor(rand() * S), cy = Math.floor(rand() * S);
    const a = rand() * Math.PI, half = 0.07 + rand() * 0.2, wide = 0.025 + rand() * 0.06, up = (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.5);
    const dx = Math.cos(a), dy = Math.sin(a);
    const reach = Math.ceil((half + wide) * S);
    for (let j = -reach; j <= reach; j++) {
      for (let i = -reach; i <= reach; i++) {
        const across = Math.abs((-i * dy + j * dx) / S) / wide;
        const along = Math.abs((i * dx + j * dy) / S) / half;
        if (across >= 1 || along >= 1) continue;
        crease[at(cx + i, cy + j)] += up * wide * (1 - across) ** 2 * (1 - along * along) ** 2;
      }
    }
  }
  // The slope of each, across and up the sheet, evened out so that each is
  // as strong as the others whatever it was made from.
  const slopes = (h) => {
    const gx = new Float32Array(S * S), gy = new Float32Array(S * S);
    let sum = 0;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        gx[i] = h[at(x + 1, y)] - h[at(x - 1, y)];
        gy[i] = h[at(x, y + 1)] - h[at(x, y - 1)];
        sum += gx[i] * gx[i] + gy[i] * gy[i];
      }
    }
    const even = 1 / Math.sqrt(sum / (S * S) || 1);
    return [gx.map((g) => g * even), gy.map((g) => g * even)];
  };
  const [bx, by] = slopes(bow), [kx, ky] = slopes(crease), [fx, fy] = slopes(crumple);
  // Kept as a byte each way: the steepest it holds is four times the usual.
  const byte = (g) => Math.round(Math.max(0, Math.min(1, 0.5 + g / 8)) * 255);
  const px = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    px[i * 4] = byte(bx[i] * 0.45 + kx[i] * 0.9);
    px[i * 4 + 1] = byte(by[i] * 0.45 + ky[i] * 0.9);
    px[i * 4 + 2] = byte(fx[i]);
    px[i * 4 + 3] = byte(fy[i]);
  }
  gl.activeTexture(gl.TEXTURE2);
  lie = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, lie);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.activeTexture(gl.TEXTURE0);
}

// A sheet of paper to cut every face from: fine tooth in red, loose fibres in
// green, and slow clouding in blue. It repeats, so a face can sit anywhere on it.
function grain() {
  const S = 256;
  const rand = seeded('grain');
  const noise = Float32Array.from({ length: S * S }, () => rand());
  const at = (a, x, y) => a[((y + S) % S) * S + ((x + S) % S)];
  const fibre = new Float32Array(S * S);
  for (let i = 0; i < 1500; i++) {
    let x = rand() * S, y = rand() * S;
    const a = rand() * Math.PI * 2, bend = (rand() - 0.5) * 0.25, ink = (rand() - 0.5) * 2;
    let dx = Math.cos(a), dy = Math.sin(a);
    for (let s = 0, n = 5 + rand() * 22; s < n; s++) {
      fibre[(((y | 0) + S) % S) * S + (((x | 0) + S) % S)] += ink;
      [dx, dy] = [dx * Math.cos(bend) - dy * Math.sin(bend), dx * Math.sin(bend) + dy * Math.cos(bend)];
      x += dx;
      y += dy;
    }
  }
  const cloud = (cells) => {
    const noise = clouds(rand, cells);
    return (x, y) => noise(x / S, y / S);
  };
  const slow = cloud(6), mid = cloud(17);
  const px = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const tooth = at(noise, x, y) * 0.62 + (at(noise, x + 1, y) + at(noise, x - 1, y) + at(noise, x, y + 1) + at(noise, x, y - 1)) * 0.095;
      const strand = 0.5 + Math.max(-0.5, Math.min(0.5, at(fibre, x, y) * 0.32));
      const i = (y * S + x) * 4;
      px[i] = Math.round(Math.max(0, Math.min(1, 0.5 + (tooth - 0.5) * 1.25 + (strand - 0.5) * 0.5)) * 255);
      px[i + 1] = Math.round(strand * 255);
      px[i + 2] = Math.round((slow(x, y) * 0.62 + mid(x, y) * 0.38) * 255);
      px[i + 3] = 255;
    }
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

function program(vert, frag) {
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vert));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const at = {};
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
    const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
    at[name] = gl.getUniformLocation(p, name);
  }
  return [p, at];
}

function init() {
  if (state !== 'untried') return state === 'ok';
  state = 'failed';
  try {
    if (!glCanvas) {
      glCanvas = document.createElement('canvas');
      glCanvas.width = glCanvas.height = MAX;
    }
    gl = glCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true });
    if (!gl) return false;
    // If the graphics card drops us, everything it held is gone: when it
    // comes back, start over and have every avatar draw itself again.
    if (!listening) {
      listening = true;
      glCanvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        state = 'lost';
      });
      glCanvas.addEventListener('webglcontextrestored', () => {
        state = 'untried';
        folded.clear();
        if (init()) for (const redraw of live) redraw();
        foldAhead();
      });
    }
    [prog, uni] = program(VERT, FRAG);
    [shadowProg, shadowUni] = program(SHADOW_VERT, SHADOW_FRAG);
    lie = null;
    grain();
    // What the lamp sees: depth only, which the model then looks itself up in.
    gl.activeTexture(gl.TEXTURE1);
    lampDepth = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, lampDepth);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, LAMP, LAMP);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    lampView = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, lampView);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, lampDepth, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(prog);
    gl.uniform1i(uni.uGrain, 0);
    gl.uniform1i(uni.uShade, 1);
    gl.uniform1i(uni.uLie, 2);
    gl.uniform3fv(uni.uPale, roles('chalk').ramp.flatMap(rgb));
    gl.uniform3fv(uni.uOrange, ORANGE.ramp.flatMap(rgb));
    gl.enable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    state = 'ok';
  } catch (err) {
    console.error('Paper renderer unavailable:', err);
  }
  return state === 'ok';
}

// Away for a moment still counts: it draws again as soon as the context is back.
export const paperAvailable = () => init() || state === 'lost';

// Cache by spec so a preview can supply a private set of models without
// changing the app's catalogue or colliding with one of its names.
const folded = new Map();
function fold(id, spec) {
  if (folded.has(spec)) return folded.get(spec);
  const made = spec.parts();
  // An open face uses the disc only to position the eyes. It contributes
  // neither geometry nor shadows, so the opening shows the real background.
  const mesh = build(spec.openFace ? made.filter((part) => !part.face) : made, id, FLOOR);
  const { vao } = upload(mesh, mesh.data, gl.STATIC_DRAW);
  const model = { vao, mesh, count: mesh.count, eye: spec.eye, reach: reachOf(spec.eye, made), shadow: mesh.shadow, faces: mesh.faces, black: spec.black === true, lift: spec.lift ?? 0 };
  // A character whose eyes sit on white card has them as dots stuck on over the white.
  model.stickers = stickersOf(spec.eye, made, mesh.stride, spec.openFace);
  // The planes the eyes lie on, for drawing them as vectors (see vectorSource).
  model.eyePlanes = planesOf(made.filter((part) => part.face));
  folded.set(spec, model);
  return model;
}

// How far an eye can travel and still sit within the white card behind it:
// the widest circle that fits in that card, less the eye itself and a little
// margin. A character with no white behind its eyes gets a modest reach.
function reachOf([x, y, size, tall], parts) {
  const discs = parts.filter((part) => part.face && part.pale).map((part) => {
    const c = part.v.reduce((a, p) => [a[0] + p[0] / part.v.length, a[1] + p[1] / part.v.length], [0, 0]);
    // As seen from in front: its widest reach, and the polygon's inner circle a little short of that.
    return { c, r: Math.max(...part.v.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))) * 0.88 };
  });
  const disc = discs.sort((a, b) => Math.hypot(a.c[0] - x, a.c[1] - y) - Math.hypot(b.c[0] - x, b.c[1] - y))[0];
  if (!disc || Math.hypot(disc.c[0] - x, disc.c[1] - y) > disc.r) return [0.045, 0.036];
  const room = disc.r - Math.hypot(disc.c[0] - x, disc.c[1] - y);
  return [Math.max(0.03, (room - size * 1.1) * 0.9), Math.max(0.026, (room - size * tall * 1.1) * 0.9)];
}

// For each white an eye sits on: a sheet lying just in front of the white's
// face, and running well past its edge, for the eye to be drawn on as a dot
// of card stuck on top. Nothing of it shows but the dot and its shadow.
function stickersOf([, , size], parts, stride, openFace) {
  const whites = parts.filter((part) => part.face && part.pale);
  if (!whites.length) return null;
  const data = [];
  for (const { v, f } of whites) {
    // The face of the white that looks most our way, and the plane it lies in.
    const planes = f.map(([a, b, c]) => {
      const u = [v[b][0] - v[a][0], v[b][1] - v[a][1], v[b][2] - v[a][2]], w = [v[c][0] - v[a][0], v[c][1] - v[a][1], v[c][2] - v[a][2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const l = Math.hypot(...n);
      return { n: n.map((x) => x / l), o: v[a] };
    });
    const { n, o } = planes.sort((a, b) => b.n[2] - a.n[2])[0];
    const c = v.reduce((m, q) => [m[0] + q[0] / v.length, m[1] + q[1] / v.length], [0, 0]);
    const r = Math.max(...v.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1]))) + size * 2.5;
    // A point of that plane, seen at (x, y), lifted a hair off it.
    const at = (x, y) => {
      const z = o[2] - (n[0] * (x - o[0]) + n[1] * (y - o[1])) / n[2];
      return [x + n[0] * 0.004, y + n[1] * 0.004, z + n[2] * 0.004];
    };
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]].map(([i, j]) => at(c[0] + i * r, c[1] + j * r));
    const mid = at(c[0], c[1]);
    // Laid out as every other corner is: where it is, which way it faces, the face's middle,
    // no folds, no swing. Use the sheet's ink when there's no white backing.
    for (const p of corners) data.push(...p, ...n, ...mid, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0.5, 0.5, 1, 1, p[0], p[1], openFace ? 0 : 5);
  }
  const vao = upload({ stride }, Float32Array.from(data), gl.STATIC_DRAW).vao;
  return { vao, count: data.length / stride };
}

// For each part the eyes are on: the plane of its face that looks most our way,
// and the part's middle as seen from in front.
function planesOf(parts) {
  return parts.map(({ v, f }) => {
    const planes = f.map(([a, b, c]) => {
      const u = [v[b][0] - v[a][0], v[b][1] - v[a][1], v[b][2] - v[a][2]], w = [v[c][0] - v[a][0], v[c][1] - v[a][1], v[c][2] - v[a][2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const l = Math.hypot(...n) || 1;
      return { n: n.map((x) => x / l), o: v[a] };
    });
    const best = planes.sort((a, b) => b.n[2] - a.n[2])[0];
    const c = v.reduce((m, q) => [m[0] + q[0] / v.length, m[1] + q[1] / v.length], [0, 0]);
    return { ...best, c };
  });
}

function upload(mesh, data, usage) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, usage);
  let offset = 0;
  [3, 3, 3, 3, 3, 4, 4, 3].forEach((size, loc) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, mesh.stride * 4, offset * 4);
    offset += size;
  });
  return { vao, buffer };
}

// A model part way through folding itself up from its nets, or building
// itself face by face: drawn from a copy of its corners that is moved to
// where they are now, frame by frame.
function unfolded(model, t, how) {
  if (!model.moving) {
    const data = model.mesh.data.slice();
    model.moving = { data, ...upload(model.mesh, data, gl.DYNAMIC_DRAW) };
  }
  const { data, buffer, vao } = model.moving;
  if (how === 'build') model.mesh.rise(t, data);
  else model.mesh.fold(t, data);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
  return vao;
}

// The rest are folded one at a time in quiet moments, so the picker can show
// every character the moment it opens.
let ahead = false;
function foldAhead() {
  if (ahead) return;
  ahead = true;
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 120));
  const next = () => {
    const id = state === 'ok' && Object.keys(MODELS).find((key) => !folded.has(MODELS[key]));
    if (!id) return (ahead = false);
    fold(id, MODELS[id]);
    idle(next);
  };
  idle(next);
}

const REST = restPose();
// The view: centre x, centre y and half the height shown. The hero steps back
// a little to make room for its shadow on the ground.
const FRAME = [0, 0.02, 0.74];
const FRAME_GROUND = [0, -0.02, 0.80];
function draw(ctx, px, layers, sheet, pose, opts, eyes = 1, size = 0) {
  if (state !== 'ok') return;
  const flat = (opts.finish ?? finish()) === 'flat';
  const p = pose || REST;
  const { light, paper, folds, eyes: eye, ground, camera, wrinkles: wrinkle } = style;
  // Wrinkles are for an avatar shown large: none below the size they start
  // from, all of them at twice that.
  const large = flat ? 0 : within((size - wrinkle.fromSize) / Math.max(1, wrinkle.fromSize));
  const shows = large * large * (3 - 2 * large);
  if (shows > 0) wrinkles();
  const frame = opts.ground ? FRAME_GROUND : FRAME;
  const view = [frame[0], frame[1], frame[2] / Math.max(0.1, camera.zoom)];
  const unit = (frame[2] * 2) / 120; // rig units to model units
  gl.viewport(0, 0, px, px);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  if (opts.ground && !flat) {
    // The shadow tightens and fades as the body leaves the ground.
    const lead = layers[layers.length - 1];
    const model = lead.model;
    const up = Math.max(0.35, 1 - p.bob / 14);
    gl.useProgram(shadowProg);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.uniform2f(shadowUni.uRes, px, px);
    gl.uniform3fv(shadowUni.uView, view);
    gl.uniform4f(shadowUni.uShadow, model.shadow[0] + p.shake * unit, FLOOR - 0.035, Math.max(0.2, model.shadow[1]) * (0.8 + 0.2 * up) * (1 + 0.08 * p.squash) * ground.width, up * lead.grow * ground.shadow);
    gl.uniform1f(shadowUni.uSpill, -0.32 * light.side);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
  }

  gl.useProgram(prog);
  gl.uniform1f(uni.uFlat, flat ? 1 : 0);
  gl.uniform3fv(uni.uView, view);
  const tilt = (camera.tilt * Math.PI) / 180;
  gl.uniformMatrix3fv(uni.uCam, false, [1, 0, 0, 0, Math.cos(tilt), Math.sin(tilt), 0, -Math.sin(tilt), Math.cos(tilt)]);
  gl.uniform1f(uni.uNear, camera.perspective);
  // The lamp stays a little in front, wherever it is moved to.
  const far = Math.hypot(light.side, light.height, 0.52);
  gl.uniform3f(uni.uLamp, light.side / far, light.height / far, 0.52 / far);
  gl.uniform4f(uni.uLight, light.lamp, light.room, light.sky, light.fill);
  gl.uniform4f(uni.uTone, light.shadows, light.creases, paper.contrast, paper.saturation);
  gl.uniform4f(uni.uPaper, paper.variation, paper.drift, paper.grain, Math.max(0.05, paper.grainSize));
  gl.uniform4f(uni.uFolds, folds.foldLines, folds.seams, folds.valleys, folds.edgeLift);
  gl.uniform2f(uni.uDrawn, folds.lineWidth, eye.shadow);
  gl.uniform4f(uni.uWrinkle, Math.max(0.05, wrinkle.size), wrinkle.amount * shows, wrinkle.crumple * shows, wrinkle.crimp * shows);
  gl.uniform1f(uni.uCrimp, Math.max(0.002, wrinkle.crimpReach));
  gl.uniform3fv(uni.uRamp, sheet.subarray(0, 12));
  gl.uniform3fv(uni.uInk, sheet.subarray(12, 15));

  // The head turns a little after the eyes, unless it is holding still while they move.
  const follow = p.follow ?? 1;
  const pitch = p.nod * 0.4 + p.eyeY * 0.16 * follow;
  const yaw = p.eyeX * 0.32 * follow + ((p.turn ?? 0) * Math.PI) / 180;
  const roll = (-p.tilt * Math.PI) / 180;
  const cx = Math.cos(pitch), sx = Math.sin(pitch);
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cz = Math.cos(roll), sz = Math.sin(roll);
  // R = Rz·Rx·Ry, written out by column.
  const rot = [
    cz * cy - sz * sx * sy, sz * cy + cz * sx * sy, -cx * sy,
    -sz * cx, cz * cx, sx,
    cz * sy + sz * sx * cy, sz * sy - cz * sx * cy, cx * cy,
  ];
  gl.uniformMatrix3fv(uni.uRot, false, rot);
  // How squarely a plane of the model faces us once turned.
  const facing = (n) => rot[2] * n[0] + rot[5] * n[1] + rot[8] * n[2];
  const sq = p.squash;
  gl.uniform2f(uni.uOffset, p.shake * unit, p.bob * unit - p.nod * 0.012);
  gl.uniform2f(uni.uScale, (1 - 0.007 * p.breath) * (1 + 0.08 * sq), (1 + 0.014 * p.breath) * (1 - 0.1 * sq));
  gl.uniform4f(uni.uEye, p.eyeX, -p.eyeY, p.openL, p.openR);
  gl.uniform2f(uni.uMood, p.moodL ?? p.mood, p.moodR ?? p.mood);
  gl.uniform2f(uni.uScrunch, p.scrunchL ?? 0, p.scrunchR ?? 0);
  gl.uniform1f(uni.uEyeScale, p.eyeScale * eyes * eye.size);
  const RAD = Math.PI / 180;
  gl.uniform2f(uni.uSway, p.swing * RAD, Math.max(-0.3, Math.min(0.3, 1.1 * p.lift * RAD)));
  gl.uniform1f(uni.uFloor, FLOOR);
  gl.uniform1f(uni.uPivot, -0.22);
  // Whatever is still folding itself up is moved into place once, for both passes.
  const vaos = layers.map(({ model, fold, how }) => (fold !== undefined && fold < 1 ? unfolded(model, fold, how) : model.vao));

  // Twice over: first as the lamp sees it, then as we do. Flat has no lamp.
  for (const pass of flat ? [0] : [1, 0]) {
    gl.uniform1i(uni.uPass, pass);
    // The lamp's view cannot be read while it is being drawn.
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pass ? null : lampDepth);
    gl.activeTexture(gl.TEXTURE0);
    if (pass) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, lampView);
      gl.viewport(0, 0, LAMP, LAMP);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, px, px);
    }
    for (const [i, { model, grow, seen = 1, fade = 1 }] of layers.entries()) {
      if (grow <= 0 || fade <= 0) continue;
      // What is fading away throws no shadow, and is seen through.
      if (pass && fade < 1) continue;
      if (fade < 1) gl.enable(gl.BLEND);
      gl.uniform1f(uni.uFade, fade);
      // A squat character sits low in a plain frame, so it may ask to be shown a
      // little higher (its spec's lift). On the ground it stays on its shadow.
      gl.uniform3f(uni.uView, view[0], view[1] - (opts.ground ? 0 : model.lift), view[2]);
      gl.bindVertexArray(vaos[i]);
      gl.uniform4f(uni.uEyeAt, model.eye[0] * eye.spacing, model.eye[1] + eye.height, model.eye[2], model.eye[3]);
      // How far the eyes go: a little way as a rule, but as far as the white card behind them allows when asked to.
      const k = p.reach ?? 0;
      gl.uniform2f(uni.uReach, 0.03 + (model.reach[0] - 0.03) * k, 0.026 + (model.reach[1] - 0.026) * k);
      gl.uniform1f(uni.uGrow, grow);
      gl.uniform1f(uni.uSeen, Math.max(0, grow * 3 - 2) * seen);
      gl.uniform3fv(uni.uCard, model.black ? BLACK : sheet.subarray(15, 27));
      gl.uniform1f(uni.uPrint, model.stickers ? 0 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, model.count);
      gl.disable(gl.BLEND);
      // Eyes stuck on over their whites, drawn last, see-through but for the dot.
      if (!pass && model.stickers && seen > 0 && grow * 3 - 2 > 0) {
        gl.uniform1f(uni.uSticker, 1);
        gl.enable(gl.BLEND);
        gl.depthMask(false);
        // While their face looks our way the eyes sit on top of it, else the
        // face's own facets, standing proud of the eyes' plane as the head
        // turns, would cover them.
        const front = Math.max(...(model.eyePlanes || []).map((pl) => facing(pl.n)), -1) > 0.2;
        if (front) gl.disable(gl.DEPTH_TEST);
        gl.bindVertexArray(model.stickers.vao);
        gl.drawArrays(gl.TRIANGLES, 0, model.stickers.count);
        if (front) gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.uniform1f(uni.uSticker, 0);
      }
    }
  }

  ctx.clearRect(0, 0, px, px);
  ctx.drawImage(glCanvas, 0, glCanvas.height - px, px, px, 0, 0, px, px);
}

// How long one character takes to come apart and the next to come together,
// and how long a new sheet of paper takes to show through, in seconds.
const SWAP = 0.5;
const ARRIVE = 0.7;
// For the nets and the build: how long an arrival takes (IN), and how long a
// change of character takes (CHANGE): the old one goes in the first OUT of
// it, and the new one comes from AT of it on, so the two are never seen
// together. Folding, the old one starts to open out and fades away; built,
// it comes down face by face, top first.
const MOVES = {
  net: { IN: 0.85, CHANGE: 1.1, OUT: 0.23, AT: 0.23 },
  build: { IN: 0.95, CHANGE: 1.3, OUT: 0.26, AT: 0.26 },
};
const DYE = 0.22;
const within = (v) => Math.max(0, Math.min(1, v));
// A colour as the shader wants it: four tones of the sheet, then the ink, then
// four tones of the card that ink is cut from (black, or white for black sheets).
// A theme can override the card and eye ink independently of the base sheet.
const BLACK = Float32Array.from(roles('ink').ramp.flatMap(rgb));
const sheetOf = (color) => {
  const c = roles(color?.base ?? color);
  const ink = color?.ink ?? c.ink;
  const card = roles(color?.card ?? (ink === PAPER ? 'chalk' : 'ink'));
  return Float32Array.from([...c.ramp.flatMap(rgb), ...rgb(ink), ...card.ramp.flatMap(rgb)]);
};

export function createPaper(host, cfg, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'avatar-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.append(canvas);
  const ctx = canvas.getContext('2d');
  // Characters are kept by name and looked up as they are drawn.
  const models = opts.models ?? MODELS;
  const named = (id) => (Object.hasOwn(models, id) ? id : Object.keys(models)[0]);
  const modelOf = (id) => fold(id, (darkPage() && models[id].dark) || models[id]);
  let now = named(cfg.character);
  let was = null;
  // Asked to arrive, it comes the way avatars are set to come: as scraps,
  // folded from nets, or built face by face. A change of character goes the same way.
  let swap = (opts.arrive && opts.animated !== false) || opts.pending ? 0 : 1;
  // How the one now coming is coming. The one going goes the same way.
  let how = motion();
  let unfolding = swap < 1 && how !== 'scraps';
  // How far made the one going away was when it was asked to go.
  let wasFolded = 1;
  // How far made the one in front is now.
  const foldedNow = () => (!unfolding ? within((swap - 0.2) / 0.8) : was ? within((swap - MOVES[how].AT) / (1 - MOVES[how].AT)) : swap);
  let sheet = sheetOf(cfg.color);
  let dyeFrom = null, dyeTo = null, dye = 1;
  let px = 0;
  let eyes = 1;
  // How large it is shown, in CSS pixels.
  let size = 0;

  function resize() {
    const css = host.clientWidth || 48;
    size = css;
    // Type is cut heavier at small sizes, and so are the eyes.
    eyes = css < 44 ? 1.22 : css < 72 ? 1.1 : 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    // Small avatars are drawn larger than shown, so their faces stay clean.
    const next = Math.min(MAX, Math.round(css * Math.max(dpr, 2) * (css < 72 ? 2 : 1)));
    if (next !== px) {
      px = next;
      canvas.width = canvas.height = px;
    }
  }
  resize();

  // Stills are drawn once, so redraw them if their box changes size later
  // (for example when they were created before being attached).
  let lastPose = null;
  const watch = opts.animated === false && 'ResizeObserver' in window ? new ResizeObserver(() => lastPose && api.render(lastPose)) : null;
  watch?.observe(host);

  const api = {
    update(next, instant = false) {
      const target = named(next.character);
      if (target !== now) {
        // Stills, and swaps to a different agent, cut straight to the new character.
        const cut = opts.animated === false || instant;
        wasFolded = foldedNow();
        how = motion();
        was = cut ? null : now;
        swap = cut ? 1 : 0;
        now = target;
        unfolding = !cut && how !== 'scraps';
      } else if (instant) {
        was = null;
        swap = 1;
        unfolding = false;
      }
      if (next.color !== cfg.color) {
        const to = sheetOf(next.color);
        if (opts.animated === false || instant) {
          sheet = to;
          dye = 1;
        } else {
          dyeFrom = sheet.slice();
          dyeTo = to;
          dye = 0;
        }
      } else if (instant && dye < 1) {
        sheet = dyeTo;
        dye = 1;
      }
      cfg = next;
    },
    render(pose, dt = 0) {
      if (swap < 1) {
        swap = Math.min(1, swap + dt / (unfolding ? (was ? MOVES[how].CHANGE : MOVES[how].IN) : was ? SWAP : ARRIVE));
        if (swap >= 1) {
          was = null;
          unfolding = false;
        }
      }
      if (dye < 1) {
        dye = Math.min(1, dye + dt / DYE);
        const k = dye * dye * (3 - 2 * dye);
        sheet = dyeFrom.map((v, i) => v + (dyeTo[i] - v) * k);
      }
      lastPose = pose;
      resize();
      if (state !== 'ok') return;
      // The two overlap, so there is always paper in the air: the old one is
      // most of the way gone before the last of the new one lands.
      const bodies = was ? [[was, 1 - within(swap / 0.62)], [now, within((swap - 0.2) / 0.8)]] : [[now, swap]];
      const layers = [];
      if (unfolding) {
        if (was) {
          // The one going goes first, and its eyes before it.
          const open = within(swap / MOVES[how].OUT);
          const left = 1 - within(open / 0.15);
          if (open < 1) {
            // Folded, it starts to open out as it fades away. Built, it comes down face by face, top first.
            const going = how === 'build'
              ? { fold: wasFolded * (1 - open), how: 'build' }
              : { fold: wasFolded * (1 - 0.45 * open), how: 'net', fade: 1 - open * open };
            layers.push({ model: modelOf(was), grow: 1, seen: left, ...going });
          }
        }
        // Coming together: the eyes show once the card has closed.
        const fold = foldedNow();
        const done = within((fold - (how === 'build' ? 0.86 : 0.8)) / 0.12);
        layers.push({ model: modelOf(now), grow: 1, fold, how, seen: done });
        draw(ctx, px, layers, sheet, pose, opts, eyes, size);
        return;
      }
      for (const [id, grow] of bodies) layers.push({ model: modelOf(id), grow, seen: 1 });
      draw(ctx, px, layers, sheet, pose, opts, eyes, size);
    },
    arrived: () => swap >= 1,
    land() {
      swap = 1;
      was = null;
      unfolding = false;
      if (lastPose) api.render(lastPose);
    },
    destroy() {
      live.delete(redraw);
      watch?.disconnect();
      canvas.remove();
    },
  };
  const redraw = () => lastPose && api.render(lastPose);
  live.add(redraw);
  if (models === MODELS) foldAhead();
  return api;
}

// One still of a character in a given pose, drawn at px pixels square into a
// canvas of its own: for exporting. Larger than avatars are shown on a page,
// up to what the graphics card allows (at most 4096).
export function snapshot(cfg, pose, { px = 1024, finish: how = finish(), ground = false } = {}) {
  if (!init()) return null;
  const limit = Math.min(4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  px = Math.max(16, Math.min(Math.round(px), limit));
  const grown = px > glCanvas.height;
  if (grown) glCanvas.width = glCanvas.height = px;
  const out = document.createElement('canvas');
  out.width = out.height = px;
  const id = Object.hasOwn(MODELS, cfg.character) ? cfg.character : Object.keys(MODELS)[0];
  const model = fold(id, (darkPage() && MODELS[id].dark) || MODELS[id]);
  draw(out.getContext('2d'), px, [{ model, grow: 1, seen: 1 }], sheetOf(cfg.color), pose, { finish: how, ground }, 1, px / 2);
  if (grown) glCanvas.width = glCanvas.height = MAX;
  return out;
}

// What it takes to draw a character flat without WebGL, as vectors: its
// folded corners, where its eyes sit, the colours of its sheets and the style
// and view it is seen with. See vector.js.
export function vectorSource(cfg) {
  if (!init()) return null;
  const id = Object.hasOwn(MODELS, cfg.character) ? cfg.character : Object.keys(MODELS)[0];
  const spec = (darkPage() && MODELS[id].dark) || MODELS[id];
  const model = fold(id, spec);
  return {
    id,
    data: model.mesh.data,
    stride: model.mesh.stride,
    eye: model.eye,
    reach: model.reach,
    black: model.black,
    lift: model.lift,
    stickers: Boolean(model.stickers),
    openFace: Boolean(spec.openFace),
    eyePlanes: model.eyePlanes,
    sheet: sheetOf(cfg.color),
    pale: Float32Array.from(roles('chalk').ramp.flatMap(rgb)),
    orange: Float32Array.from(ORANGE.ramp.flatMap(rgb)),
    blackCard: BLACK,
    style: getStyle(),
    frame: FRAME,
    floor: FLOOR,
  };
}
