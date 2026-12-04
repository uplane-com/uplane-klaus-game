import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../util/rng';
import type { Wall } from '../world/layout';

/**
 * Christmas decorations, built only in the Christmas season (config/season):
 * a tree in the lobby whose pile of presents grows with the tasks finished
 * today, twinkling string lights along the walls, and hats for the people.
 * Everything is instanced or merged: a handful of draw calls in total.
 */

export const BULB_COLORS = ['#ff4040', '#ffc93a', '#3ddc6f', '#4f9dff', '#ff8a2a', '#fff1d0'];
const WRAPS = [
  { paper: '#d62f3a', ribbon: '#f4c542' },
  { paper: '#1f8a4c', ribbon: '#f4c542' },
  { paper: '#f4f1e8', ribbon: '#d62f3a' },
  { paper: '#2f6fde', ribbon: '#f4f1e8' },
  { paper: '#f2b632', ribbon: '#d62f3a' },
  { paper: '#8e44ad', ribbon: '#f4c542' },
];
/** The camera looks from the south-west: presents fill up from the side you can see. */
const FRONT_ANGLE = Math.atan2(0.866, -0.5);

/** One flat vertex colour on a geometry, so differently coloured parts merge into one mesh. */
export function paint(geo: THREE.BufferGeometry, color: string) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color);
  const arr = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < arr.length; i += 3) c.toArray(arr, i);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

export function merge(parts: THREE.BufferGeometry[]) {
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
}

// ---------------------------------------------------------------------------
// Bulbs

interface BulbDef {
  pos: THREE.Vector3;
  color: THREE.Color;
  /** Halo diameter in world units. */
  halo: number;
  /** Draw the bulb itself (false: halo only, e.g. around the star). */
  bulb?: boolean;
}

/**
 * Twinkling bulbs: small glowing spheres (one instanced mesh) plus soft
 * additive halos (one Points draw call) that grow stronger after dark.
 */
class Bulbs {
  readonly group = new THREE.Group();
  private readonly mesh: THREE.InstancedMesh;
  private readonly tint: Float32Array;
  private readonly geo = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly phase: Float32Array;
  private readonly speed: Float32Array;
  private readonly tmp = new THREE.Color();
  private night = 0;
  private time = 0;
  private timer = 0;

  constructor(
    private readonly defs: BulbDef[],
    radius: number,
    seed: string,
  ) {
    const rng = new Rng(seed);
    const n = defs.length;
    this.phase = Float32Array.from(defs, () => rng.float(0, Math.PI * 2));
    this.speed = Float32Array.from(defs, () => rng.float(1.2, 3.2));

    this.mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(radius, 0), new THREE.MeshBasicMaterial({ toneMapped: false }), Math.max(1, n));
    const m = new THREE.Matrix4();
    defs.forEach((d, i) => {
      m.makeScale(d.bulb === false ? 0 : 1, d.bulb === false ? 0 : 1, d.bulb === false ? 0 : 1).setPosition(d.pos);
      this.mesh.setMatrixAt(i, m);
      this.mesh.setColorAt(i, d.color);
    });
    this.mesh.count = n;
    this.mesh.computeBoundingSphere();
    this.group.add(this.mesh);

    const pos = new Float32Array(n * 3);
    const size = new Float32Array(n);
    this.tint = new Float32Array(n * 3);
    defs.forEach((d, i) => {
      d.pos.toArray(pos, i * 3);
      size[i] = d.halo;
      d.color.toArray(this.tint, i * 3);
    });
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
    this.geo.setAttribute('tint', new THREE.BufferAttribute(this.tint, 3).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uPxPerUnit: { value: 10 }, uGlow: { value: 0.3 } },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute vec3 tint;
        uniform float uPxPerUnit;
        varying vec3 vTint;
        void main() {
          vTint = tint;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * uPxPerUnit;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uGlow;
        varying vec3 vTint;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r > 1.0) discard;
          float a = (1.0 - r) * (1.0 - r) * uGlow;
          gl_FragColor = vec4(vTint, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const halos = new THREE.Points(this.geo, this.material);
    halos.frustumCulled = false;
    halos.renderOrder = 5;
    this.group.add(halos);
    for (const o of this.group.children) o.userData.light = true;
  }

  get count() {
    return this.defs.length;
  }

