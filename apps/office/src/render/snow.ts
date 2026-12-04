import * as THREE from 'three';

/**
 * Light snowfall for the Christmas season. One Points draw call: every flake
 * falls, sways and drifts in the vertex shader, so the CPU only sets a few
 * uniforms per frame. Flakes live in a box around the camera focus and wrap
 * around inside it, so they stay put in the world while the camera pans.
 * It snows over the city and into the open-top office alike; on the ground
 * the flakes melt away. Each flake has a faint grey rim, so it still shows
 * against white floors and snowy roofs.
 */

/** Side of the snow box around the camera focus, and how high flakes start. */
const AREA = 230;
const HEIGHT = 32;
/** The shader clock wraps after an hour to keep float precision (one invisible jump). */
const CLOCK_WRAP = 3600;

export class Snow {
  readonly points: THREE.Points;
  private readonly material: THREE.ShaderMaterial;
  private time = 0;
  private readonly day = new THREE.Color('#ffffff');
  private readonly night = new THREE.Color('#b4c2dc');
  private readonly rimDay = new THREE.Color('#7f8ca3');
  private readonly rimNight = new THREE.Color('#5d6a82');

  constructor(count: number) {
    // position: where in the box each flake starts (0..1 on every axis); rnd: size, speed, sway.
    const pos = new Float32Array(count * 3);
    const rnd = new Float32Array(count);
    for (let i = 0; i < pos.length; i++) pos[i] = Math.random();
    for (let i = 0; i < count; i++) rnd[i] = Math.random();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('rnd', new THREE.BufferAttribute(rnd, 1));

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPxPerUnit: { value: 10 },
        uCenter: { value: new THREE.Vector2() },
        uColor: { value: new THREE.Color('#ffffff') },
        uRim: { value: new THREE.Color('#7f8ca3') },
        uOpacity: { value: 0.9 },
      },
      vertexShader: /* glsl */ `
        attribute float rnd;
        uniform float uTime;
        uniform float uPxPerUnit;
        uniform vec2 uCenter;
        varying float vAlpha;
        const float AREA = ${AREA.toFixed(1)};
        const float HEIGHT = ${HEIGHT.toFixed(1)};
        void main() {
          float speed = 0.8 + rnd * 0.9;
          float y = HEIGHT - mod(position.y * HEIGHT + uTime * speed, HEIGHT);
          float t = uTime * (0.35 + rnd * 0.5) + position.x * 50.0;
          vec2 p = position.xz * AREA + vec2(sin(t) * 0.8 + uTime * 0.3, cos(t * 0.8) * 0.6);
          vec2 origin = uCenter - AREA * 0.5;
          p = origin + mod(p - origin, AREA);
          vAlpha = smoothstep(0.0, 0.8, y) * smoothstep(HEIGHT, HEIGHT - 4.0, y);
          gl_Position = projectionMatrix * viewMatrix * vec4(p.x, y, p.y, 1.0);
          // Drawn a bit larger than the flake: the outer part is its rim.
          gl_PointSize = vAlpha <= 0.0 ? 0.0 : max(3.6, (0.12 + rnd * 0.14) * 1.6 * uPxPerUnit);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform vec3 uRim;
        uniform float uOpacity;
        varying float vAlpha;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r > 1.0) discard;
          // White core, faint grey rim (visible on white floors, a soft halo on dark streets).
          float core = smoothstep(0.66, 0.46, r);
          float rim = smoothstep(1.0, 0.62, r) * (1.0 - core);
          gl_FragColor = vec4(mix(uRim, uColor, core), vAlpha * uOpacity * max(core, rim * 0.4));
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
  }

  /** 0 = day, 1 = night: flakes take on the blue of the night. */
  setNight(k: number) {
    (this.material.uniforms.uColor.value as THREE.Color).copy(this.day).lerp(this.night, k);
    (this.material.uniforms.uRim.value as THREE.Color).copy(this.rimDay).lerp(this.rimNight, k);
  }

  update(dt: number, pxPerUnit: number, focus: THREE.Vector3) {
    this.time = (this.time + dt) % CLOCK_WRAP;
    const u = this.material.uniforms;
    u.uTime.value = this.time;
    u.uPxPerUnit.value = pxPerUnit;
    (u.uCenter.value as THREE.Vector2).set(focus.x, focus.z);
  }
}

let cover: THREE.CanvasTexture | null = null;

/**
 * Tileable snow cover for the ground: mostly white with thinner, patchy
 * places where the pavement shows through (white, the shape is in the alpha).
 */
export function snowCoverTexture() {
  if (cover) return cover;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.fillRect(0, 0, size, size);
  // Drifts: soft blobs, drawn wrapped around the edges so the tile repeats seamlessly.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 160; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 18 + rnd() * 52;
    for (const dx of [-size, 0, size]) {
      for (const dy of [-size, 0, size]) {
        const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        g.addColorStop(0, 'rgba(255,255,255,0.55)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
      }
    }
  }
  cover = new THREE.CanvasTexture(c);
  cover.wrapS = cover.wrapT = THREE.RepeatWrapping;
  cover.colorSpace = THREE.SRGBColorSpace;
  return cover;
}
