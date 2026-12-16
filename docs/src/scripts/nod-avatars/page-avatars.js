// Avatars placed on a real web page, exactly where they were posed in the
// pose studio, and alive there: they breathe, blink, look around now and
// then, glance gently at the pointer when it comes near, and squish when
// tapped.
//
//   import { mountPageAvatars } from './js/page-avatars.js';
//   const placement = await fetch('/nod-placement.json').then((r) => r.json());
//   const live = mountPageAvatars(placement);
//   live.destroy();
//
// Each avatar is pinned to an element of the page (its anchor). It is found
// by [data-nod-anchor="<name>"] first, then by the CSS selector taken when
// the page was captured. The avatar keeps its place against that element:
// across it by the same share of its width, and the same distance from its
// top or bottom edge. Where the element is narrower than it was, the avatar
// is drawn smaller to match (never below half size).
//
// Avatars follow their element every frame while it is near the screen, so
// one pinned to a card in a carousel slides with the card, and is cut off
// where the carousel cuts the card off.
//
// Breakpoints: an avatar can be placed differently (or hidden) at each of
// the placement's breakpoints, by min-width. Where it was not placed for a
// breakpoint, it keeps its place from the nearest wider one it was placed at.
//
// An avatar "behind" its anchor is cut away where the element is, so it
// seems to peek out from behind it, whatever the page's stacking.
//
// Options: { interactive: false } draws stills; { zIndex } is the stacking
// level of avatars in front (default 40). Reduced motion holds every pose.
//
// In the pose studio, and its preview of the page, the page's own avatars
// stand aside (window.__nodHideBaked is set there) for the ones being posed;
// those are mounted with { studio: true }.

import { createAvatar, paperAvailable } from './avatar.js';
import { restPose, ticker } from './rig.js';
import { aim, bringToLife, poke } from './scene.js';

export const PLACEMENT_VERSION = 2;
// Where the pose studio leaves the placement for a preview of the page (page-preview.js).
export const PREVIEW_KEY = 'nod-pose-preview-v1';
// The width the studio shows, which its preview window takes.
export const PREVIEW_WIDTH_KEY = 'nod-pose-preview-width';
// The widths the studio places avatars at, and from what window width each applies.
export const BREAKPOINTS = [
  { name: 'desktop', label: 'Desktop', min: 1024, width: 1440 },
  { name: 'tablet', label: 'Tablet', min: 640, width: 768 },
  { name: 'phone', label: 'Phone', min: 0, width: 390 },
];

const STYLE_ID = 'nod-page-avatars-style';
const STYLE = `.nod-page-avatar{position:absolute;pointer-events:none;contain:layout size}
.nod-page-avatar .avatar-canvas{display:block;width:100%;height:100%;overflow:visible}`;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Where an avatar goes against its anchor's box: { x, y } is its middle.
//   v: { size, anchor: { w, fx, xedge?, dx?, edge, dy } }   r: { left, top, width, bottom }
// Across, it is the same share of the element's width along it (fx), or, for
// one beside the element, the same distance from its nearer side (xedge, dx).
export function placeOn(v, r) {
  const was = v.anchor.w || r.width;
  const k = clamp(r.width / was, 0.5, 1);
  const an = v.anchor;
  return {
    size: v.size * k,
    x: an.xedge === 'left' ? r.left + an.dx * k : an.xedge === 'right' ? r.left + r.width + an.dx * k : r.left + an.fx * r.width,
    y: v.anchor.edge === 'bottom' ? r.bottom + v.anchor.dy * k : r.top + v.anchor.dy * k,
  };
}

// The breakpoint a window width falls in.
export function breakpointFor(width, list = BREAKPOINTS) {
  const byMin = [...list].sort((p, q) => q.min - p.min);
  return byMin.find((b) => width >= b.min) || byMin[byMin.length - 1];
}

// An avatar's placement at a breakpoint: its own there, else the nearest
// wider one it was placed at, else the nearest narrower. A placement is
// { size, layer, hidden, anchor }; the avatar's own fields are the one for
// breakpoint a.bp, and a.at holds the others by name.
export function variantAt(a, name, list = BREAKPOINTS) {
  if (!a.bp) return a;
  const own = (n) => (n === a.bp ? a : a.at?.[n]);
  const order = [...list].sort((p, q) => q.min - p.min).map((b) => b.name);
  const i = order.indexOf(name);
  if (i < 0) return a;
  if (own(name)) return own(name);
  for (let j = i - 1; j >= 0; j--) if (own(order[j])) return own(order[j]);
  for (let j = i + 1; j < order.length; j++) if (own(order[j])) return own(order[j]);
  return a;
}

