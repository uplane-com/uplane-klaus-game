import * as THREE from 'three';
import type { Character } from './characters';
import { merge, paint } from './xmas';

/**
 * Santa's sleigh (Christmas season, in place of the air taxi): a red and gold
 * sleigh with a sack of presents, Santa at the reins and five reindeer, Rudolph
 * with his glowing nose in the lead. Built from primitives, vertex coloured and
 * merged (a dozen draw calls). Faces +z with its origin on the ground under the
 * sleigh; the team runs ahead of it to z ≈ 6.4. While flying it leaves a trail
 * of golden sparkles.
 */

/** Where Santa sits (local). */
const SEAT = new THREE.Vector3(0, 0.62, 0.28);
/** Reindeer positions: two pairs, Rudolph in front. */
const TEAM: { x: number; z: number; rudolph?: boolean }[] = [
  { x: -0.5, z: 2.6 },
  { x: 0.5, z: 2.6 },
  { x: -0.5, z: 4.1 },
  { x: 0.5, z: 4.1 },
  { x: 0, z: 5.6, rudolph: true },
];
/** The whole rig runs from the back of the sleigh to Rudolph's nose. */
export const SLEIGH_BACK = -1.45;
export const SLEIGH_FRONT = 6.75;

const RED = '#c62832';
const GOLD = '#e8b64a';
const FUR = '#8b5a3c';
const FUR_DARK = '#6e4630';

let sleighGeo: THREE.BufferGeometry | null = null;
let deerGeo: THREE.BufferGeometry | null = null;
let legGeo: THREE.BufferGeometry | null = null;
let glowTex: THREE.Texture | null = null;

const tube = (pts: number[][], r: number, color: string, x = 0) =>
  paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([z, y]) => new THREE.Vector3(x, y, z))), 28, r, 5), color);

function buildSleigh() {
  // Side panels: the classic profile with a scrolled front and a high back.
  const shape = new THREE.Shape();
  shape.moveTo(-1.3, 0.42);
  shape.lineTo(0.95, 0.42);
  shape.quadraticCurveTo(1.5, 0.48, 1.42, 1.02);
  shape.quadraticCurveTo(1.36, 1.3, 1.1, 1.18);
  shape.lineTo(0.78, 0.88);
  shape.lineTo(-0.25, 0.82);
  shape.quadraticCurveTo(-0.95, 0.82, -1.12, 1.45);
  shape.quadraticCurveTo(-1.24, 1.66, -1.42, 1.48);
  shape.lineTo(-1.3, 0.42);
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [1, -1]) {
    const panel = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false, curveSegments: 6 }).rotateY(-Math.PI / 2).translate(side * 0.72 + (side > 0 ? 0.08 : 0), 0, 0);
    parts.push(paint(panel, RED));
    // Gold trim along the top edge and the bottom.
    parts.push(
      tube(
        [
          [1.12, 1.2],
          [0.78, 0.9],
          [-0.25, 0.84],
          [-0.9, 0.95],
          [-1.12, 1.47],
          [-1.36, 1.55],
        ],
        0.035,
        GOLD,
        side * 0.77,
      ),
    );
    parts.push(paint(new THREE.BoxGeometry(0.04, 0.07, 2.2).translate(side * 0.81, 0.52, -0.15), GOLD));
    // Runners curling up at the front, on three struts.
    parts.push(
      tube(
        [
          [-1.4, 0.07],
          [0.9, 0.07],
          [1.5, 0.22],
          [1.66, 0.6],
          [1.5, 0.86],
          [1.3, 0.72],
        ],
        0.05,
        GOLD,
        side * 0.62,
      ),
    );
    for (const z of [-0.95, -0.05, 0.8]) parts.push(paint(new THREE.CylinderGeometry(0.03, 0.03, 0.36, 5).translate(side * 0.62, 0.25, z), GOLD));
  }
  // Floor, dashboard, backrest and two velvet benches.
  parts.push(
    paint(new THREE.BoxGeometry(1.44, 0.1, 2.5).translate(0, 0.47, -0.15), '#7a1c24'),
    paint(new THREE.BoxGeometry(1.44, 0.5, 0.1).translate(0, 0.72, 1.0), RED),
    paint(new THREE.BoxGeometry(1.44, 1.0, 0.1).translate(0, 0.95, -1.28), RED),
    paint(new THREE.BoxGeometry(1.36, 0.16, 0.6).translate(0, 0.6, 0.12), '#5b1219'),
    paint(new THREE.BoxGeometry(1.36, 0.22, 0.7).translate(0, 0.62, -0.85), '#5b1219'),
  );
  // Santa's sack with a few presents peeking out.
  parts.push(
    paint(new THREE.IcosahedronGeometry(0.5, 1).scale(1.05, 1, 0.85).translate(0.12, 1.12, -0.85), '#9b6a3c'),
    paint(new THREE.ConeGeometry(0.16, 0.28, 6).translate(0.18, 1.62, -0.88), '#8a5a30'),
    paint(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 8).translate(0.18, 1.5, -0.88), '#d62f3a'),
    paint(new THREE.BoxGeometry(0.34, 0.3, 0.3).rotateY(0.4).translate(-0.42, 0.88, -0.75), '#1f8a4c'),
    paint(new THREE.BoxGeometry(0.36, 0.06, 0.06).rotateY(0.4).translate(-0.42, 1.04, -0.75), GOLD),
    paint(new THREE.BoxGeometry(0.26, 0.26, 0.26).rotateY(-0.3).translate(0.5, 0.86, -0.35), '#2f6fde'),
    paint(new THREE.BoxGeometry(0.28, 0.05, 0.05).rotateY(-0.3).translate(0.5, 1.0, -0.35), '#f4f1e8'),
  );
  return merge(parts);
}