  setNight(k: number) {
    this.night = k;
    this.material.uniforms.uGlow.value = 0.35 + k * 0.75;
  }

  update(dt: number, pxPerUnit: number) {
    this.time += dt;
    this.material.uniforms.uPxPerUnit.value = pxPerUnit;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.08;
    const boost = 1 + this.night * 0.6;
    for (let i = 0; i < this.defs.length; i++) {
      const w = 0.5 + 0.5 * Math.sin(this.time * this.speed[i] + this.phase[i]);
      const b = 0.45 + 0.55 * w * w;
      this.tmp.copy(this.defs[i].color).multiplyScalar(b * boost);
      this.mesh.setColorAt(i, this.tmp);
      this.tmp.copy(this.defs[i].color).multiplyScalar(b);
      this.tmp.toArray(this.tint, i * 3);
    }
    this.mesh.instanceColor!.needsUpdate = true;
    this.geo.attributes.tint.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// Tree

/** Tiers of the tree: radius, height, base height. */
const TIERS = [
  [1.45, 1.45, 0.42],
  [1.15, 1.3, 1.08],
  [0.86, 1.1, 1.7],
  [0.56, 0.9, 2.28],
] as const;
const TREE_TOP = TIERS[3][2] + TIERS[3][1];
const MAX_PRESENTS = 56;
/**
 * Agents finish roughly 4,000–5,000 tasks on a normal day, so one present
 * stands for this many: the pile fills up over the day, not by breakfast.
 */
const TASKS_PER_PRESENT = 100;

/** Outer radius of the tree's needles at a height (0 outside the tiers). */
function treeRadius(y: number) {
  let r = 0;
  for (const [tr, h, base] of TIERS) if (y >= base && y <= base + h) r = Math.max(r, tr * (1 - (y - base) / h));
  return r;
}

interface PresentSlot {
  x: number;
  z: number;
  y: number;
  w: number;
  d: number;
  h: number;
  rot: number;
  wrap: (typeof WRAPS)[number];
}

export class ChristmasTree {
  readonly group = new THREE.Group();
  private readonly lights: Bulbs;
  private readonly star: THREE.Mesh;
  private readonly presents: THREE.InstancedMesh;
  private readonly ribbons: THREE.InstancedMesh;
  private readonly slots: PresentSlot[];
  private shown = 0;
  private pop = -1;
  private popT = 0;
  private time = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();

  constructor(x: number, z: number) {
    const rng = new Rng('xmas-tree');
    this.group.position.set(x, 0, z);

    // Needles, trunk, stand and a tree skirt: one merged mesh.
    const parts: THREE.BufferGeometry[] = [
      paint(new THREE.CylinderGeometry(1.75, 1.8, 0.04, 28).translate(0, 0.02, 0), '#b8212e'),
      paint(new THREE.TorusGeometry(1.76, 0.05, 5, 28).rotateX(Math.PI / 2).translate(0, 0.04, 0), '#f4f1e8'),
      paint(new THREE.CylinderGeometry(0.42, 0.34, 0.3, 12).translate(0, 0.15, 0), '#8a2b2b'),
      paint(new THREE.CylinderGeometry(0.15, 0.18, 0.6, 8).translate(0, 0.4, 0), '#6b4a2f'),
    ];
    TIERS.forEach(([r, h, base], i) => parts.push(paint(new THREE.ConeGeometry(r, h, 10, 1).translate(0, base + h / 2, 0), i % 2 ? '#2a7448' : '#2f8150')));
    const tree = new THREE.Mesh(merge(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }));
    tree.castShadow = tree.receiveShadow = true;
    this.group.add(tree);

    // Baubles hanging along the lower edge of each tier.
    const baubleColors = ['#d62f3a', '#f4c542', '#e8ecf2', '#2f6fde', '#d62f3a', '#f4c542'];
    const baubles: { p: THREE.Vector3; c: string }[] = [];
    TIERS.forEach(([r, h, base], tier) => {
      const n = Math.round(r * 7);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + tier * 0.7 + rng.float(-0.15, 0.15);
        const y = base + rng.float(0.06, 0.22) * h;
        const rr = r * (1 - (y - base) / h) + 0.03;
        baubles.push({ p: new THREE.Vector3(Math.cos(a) * rr, y - 0.06, Math.sin(a) * rr), c: baubleColors[(i + tier) % baubleColors.length] });
      }
    });
    const baubleMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.095, 1), new THREE.MeshStandardMaterial({ roughness: 0.2, metalness: 0.55 }), baubles.length);
    baubles.forEach((b, i) => {
      baubleMesh.setMatrixAt(i, this.m.makeTranslation(b.p.x, b.p.y, b.p.z));
      baubleMesh.setColorAt(i, new THREE.Color(b.c));
    });
    baubleMesh.castShadow = true;
    this.group.add(baubleMesh);

    // A string of lights spiralling up the tree, and a glowing star on top.
    const defs: BulbDef[] = [];
    const turns = 5.5;
    const count = 90;
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const y = 0.5 + t * (TREE_TOP - 0.75);
      const r = treeRadius(y) + 0.05;
      if (r <= 0.05) continue;
      const a = t * turns * Math.PI * 2;
      defs.push({ pos: new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r), color: new THREE.Color(BULB_COLORS[i % BULB_COLORS.length]), halo: 0.42 });
    }
    defs.push({ pos: new THREE.Vector3(0, TREE_TOP + 0.22, 0), color: new THREE.Color('#ffd76a'), halo: 1.6, bulb: false });
    this.lights = new Bulbs(defs, 0.045, 'xmas-tree-lights');
    this.group.add(this.lights.group);

    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + (i / 10) * Math.PI * 2;
      const r = i % 2 ? 0.12 : 0.28;
      if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const starGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.02, bevelSegments: 1 });
    starGeo.center();
    this.star = new THREE.Mesh(starGeo, new THREE.MeshBasicMaterial({ color: '#ffd23f', toneMapped: false }));
    this.star.position.set(0, TREE_TOP + 0.22, 0);
    this.star.userData.light = true;
    this.group.add(this.star);

    // Presents: a pile that fills up from the front, then a second layer on top.
    this.slots = presentSlots(rng);
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    this.presents = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.55 }), MAX_PRESENTS);
    const bowL = new THREE.BoxGeometry(0.34, 0.16, 0.12).rotateZ(0.5).translate(-0.13, 1.06, 0);
    const bowR = new THREE.BoxGeometry(0.34, 0.16, 0.12).rotateZ(-0.5).translate(0.13, 1.06, 0);
    const ribbonGeo = merge([new THREE.BoxGeometry(1.03, 1.03, 0.16).translate(0, 0.5, 0), new THREE.BoxGeometry(0.16, 1.03, 1.03).translate(0, 0.5, 0), bowL, bowR]);
    this.ribbons = new THREE.InstancedMesh(ribbonGeo, new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.25 }), MAX_PRESENTS);
    this.slots.forEach((s, i) => {
      this.presents.setColorAt(i, new THREE.Color(s.wrap.paper));
      this.ribbons.setColorAt(i, new THREE.Color(s.wrap.ribbon));
      this.placePresent(i, 1);
    });
    for (const mesh of [this.presents, this.ribbons]) {
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.count = 0;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
  }

  private placePresent(i: number, scale: number) {
    const s = this.slots[i];
    this.q.setFromAxisAngle(this.v.set(0, 1, 0), s.rot);
    this.m.compose(this.v.set(s.x, s.y, s.z), this.q, this.s.set(s.w * scale, s.h * scale, s.d * scale));
    this.presents.setMatrixAt(i, this.m);
    this.ribbons.setMatrixAt(i, this.m);
    this.presents.instanceMatrix.needsUpdate = true;
    this.ribbons.instanceMatrix.needsUpdate = true;
  }

  /** Tasks finished today: one present per TASKS_PER_PRESENT under the tree. */
  setTasksDone(count: number) {
    this.setPresents(Math.floor(count / TASKS_PER_PRESENT));
  }

  /** Number of presents under the tree. The newest pops in. */
  setPresents(n: number) {
    const next = Math.min(MAX_PRESENTS, Math.max(0, n));
    if (next === this.shown) return;
    if (next > this.shown) {
      if (this.pop >= 0) this.placePresent(this.pop, 1);
      this.pop = next - 1;
      this.popT = 0;
      this.placePresent(this.pop, 0.01);
    } else this.pop = -1;
    this.shown = next;
    this.presents.count = this.ribbons.count = next;
  }

  setNight(k: number) {
    this.lights.setNight(k);
  }

  update(dt: number, pxPerUnit: number) {
    this.time += dt;
    this.lights.update(dt, pxPerUnit);
    this.star.rotation.y = this.time * 0.6;
    if (this.pop >= 0) {
      this.popT += dt / 0.5;
      const k = Math.min(1, this.popT);
      this.placePresent(this.pop, k >= 1 ? 1 : Math.max(0.01, 1 + Math.sin(k * Math.PI) * 0.35 - (1 - k) * (1 - k)));
      if (k >= 1) this.pop = -1;
    }
  }
}