// A clip-path for an avatar whose box is `box` ({ x, y, size }: its top left
// and size): only what is inside `allow` ({ x0, x1, y0, y1 }, any may be
// missing), and none of what is inside `hole` ({ x, y, w, h, radius }: the
// element it is behind). All in the same coordinates. '' when nothing is cut.
export const CLIPPED_AWAY = 'inset(50%)';
export function clipFor(box, allow, hole) {
  if (!allow && !hole) return '';
  const B = 1e5;
  const n = (v) => Math.round(v * 10) / 10;
  const ax0 = Math.max(-B, (allow?.x0 ?? -B) - box.x), ax1 = Math.min(B, (allow?.x1 ?? B) - box.x);
  const ay0 = Math.max(-B, (allow?.y0 ?? -B) - box.y), ay1 = Math.min(B, (allow?.y1 ?? B) - box.y);
  if (ax1 <= Math.max(ax0, 0) || ay1 <= Math.max(ay0, 0) || ax0 >= box.size || ay0 >= box.size) return CLIPPED_AWAY;
  let d = `M${n(ax0)} ${n(ay0)}H${n(ax1)}V${n(ay1)}H${n(ax0)}Z`;
  if (hole) {
    const hx0 = hole.x - box.x, hy0 = hole.y - box.y;
    const x0 = Math.max(hx0, ax0), x1 = Math.min(hx0 + hole.w, ax1);
    const y0 = Math.max(hy0, ay0), y1 = Math.min(hy0 + hole.h, ay1);
    if (x1 > x0 && y1 > y0) {
      // Where the allowed area cuts through the element, its corners are square.
      const whole = x0 === hx0 && x1 === hx0 + hole.w && y0 === hy0 && y1 === hy0 + hole.h;
      const r = whole ? Math.min(hole.radius || 0, (x1 - x0) / 2, (y1 - y0) / 2) : 0;
      d += r > 0
        ? `M${n(x0 + r)} ${n(y0)}H${n(x1 - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x1)} ${n(y0 + r)}V${n(y1 - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x1 - r)} ${n(y1)}H${n(x0 + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x0)} ${n(y1 - r)}V${n(y0 + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x0 + r)} ${n(y0)}Z`
        : `M${n(x0)} ${n(y0)}H${n(x1)}V${n(y1)}H${n(x0)}Z`;
    }
  }
  return `path(evenodd, "${d}")`;
}

// Every element an anchor names. Looping carousels copy their cards (and
// any data-nod-anchor with them), so a card can be on the page more than
// once; the first is the one found as captured.
function findAnchors(anchor) {
  if (!anchor || anchor.selector === 'body') return [document.documentElement];
  if (anchor.name) {
    const named = document.querySelectorAll(`[data-nod-anchor="${window.CSS?.escape ? window.CSS.escape(anchor.name) : anchor.name}"]`);
    if (named.length) return [...named];
  }
  try {
    const el = document.querySelector(anchor.selector);
    return el ? [el] : [];
  } catch {
    return [];
  }
}
// Copies of an element beside it: same tag, classes and text.
function copiesOf(el) {
  const text = el.textContent.trim();
  return [...(el.parentElement?.children || [])].filter((c) => c !== el && c.localName === el.localName && c.className === el.className && c.textContent.trim() === text);
}