function buildDeer() {
  const parts = [
    paint(new THREE.CapsuleGeometry(0.25, 0.72, 3, 10).rotateX(Math.PI / 2).scale(0.85, 1, 1).translate(0, 0.98, 0), FUR),
    paint(new THREE.CylinderGeometry(0.11, 0.17, 0.62, 8).rotateX(0.55).translate(0, 1.28, 0.5), FUR_DARK),
    paint(new THREE.IcosahedronGeometry(0.16, 0).scale(1, 1.2, 0.8).translate(0, 1.16, 0.55), '#ece3d4'),
    paint(new THREE.CapsuleGeometry(0.12, 0.22, 3, 8).rotateX(Math.PI / 2 + 0.3).translate(0, 1.62, 0.8), FUR),
    paint(new THREE.IcosahedronGeometry(0.095, 1).scale(1, 0.85, 1.1).translate(0, 1.55, 0.98), '#b08560'),
    paint(new THREE.IcosahedronGeometry(0.045, 0).translate(0, 1.56, 1.07), '#1b1b1b'),
    paint(new THREE.IcosahedronGeometry(0.08, 0).translate(0, 1.05, -0.6), '#f1ece4'),
    // Harness: a red belly band and collar with gold bells.
    paint(new THREE.TorusGeometry(0.255, 0.035, 5, 14).scale(0.88, 1, 1).translate(0, 0.98, 0.05), '#c62832'),
    paint(new THREE.TorusGeometry(0.155, 0.04, 5, 12).rotateX(-1.02).translate(0, 1.14, 0.42), '#c62832'),
  ];
  for (const [x, y, z] of [
    [0, 1.04, 0.52],
    [0.12, 1.1, 0.46],
    [-0.12, 1.1, 0.46],
  ]) {
    parts.push(paint(new THREE.IcosahedronGeometry(0.045, 0).translate(x, y, z), GOLD));
  }
  for (const side of [1, -1]) {
    parts.push(paint(new THREE.IcosahedronGeometry(0.025, 0).translate(side * 0.085, 1.69, 0.88), '#111111'));
    parts.push(paint(new THREE.ConeGeometry(0.045, 0.17, 5).rotateZ(-side * 1.2).translate(side * 0.15, 1.72, 0.72), FUR_DARK));
    // Antlers: a beam leaning out and back, with two tines.
    const beam = new THREE.Matrix4()
      .makeTranslation(side * 0.06, 1.73, 0.74)
      .multiply(new THREE.Matrix4().makeRotationX(-0.35))
      .multiply(new THREE.Matrix4().makeRotationZ(-side * 0.5));
    parts.push(paint(new THREE.CylinderGeometry(0.022, 0.034, 0.44, 5).translate(0, 0.22, 0).applyMatrix4(beam), '#dcc59e'));
    for (const [at, len, tilt, fwd] of [
      [0.16, 0.18, 0.9, 0.5],
      [0.3, 0.16, -0.7, 0.3],
    ] as const) {
      const tine = beam
        .clone()
        .multiply(new THREE.Matrix4().makeTranslation(0, at, 0))
        .multiply(new THREE.Matrix4().makeRotationX(fwd))
        .multiply(new THREE.Matrix4().makeRotationZ(-side * tilt));
      parts.push(paint(new THREE.CylinderGeometry(0.014, 0.022, len, 5).translate(0, len / 2, 0).applyMatrix4(tine), '#dcc59e'));
    }
  }
  return merge(parts);
}