function presentSlots(rng: Rng): PresentSlot[] {
  const front = (a: number) => Math.abs(Math.atan2(Math.sin(a - FRONT_ANGLE), Math.cos(a - FRONT_ANGLE)));
  const ring = (n: number, radius: number, jitter: number, arc = Math.PI * 2) => {
    const out: PresentSlot[] = [];
    for (let i = 0; i < n; i++) {
      const a = FRONT_ANGLE - arc / 2 + ((i + 0.5) / n) * arc + rng.float(-0.08, 0.08);
      const r = radius + rng.float(-jitter, jitter);
      const w = rng.float(0.34, 0.6);
      out.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, y: 0.04, w, d: w * rng.float(0.75, 1.15), h: rng.float(0.24, 0.48), rot: rng.float(0, Math.PI), wrap: rng.pick(WRAPS) });
    }
    return out.sort((p, q) => front(Math.atan2(p.z, p.x)) - front(Math.atan2(q.z, q.x)));
  };
  const outer = ring(16, 1.62, 0.1);
  // A smaller present on top of each one in the first ring.
  const stacked = outer.map((p) => {
    const w = Math.min(p.w, p.d) * rng.float(0.6, 0.8);
    return { ...p, y: p.y + p.h, w, d: w * rng.float(0.8, 1.1), h: rng.float(0.16, 0.3), rot: p.rot + rng.float(-0.6, 0.6), wrap: rng.pick(WRAPS) };
  });
  const inner = ring(14, 1.15, 0.06).map((p) => ({ ...p, h: Math.min(p.h, 0.36) }));
  const apron = ring(10, 2.0, 0.05, Math.PI * 0.9);
  return [...outer, ...stacked, ...inner, ...apron].slice(0, MAX_PRESENTS);
}