// Whether an element cuts off what it holds along an axis ('x' or 'y'): it
// clips, and what is in it reaches past its box as drawn. A panel the
// visitor scrolls counts as soon as it has more than it shows; one that
// hides its overflow only where its contents really stick out, as a
// carousel's track does, and not where they are only laid out bigger than
// they are drawn (a mock-up scaled down to fit, say).
// Returns the sides it cuts off along the axis ({ lo, hi }: left/top and
// right/bottom), or null.
function cutsOff(el, axis, inner = null) {
  const cs = getComputedStyle(el);
  const ov = axis === 'x' ? cs.overflowX : cs.overflowY;
  if (ov === 'visible') return null;
  const more = axis === 'x' ? el.scrollWidth > el.clientWidth + 1 : el.scrollHeight > el.clientHeight + 1;
  if (!more) return null;
  if (ov === 'auto' || ov === 'scroll') return { lo: true, hi: true };
  const r = el.getBoundingClientRect();
  // As drawn: inside something scaled, its box is scaled too.
  const k = axis === 'x' ? (el.offsetWidth ? r.width / el.offsetWidth : 1) : (el.offsetHeight ? r.height / el.offsetHeight : 1);
  const lo = axis === 'x' ? r.left + el.clientLeft * k : r.top + el.clientTop * k;
  const hi = lo + (axis === 'x' ? el.clientWidth : el.clientHeight) * k;
  // What sticks out cuts off \`inner\` only if \`inner\` is in it: a carousel's card
  // rides its track, but a message box below a chat that runs over does not.
  // And only on the side it sticks out from.
  const sides = { lo: false, hi: false };
  const look = (q) => {
    if (inner && !q.contains(inner)) return;
    const b = q.getBoundingClientRect();
    if (!b.width || !b.height) return;
    if ((axis === 'x' ? b.left : b.top) < lo - 1) sides.lo = true;
    if ((axis === 'x' ? b.right : b.bottom) > hi + 1) sides.hi = true;
  };
  for (const c of el.children) {
    look(c);
    for (const g of c.children) look(g);
  }
  return sides.lo || sides.hi ? sides : null;
}
// What cuts an element off: ancestors that clip and hold more than they
// show, along the axis that overflows (a carousel's sides, not its top, so
// an avatar can still peek over a card).
function clippersOf(el) {
  const out = [];
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const x = cutsOff(p, 'x', el);
    const y = cutsOff(p, 'y', el);
    if (x || y) out.push({ el: p, x: Boolean(x), y: Boolean(y), x0: x?.lo, x1: x?.hi, y0: y?.lo, y1: y?.hi });
  }
  return out;
}