function buildLeg() {
  return merge([
    paint(new THREE.CylinderGeometry(0.055, 0.035, 0.78, 6).translate(0, -0.39, 0), FUR_DARK),
    paint(new THREE.CylinderGeometry(0.045, 0.05, 0.08, 6).translate(0, -0.8, 0), '#2a211c'),
  ]);
}

function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 });

interface Deer {
  obj: THREE.Group;
  legs: THREE.Object3D[];
  phase: number;
}

/** Golden sparkles left behind in the air (one Points draw call). */
class Sparkles {
  readonly points: THREE.Points;
  private readonly n = 180;
  private readonly pos = new Float32Array(this.n * 3);
  private readonly vel = new Float32Array(this.n * 3);
  private readonly age = new Float32Array(this.n).fill(1);
  private readonly alpha = new Float32Array(this.n);
  private readonly size = new Float32Array(this.n);
  private readonly geo = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private next = 0;
  private acc = 0;
  private time = 0;

  constructor() {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uPxPerUnit: { value: 10 } },
      vertexShader: /* glsl */ `
        attribute float alpha;
        attribute float size;
        uniform float uPxPerUnit;
        varying float vAlpha;
        void main() {
          vAlpha = alpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = alpha <= 0.0 ? 0.0 : max(2.0, size * uPxPerUnit);
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() {
          vec2 d = abs(gl_PointCoord - 0.5) * 2.0;
          // A soft dot with a little four-pointed glint.
          float a = max(1.0 - length(d), 0.0);
          a = a * a + max(0.0, 1.0 - d.x * 6.0) * max(0.0, 1.0 - d.y) * 0.6 + max(0.0, 1.0 - d.y * 6.0) * max(0.0, 1.0 - d.x) * 0.6;
          gl_FragColor = vec4(vec3(1.0, 0.86, 0.45) * vAlpha * a, 1.0);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }

  update(dt: number, pxPerUnit: number, emitAt: THREE.Vector3 | null) {
    this.time += dt;
    if (emitAt) {
      this.acc += dt * 70;
      while (this.acc > 1) {
        this.acc -= 1;
        const i = this.next;
        this.next = (this.next + 1) % this.n;
        this.pos[i * 3] = emitAt.x + (Math.random() - 0.5) * 0.8;
        this.pos[i * 3 + 1] = emitAt.y + (Math.random() - 0.5) * 0.4;
        this.pos[i * 3 + 2] = emitAt.z + (Math.random() - 0.5) * 0.8;
        this.vel[i * 3] = (Math.random() - 0.5) * 0.4;
        this.vel[i * 3 + 1] = -0.4 - Math.random() * 0.5;
        this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.4;
        this.age[i] = 0;
        this.size[i] = 0.25 + Math.random() * 0.3;
      }
    }
    let alive = false;
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= 1) {
        this.alpha[i] = 0;
        continue;
      }
      alive = true;
      this.age[i] += dt / 1.4;
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
      const twinkle = 0.6 + 0.4 * Math.sin(this.time * 18 + i * 1.7);
      this.alpha[i] = Math.max(0, 1 - this.age[i]) * twinkle;
    }
    this.points.visible = alive;
    if (!alive) return;
    this.material.uniforms.uPxPerUnit.value = pxPerUnit;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.alpha.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
  }

  get done() {
    return !this.points.visible;
  }

  dispose() {
    this.points.removeFromParent();
    this.geo.dispose();
    this.material.dispose();
  }
}

export type SleighMotion = 'stand' | 'trot' | 'fly';

export class SleighRig {
  /** Position and heading (yaw), pitched with rotation.x (order YXZ). */
  readonly root = new THREE.Group();
  private readonly deer: Deer[] = [];
  private readonly glow: THREE.Sprite;
  private readonly sparkles = new Sparkles();
  private readonly trailFrom = new THREE.Vector3(0, 0.3, -1.4);
  private readonly emit = new THREE.Vector3();
  private readonly ownMaterials: THREE.Material[] = [];
  private fly = 0;
  private trot = 0;
  private stride = 0;
  private time = 0;
  wave = false;

  constructor(
    scene: THREE.Scene,
    readonly santa: Character | null,
  ) {
    sleighGeo ??= buildSleigh();
    deerGeo ??= buildDeer();
    legGeo ??= buildLeg();
    this.root.rotation.order = 'YXZ';

    const sleigh = new THREE.Mesh(sleighGeo, material);
    sleigh.castShadow = true;
    this.root.add(sleigh);

    for (const t of TEAM) {
      const obj = new THREE.Group();
      obj.position.set(t.x, 0, t.z);
      const body = new THREE.Mesh(deerGeo, material);
      body.castShadow = true;
      obj.add(body);
      const legs: THREE.Object3D[] = [];
      for (const [x, z] of [
        [0.12, 0.38],
        [-0.12, 0.38],
        [0.12, -0.38],
        [-0.12, -0.38],
      ]) {
        const leg = new THREE.Mesh(legGeo, material);
        leg.position.set(x, 0.85, z);
        leg.castShadow = true;
        obj.add(leg);
        legs.push(leg);
      }
      this.deer.push({ obj, legs, phase: t.z * 0.9 + t.x });
      this.root.add(obj);
    }

    // Rudolph's red nose, glowing.
    const lead = this.deer[this.deer.length - 1].obj;
    const noseMat = new THREE.MeshBasicMaterial({ color: '#ff2a2a', toneMapped: false });
    const nose = new THREE.Mesh(new THREE.IcosahedronGeometry(0.07, 1), noseMat);
    nose.position.set(0, 1.56, 1.08);
    lead.add(nose);
    const glowMat = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ff3b3b', blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.85 });
    this.glow = new THREE.Sprite(glowMat);
    this.glow.scale.setScalar(0.9);
    this.glow.position.copy(nose.position);
    lead.add(this.glow);
    this.ownMaterials.push(noseMat, glowMat);

    // Reins from each reindeer's collar to Santa's hands.
    const hands = SEAT.clone().add(new THREE.Vector3(0, 0.55, 0.45));
    const reins: number[] = [];
    for (const t of TEAM) reins.push(t.x, 1.14, t.z + 0.42, hands.x + Math.sign(t.x) * 0.12, hands.y, hands.z);
    const reinGeo = new THREE.BufferGeometry();
    reinGeo.setAttribute('position', new THREE.Float32BufferAttribute(reins, 3));
    const reinMat = new THREE.LineBasicMaterial({ color: '#5a2d14' });
    this.root.add(new THREE.LineSegments(reinGeo, reinMat));
    this.ownMaterials.push(reinMat);
    nose.userData.dispose = true;
    reinGeo.userData.dispose = true;

    if (santa) {
      santa.smooth = true;
      santa.root.position.copy(SEAT);
      santa.root.rotation.set(0, 0, 0);
      santa.setOpacity(1);
      santa.play('sit', 0);
      this.root.add(santa.root);
    }
    scene.add(this.root, this.sparkles.points);
  }

  /** Called every frame with the motion the team should show and whether sparkles trail behind. */
  update(dt: number, motion: SleighMotion, speed: number, pxPerUnit: number) {
    this.time += dt;
    const k = 1 - Math.exp(-4 * dt);
    this.fly += ((motion === 'fly' ? 1 : 0) - this.fly) * k;
    this.trot += ((motion === 'trot' ? Math.min(1, speed / 6) : 0) - this.trot) * k;
    // Strides follow the speed on the ground and a steady gallop in the air.
    this.stride += dt * (this.fly * 9 + this.trot * (4 + speed * 0.9));
    for (const d of this.deer) {
      const s = this.stride + d.phase;
      const gallop = Math.sin(s);
      d.obj.position.y = (Math.sin(s * 2) * 0.06 + 0.04) * this.fly + Math.abs(Math.sin(s)) * 0.05 * this.trot;
      d.obj.rotation.x = -gallop * 0.05 * this.fly;
      d.legs.forEach((leg, i) => {
        const front = i < 2;
        const left = i % 2 === 0;
        // In the air: front legs tucked forward, back legs stretched out, swinging together.
        const flying = (front ? -0.75 : 0.8) + Math.sin(s + (front ? 0 : 1.6)) * 0.35;
        // On the ground: a trot, diagonal pairs together.
        const trotting = Math.sin(s + (front === left ? 0 : Math.PI)) * 0.55;
        leg.rotation.x = flying * this.fly + trotting * this.trot;
      });
    }
    this.glow.material.opacity = 0.65 + Math.sin(this.time * 4) * 0.2;
    if (this.santa) {
      this.santa.play('sit', 0.2);
      this.santa.update(dt, { seated: true, ride: !this.wave, handUp: this.wave }, this.time);
    }
    const airborne = motion === 'fly' && this.root.position.y > 0.4;
    this.sparkles.update(dt, pxPerUnit, airborne ? this.root.localToWorld(this.emit.copy(this.trailFrom)) : null);
  }

  dispose() {
    this.santa?.dispose();
    this.root.removeFromParent();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && (o.userData.dispose || m.geometry.userData.dispose)) m.geometry.dispose();
    });
    for (const m of this.ownMaterials) m.dispose();
    this.sparkles.dispose();
  }
}