// ---------------------------------------------------------------------------
// String lights

/** Bulbs along the top of the walls, hanging in swags between hooks. */
export class StringLights {
  readonly group = new THREE.Group();
  private readonly bulbs: Bulbs;

  constructor(walls: Wall[]) {
    const defs: BulbDef[] = [];
    const wire: number[] = [];
    const spacing = 0.6;
    const swag = 2.4;
    let k = 0;
    for (const w of walls) {
      const horizontal = w.w >= w.d;
      const len = horizontal ? w.w : w.d;
      if (len < 1.5) continue;
      const swags = Math.max(1, Math.round(len / swag));
      const n = Math.max(3, Math.round(len / spacing));
      let prev: THREE.Vector3 | null = null;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const along = -len / 2 + t * len;
        const sag = Math.sin(((t * swags) % 1) * Math.PI) * 0.22;
        const p = horizontal ? new THREE.Vector3(w.x + along, w.h + 0.03 - sag, w.z) : new THREE.Vector3(w.x, w.h + 0.03 - sag, w.z + along);
        if (prev) wire.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
        prev = p;
        // Hooks (the top of each swag) stay bare; bulbs hang in between.
        if (sag > 0.02) defs.push({ pos: p.clone().setY(p.y - 0.05), color: new THREE.Color(BULB_COLORS[k++ % BULB_COLORS.length]), halo: 0.5 });
      }
    }
    this.bulbs = new Bulbs(defs, 0.065, 'xmas-string-lights');
    this.group.add(this.bulbs.group);
    const wireGeo = new THREE.BufferGeometry();
    wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
    this.group.add(new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ color: '#1f3a2a' })));
  }

  get count() {
    return this.bulbs.count;
  }

  setNight(k: number) {
    this.bulbs.setNight(k);
  }

  update(dt: number, pxPerUnit: number) {
    this.bulbs.update(dt, pxPerUnit);
  }
}

// ---------------------------------------------------------------------------
// Hats