export function mountPageAvatars(placement, { interactive = true, zIndex = 40, onPoke, studio = false } = {}) {
  if (!paperAvailable() || (window.__nodHideBaked && !studio)) return { destroy() {}, layout() {} };
  if (!document.getElementById(STYLE_ID)) {
    const style = Object.assign(document.createElement('style'), { id: STYLE_ID, textContent: STYLE });
    document.head.append(style);
  }
  const breakpoints = placement.breakpoints?.length ? placement.breakpoints : BREAKPOINTS;
  // A layer at the top left of the document that every avatar is placed in.
  const layer = document.createElement('div');
  layer.className = 'nod-page-avatars';
  layer.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;';
  document.body.append(layer);

  const lives = placement.avatars.map((a) => {
    const node = document.createElement('div');
    node.className = 'nod-page-avatar';
    node.dataset.avatar = a.id;
    node.style.display = 'none';
    layer.append(node);
    const avatar = createAvatar(node, { character: a.character, color: a.color, state: 'idle' }, { animated: false, pending: interactive && !ticker.reduced });
    const held = { ...restPose(), ...a.pose };
    avatar.still(held);
    return { a, node, avatar, held, v: a, el: null, els: [], clips: [], box: null, hidden: true, near: false, drawn: 'none', started: !interactive || ticker.reduced, arriving: false, wait: 0 };
  });

  // Set up further down only when the avatars answer the pointer.
  let life = null, move = null, leave = null, down = null;

  // Focus points, each pinned to an element like an avatar: an avatar with
  // lookAt looks from where it is to where its point is, at every width.
  //   { id, bp, anchor: { name, selector, fx, fy }, at: { [breakpoint]: { anchor } } }
  const foci = new Map((placement.foci || []).map((f) => [f.id, { f, v: f, el: null }]));

  // Anchors near the screen are followed every frame; the rest wait.
  const root = document.documentElement;
  const nearby = new Set();
  let watching = new Set();
  const near = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) nearby.add(e.target);
      else nearby.delete(e.target);
    }
    for (const l of lives) if (l.els.length && l.el !== root) l.near = l.els.some((x) => nearby.has(x));
    wake();
  }, { root: document, rootMargin: '300px' }) : null;

  // Which element each avatar is pinned to at this width, and what clips it.
  function layout() {
    const bp = breakpointFor(root.clientWidth, breakpoints).name;
    const watch = new Set();
    for (const l of lives) {
      l.v = variantAt(l.a, bp, breakpoints);
      const found = l.v.hidden ? [] : findAnchors(l.v.anchor);
      const el = found[0] || null;
      l.el = el;
      l.clips = el && el !== root ? clippersOf(el) : [];
      // In a carousel, the copies of its card too: it rides whichever is in view.
      l.els = el && el !== root && l.clips.length ? [...new Set([...found, ...copiesOf(el)])] : found;
      if (el && el !== root && near) {
        for (const x of l.els) watch.add(x);
        l.near = l.els.some((x) => nearby.has(x));
      } else l.near = Boolean(el);
      if (l.drawn !== 'none') l.drawn = '';
    }
    // Watched once each; what is no longer an anchor is let go.
    for (const x of watching) if (!watch.has(x)) {
      near.unobserve(x);
      nearby.delete(x);
    }
    for (const x of watch) if (!watching.has(x)) near.observe(x);
    watching = watch;
    for (const fo of foci.values()) {
      fo.v = variantAt(fo.f, bp, breakpoints);
      const found = findAnchors(fo.v.anchor);
      fo.el = found.find((x) => x === root || x.getBoundingClientRect().width > 0) || found[0] || null;
    }
    frame();
  }

  // Puts each avatar where its anchor is now.
  function frame() {
    const o = layer.getBoundingClientRect();
    let starting = 0;
    for (const l of lives) {
      let allow = null;
      let el = l.el;
      for (const c of l.clips) {
        const cr = c.el.getBoundingClientRect();
        allow ||= {};
        if (c.x0) allow.x0 = Math.max(allow.x0 ?? -Infinity, cr.left);
        if (c.x1) allow.x1 = Math.min(allow.x1 ?? Infinity, cr.right);
        if (c.y0) allow.y0 = Math.max(allow.y0 ?? -Infinity, cr.top);
        if (c.y1) allow.y1 = Math.min(allow.y1 ?? Infinity, cr.bottom);
      }
      let r = !el || !l.near ? null : el === root
        ? { left: -window.scrollX, top: -window.scrollY, width: root.clientWidth, height: root.scrollHeight, bottom: root.scrollHeight - window.scrollY }
        : el.getBoundingClientRect();
      // The copy of its card that shows most, where a carousel has copies.
      if (r && l.els.length > 1) {
        const x0 = Math.max(allow?.x0 ?? -Infinity, 0), x1 = Math.min(allow?.x1 ?? Infinity, root.clientWidth);
        const shown = (q) => Math.max(0, Math.min(q.right, x1) - Math.max(q.left, x0));
        let best = shown(r);
        for (const x of l.els) {
          if (x === el || !nearby.has(x)) continue;
          const q = x.getBoundingClientRect();
          if (shown(q) > best) [best, r, el] = [shown(q), q, x];
        }
      }
      if (!r || (r.width === 0 && r.height === 0)) {
        if (l.drawn !== 'none') l.node.style.display = 'none';
        l.drawn = 'none';
        l.hidden = true;
        continue;
      }
      const p = placeOn(l.v, r);
      const box = { x: p.x - p.size / 2, y: p.y - p.size / 2, size: p.size };
      const behind = l.v.layer === 'back' && el !== root;
      const hole = behind ? { x: r.left, y: r.top, w: r.width, h: r.height, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 } : null;
      const clip = clipFor(box, allow, hole);
      l.box = { size: p.size, x: p.x - o.left, y: p.y - o.top };
      l.hidden = clip === CLIPPED_AWAY;
      if (!l.started && !l.hidden && p.y - p.size / 2 < window.innerHeight * 0.88 && p.y + p.size / 2 > window.innerHeight * 0.05) {
        l.started = true;
        l.arriving = true;
        l.wait = 0.15 + starting++ * 0.18;
      }
      // Looking at its focus point from where it is now.
      const fo = l.a.lookAt && foci.get(l.a.lookAt);
      // A focus point on something that comes and goes (a message in a demo
      // that plays) is looked for again, now and then, until it is there.
      if (fo && (!fo.el || !fo.el.isConnected) && performance.now() - (fo.sought || 0) > 400) {
        fo.sought = performance.now();
        const found = findAnchors(fo.v.anchor);
        fo.el = found.find((x) => x === root || x.getBoundingClientRect().width > 0) || null;
      }
      if (fo?.el && !l.hidden) {
        const q = fo.el === root ? { left: -window.scrollX, top: -window.scrollY, width: root.clientWidth, height: root.scrollHeight } : fo.el.getBoundingClientRect();
        const t = { x: q.left + (fo.v.anchor.fx ?? 0.5) * q.width, y: q.top + (fo.v.anchor.fy ?? 0.5) * q.height };
        const look = aim({ x: p.x, y: p.y, size: p.size }, t, l.a.turnToward ?? 0.5);
        const sig = `${look.eyeX.toFixed(3)}|${look.eyeY.toFixed(3)}`;
        if (sig !== l.lookSig) {
          l.lookSig = sig;
          Object.assign(l.held, look);
          // Alive, it is redrawn from its held pose every frame; held still, now.
          if (!life && l.drawn !== 'none') l.avatar.still(l.held);
        }
      }
      const key = `${l.box.x.toFixed(1)}|${l.box.y.toFixed(1)}|${p.size.toFixed(1)}|${clip}|${behind}`;
      if (key === l.drawn) continue;
      const appearing = l.drawn === 'none';
      l.drawn = key;
      Object.assign(l.node.style, {
        display: 'block',
        left: `${l.box.x - p.size / 2}px`,
        top: `${l.box.y - p.size / 2}px`,
        width: `${p.size}px`,
        height: `${p.size}px`,
        clipPath: clip,
        zIndex: String(behind ? 0 : zIndex),
      });
      // Drawn at once at its new size, not only on the next tick.
      if (appearing) l.avatar.still(l.held);
    }
  }

  // Every frame while an anchor that can move is near the screen.
  let raf = 0;
  const loop = () => {
    raf = 0;
    frame();
    if (lives.some((l) => l.el && l.near && l.el !== root)) raf = requestAnimationFrame(loop);
  };
  function wake() {
    if (!raf) raf = requestAnimationFrame(loop);
  }

  layout();
  wake();
  let queued = 0;
  const relayout = () => {
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      layout();
      wake();
    });
  };
  window.addEventListener('resize', relayout);
  window.addEventListener('load', relayout);
  document.fonts?.ready.then(relayout);
  const sizes = 'ResizeObserver' in window ? new ResizeObserver(relayout) : null;
  sizes?.observe(document.body);
  // Late content can bring anchors or carousels: look again now and then.
  const every = setInterval(relayout, 2000);

  if (!interactive) {
    return { layout: relayout, destroy: () => teardown() };
  }

  // The pointer, in the layer's coordinates.
  let pointer = null;
  const toLayer = (e) => {
    const o = layer.getBoundingClientRect();
    return { x: e.clientX - o.left, y: e.clientY - o.top };
  };
  move = (e) => {
    if (e.pointerType === 'touch') return;
    pointer = { ...toLayer(e), at: performance.now() };
  };
  leave = () => (pointer = null);
  // Avatars let clicks through to the page; a tap on one's middle still pokes it.
  down = (e) => {
    const p = toLayer(e);
    for (const l of lives) {
      if (l.hidden || !l.box) continue;
      if (Math.hypot(p.x - l.box.x, p.y - l.box.y) < l.box.size * 0.32) {
        poke(l);
        onPoke?.(l.a);
      }
    }
  };
  window.addEventListener('pointermove', move, { passive: true });
  document.addEventListener('pointerleave', leave);
  document.addEventListener('pointerdown', down, { passive: true });

  life = bringToLife(lives, { pointer: () => pointer, centre: (l) => l.box || { x: 0, y: 0, size: 1 }, calm: 0.5 });
  ticker.add(life);

  function teardown() {
    if (life) ticker.remove(life);
    cancelAnimationFrame(raf);
    cancelAnimationFrame(queued);
    clearInterval(every);
    window.removeEventListener('resize', relayout);
    window.removeEventListener('load', relayout);
    window.removeEventListener('pointermove', move);
    document.removeEventListener('pointerleave', leave);
    document.removeEventListener('pointerdown', down);
    near?.disconnect();
    sizes?.disconnect();
    lives.forEach((l) => l.avatar.destroy());
    layer.remove();
  }
  return { layout: relayout, destroy: teardown };
}