export type Hat = 'santa' | 'elf' | 'antlers';

const hatCache = new Map<Hat, THREE.BufferGeometry>();

/**
 * Hat geometry in head-bone space (unscaled character model units, the head is
 * about 0.45 wide), with y = 0 at the top of the head. Vertex coloured.
 */
export function hatGeometry(hat: Hat): THREE.BufferGeometry {
  let g = hatCache.get(hat);
  if (g) return g;
  const tipOf = (m: THREE.Matrix4, h: number) => new THREE.Vector3(0, h, 0).applyMatrix4(m);
  if (hat === 'santa') {
    // Floppy: leaning back and to one side.
    const m = new THREE.Matrix4().makeTranslation(0, 0.02, 0).multiply(new THREE.Matrix4().makeRotationX(-0.5)).multiply(new THREE.Matrix4().makeRotationZ(0.45));
    const tip = tipOf(m, 0.4);
    g = merge([
      paint(new THREE.ConeGeometry(0.2, 0.4, 10).translate(0, 0.2, 0).applyMatrix4(m), '#d62f3a'),
      paint(new THREE.TorusGeometry(0.205, 0.06, 5, 14).rotateX(Math.PI / 2), '#f7f5f0'),
      paint(new THREE.IcosahedronGeometry(0.07, 1).translate(tip.x, tip.y, tip.z), '#f7f5f0'),
    ]);
  } else if (hat === 'elf') {
    const m = new THREE.Matrix4().makeTranslation(0, 0.02, 0).multiply(new THREE.Matrix4().makeRotationX(-0.25)).multiply(new THREE.Matrix4().makeRotationZ(-0.6));
    const tip = tipOf(m, 0.55);
    g = merge([
      paint(new THREE.ConeGeometry(0.19, 0.55, 10).translate(0, 0.275, 0).applyMatrix4(m), '#239a52'),
      paint(new THREE.TorusGeometry(0.2, 0.045, 5, 14).rotateX(Math.PI / 2), '#d62f3a'),
      paint(new THREE.IcosahedronGeometry(0.055, 0).translate(tip.x, tip.y, tip.z), '#f4c542'),
    ]);
  } else {
    const antler = '#9a6b3f';
    const parts = [paint(new THREE.TorusGeometry(0.235, 0.02, 5, 18, Math.PI).translate(0, -0.21, 0), '#3b2a20')];
    for (const side of [1, -1]) {
      const beam = new THREE.Matrix4().makeTranslation(side * 0.12, 0, 0).multiply(new THREE.Matrix4().makeRotationZ(-side * 0.35));
      parts.push(paint(new THREE.CylinderGeometry(0.022, 0.032, 0.32, 6).translate(0, 0.16, 0).applyMatrix4(beam), antler));
      for (const [at, len, tilt] of [
        [0.13, 0.14, 0.9],
        [0.24, 0.12, 0.75],
      ] as const) {
        const tine = beam
          .clone()
          .multiply(new THREE.Matrix4().makeTranslation(0, at, 0))
          .multiply(new THREE.Matrix4().makeRotationZ(-side * tilt));
        parts.push(paint(new THREE.CylinderGeometry(0.014, 0.02, len, 5).translate(0, len / 2, 0).applyMatrix4(tine), antler));
      }
      const inner = beam.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.2, 0)).multiply(new THREE.Matrix4().makeRotationZ(side * 0.7));
      parts.push(paint(new THREE.CylinderGeometry(0.012, 0.018, 0.1, 5).translate(0, 0.05, 0).applyMatrix4(inner), antler));
    }
    g = merge(parts);
  }
  hatCache.set(hat, g);
  return g;
}

/** Shared base material for hats; characters clone it so they can fade on their own. */
export const hatMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });

// ---------------------------------------------------------------------------
// Santa's beard

let beard: THREE.BufferGeometry | null = null;

/** White beard and moustache, in head-bone space like the hats. */
export function beardGeometry() {
  beard ??= merge([
    paint(new THREE.IcosahedronGeometry(0.2, 1).scale(1.1, 1, 0.55).translate(0, 0.02, 0.2), '#f7f5f0'),
    paint(new THREE.CapsuleGeometry(0.045, 0.2, 2, 6).rotateZ(Math.PI / 2).translate(0, 0.12, 0.27), '#f7f5f0'),
  ]);
  return beard;
}

// ---------------------------------------------------------------------------
// Vehicle decorations

let wreath: THREE.BufferGeometry | null = null;

/** A small wreath facing +z (about 0.33 across), with berries and a red bow. */
export function wreathGeometry() {
  if (wreath) return wreath;
  const parts = [paint(new THREE.TorusGeometry(0.24, 0.09, 6, 14), '#1f6b3a')];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    parts.push(paint(new THREE.IcosahedronGeometry(0.04, 0).translate(Math.cos(a) * 0.24, Math.sin(a) * 0.24, 0.08), '#d62f3a'));
  }
  parts.push(
    paint(new THREE.BoxGeometry(0.17, 0.11, 0.05).rotateZ(0.5).translate(-0.08, -0.25, 0.1), '#d62f3a'),
    paint(new THREE.BoxGeometry(0.17, 0.11, 0.05).rotateZ(-0.5).translate(0.08, -0.25, 0.1), '#d62f3a'),
    paint(new THREE.BoxGeometry(0.07, 0.07, 0.07).translate(0, -0.25, 0.11), '#b01f2a'),
  );
  wreath = merge(parts);
  return wreath;
}

export type CarDecor = 'tree' | 'antlers' | 'wreath';

/** Where decorations go on a car model (world units, car facing +z, origin on the ground at its centre). */
export interface CarShape {
  roofY: number;
  roofZ: number;
  /** Front edge of the roof (top of the windscreen). */
  roofFront: number;
  roofHalfWidth: number;
  /** Front bumper and the height of the grille. */
  front: number;
  noseY: number;
}

/** Decoration for one car model, vertex coloured (one draw call per car). */
export function carDecorGeometry(decor: CarDecor, s: CarShape): THREE.BufferGeometry {
  if (decor === 'tree') {
    // A Christmas tree tied to the roof, trunk to the front, flattened a little by the twine.
    const y = s.roofY + 0.3;
    const z = s.roofZ - 0.15;
    const parts = [
      paint(new THREE.ConeGeometry(0.44, 2.1, 8).rotateX(-Math.PI / 2).scale(1, 0.75, 1).translate(0, y, z), '#2a7448'),
      paint(new THREE.CylinderGeometry(0.07, 0.08, 0.32, 6).rotateX(Math.PI / 2).translate(0, y, z + 1.2), '#6b4a2f'),
    ];
    for (const at of [0.45, -0.35]) {
      const r = 0.44 * ((at + 1.05) / 2.1) + 0.015;
      parts.push(paint(new THREE.TorusGeometry(r, 0.025, 4, 12).scale(1, 0.75, 1).translate(0, y, z + at), '#e2cc96'));
    }
    return merge(parts);
  }
  if (decor === 'antlers') {
    // Plush antlers clipped into the front side windows and a red nose on the grille.
    const parts: THREE.BufferGeometry[] = [];
    for (const side of [1, -1]) {
      const base = new THREE.Matrix4()
        .makeTranslation(side * (s.roofHalfWidth - 0.04), s.roofY - 0.12, s.roofFront - 0.25)
        .multiply(new THREE.Matrix4().makeRotationZ(-side * 0.3));
      parts.push(paint(new THREE.CylinderGeometry(0.06, 0.085, 0.85, 6).translate(0, 0.42, 0).applyMatrix4(base), '#8a5a3b'));
      for (const [at, len, tilt] of [
        [0.32, 0.4, 0.95],
        [0.6, 0.32, 0.8],
      ] as const) {
        const tine = base
          .clone()
          .multiply(new THREE.Matrix4().makeTranslation(0, at, 0))
          .multiply(new THREE.Matrix4().makeRotationZ(-side * tilt));
        parts.push(paint(new THREE.CylinderGeometry(0.04, 0.055, len, 5).translate(0, len / 2, 0).applyMatrix4(tine), '#8a5a3b'));
      }
    }
    parts.push(paint(new THREE.IcosahedronGeometry(0.17, 1).translate(0, s.noseY, s.front + 0.06), '#e0242f'));
    return merge(parts);
  }
  return wreathGeometry().clone().scale(1.35, 1.35, 1.35).translate(0, s.noseY, s.front + 0.04);
}

/** Shared material for vehicle decorations. */
export const decorMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
