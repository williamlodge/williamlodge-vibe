/* Procedural visuals, evaluated once per LED. Each function receives a position with
   y in -1..1 (up) and x in -aspect..aspect, plus the LED's column and row, and writes its
   colour (0..1) into `px`. Nothing here allocates. */

export const px = { r: 0, g: 0, b: 0 };

export type Visual = (x: number, y: number, t: number, aspect: number, col: number, row: number) => void;

const TAU = Math.PI * 2;
const fract = (v: number): number => v - Math.floor(v);
const sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sstep = (a: number, b: number, v: number): number => {
  const t = sat((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hash = (x: number, y: number): number => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);

function noise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  return mix(mix(hash(ix, iy), hash(ix + 1, iy), fx), mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), fx), fy);
}
const fbm = (x: number, y: number): number => noise(x, y) * 0.55 + noise(x * 2.1, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3) * 0.15;

/** Cosine palette running lime, cyan, violet, magenta and back: the house colours. */
function house(t: number, gain = 1): void {
  px.r = gain * (0.55 + 0.45 * Math.cos(TAU * (t + 0.02)));
  px.g = gain * (0.55 + 0.45 * Math.cos(TAU * (t + 0.38)));
  px.b = gain * (0.62 + 0.38 * Math.cos(TAU * (t + 0.68)));
}

/* ---------- 'shader' mode ---------- */

const synthwave: Visual = (x, y, t, _aspect, col, row) => {
  const horizon = -0.15;
  if (y > horizon) {
    const sky = (y - horizon) / (1 - horizon);
    const fade = Math.pow(sky, 0.6);
    px.r = mix(0.5, 0.03, fade); px.g = mix(0.06, 0, fade); px.b = mix(0.42, 0.14, fade);
    if (sky > 0.3) {
      const star = hash(col, row);
      if (star > 0.985) {
        const twinkle = 0.45 + 0.55 * Math.sin(t * 1.7 + star * 400);
        px.r += twinkle * 0.7; px.g += twinkle * 0.7; px.b += twinkle * 0.8;
      }
    }
    const sunY = horizon + 0.4, radius = 0.5;
    const d = Math.hypot(x, y - sunY);
    if (d < radius) {
      const v = (y - (sunY - radius)) / (2 * radius);        // 0 at the bottom of the disc, 1 at the top
      const low = sat((0.55 - v) / 0.55);                    // how far into the striped lower half
      const cut = low > 0 && fract(low * 5 - t * 0.12) < 0.18 + low * 0.5;
      if (!cut) { px.r = 1; px.g = mix(0.12, 0.86, v); px.b = mix(0.5, 0.2, v); }
    } else {
      const halo = Math.exp(-(d - radius) * 5) * 0.45;
      px.r += halo; px.g += halo * 0.25; px.b += halo * 0.45;
    }
    return;
  }
  // The floor: a grid on a plane seen in perspective. `depth` is the distance below the horizon,
  // so a point's position on the plane is (x / depth, 1 / depth).
  const depth = horizon - y;
  const lineWidth = 0.035, kx = 1.5, kz = 1.1;
  // Distance to the nearest grid line, converted back to screen units so lines stay one LED wide.
  const across = Math.abs(fract((x / depth) * kx + 0.5) - 0.5) * depth / kx;
  const along = Math.abs(fract(kz / depth + t * 0.9 + 0.5) - 0.5) * depth * depth / kz;
  // Towards the horizon the lines crowd closer than an LED: fade them into the glow instead of a solid band.
  const line = Math.max((1 - sstep(0, lineWidth, across)) * sstep(lineWidth * 3, lineWidth * 7, depth / kx),
    (1 - sstep(0, lineWidth, along)) * sstep(lineWidth * 4, lineWidth * 9, (depth * depth) / kz));
  const glow = Math.exp(-depth * 7);
  px.r = 0.04 + glow * 0.5 + line * mix(1, 0.25, sat(depth * 1.3));
  px.g = glow * 0.08 + line * mix(0.15, 0.85, sat(depth * 1.3));
  px.b = 0.1 + glow * 0.45 + line * 0.95;
};

const aurora: Visual = (x, y, t) => {
  px.r = 0.005; px.g = 0.015 + (1 - y) * 0.01; px.b = 0.05 + (1 - y) * 0.02;
  for (let i = 0; i < 3; i++) {
    const cx = x * (0.8 + 0.25 * i) + t * 0.08 * (i + 1);
    const crest = -0.15 + 0.3 * i + 0.28 * Math.sin(cx * 1.7 + Math.sin(cx * 0.6 + t * 0.3) * 1.5 + i * 2);
    const above = y - crest;
    const curtain = above > 0 ? Math.exp(-above * 2.6) : Math.exp(above * 10);
    const rays = 0.55 + 0.45 * Math.sin(x * 22 + noise(x * 3 + i * 9, t * 0.4) * 7);
    const a = curtain * rays * 0.8;
    px.r += a * (i === 2 ? 0.7 : 0.15);
    px.g += a * (i === 0 ? 1 : i === 1 ? 0.8 : 0.3);
    px.b += a * (i === 0 ? 0.45 : 1);
  }
};

const warp: Visual = (x, y, t, aspect) => {
  const r = Math.hypot(x, y) + 1e-4;
  const turn = Math.atan2(y, x) / TAU + 0.5;
  const reach = (aspect + 1) * 1.2;
  let light = 0, tint = 0;
  // Three rings of lanes, each lane carrying one star that streaks outwards and starts again.
  for (let layer = 0; layer < 3; layer++) {
    const lanes = 40 + layer * 34;
    const lane = Math.floor(turn * lanes);
    const h = hash(lane, 7.3 + layer * 3.1);
    const z = fract(h * 13.7 + t * (0.18 + h * 0.4));         // 0 at the centre, 1 past the edge
    const head = z * reach, tail = 0.04 + z * 0.3;
    if (r > head || r < head - tail) continue;
    const across = 1 - Math.abs(fract(turn * lanes) * 2 - 1);   // brightest down the middle of the lane
    const a = Math.sqrt(z) * (1 - (head - r) / tail) * sstep(0, 0.6, across);
    if (a > light) { light = a; tint = h; }
  }
  const core = Math.exp(-r * 4) * 0.3;
  px.r = light * (0.55 + 0.45 * tint) + core * 0.5;
  px.g = light * 0.85 + core * 0.6;
  px.b = light * (1 - 0.3 * tint) + core;
};

const fire: Visual = (x, y, t) => {
  const height = (y + 1) * 0.5;
  const heat = sat(fbm(x * 2.4, height * 2.6 - t * 1.5) * 1.5 - height * 1.2 + 0.22 + Math.exp(-height * 9) * 0.25);
  px.r = sat(heat * 2.2); px.g = sat(heat * 2 - 0.8); px.b = sat(heat * 3 - 2.5);
};

const kaleidoscope: Visual = (x, y, t) => {
  const r = Math.hypot(x, y);
  const wedge = Math.abs(fract((Math.atan2(y, x) / TAU) * 6 + t * 0.02) - 0.5) * 2;
  const u = r * Math.cos(wedge * 1.2), v = r * Math.sin(wedge * 1.2);
  const val = Math.sin(u * 7 - t) + Math.sin(v * 9 + t * 0.7) + Math.sin((u + v) * 5 + r * 4 - t * 1.3);
  house(val * 0.16 + r * 0.25 + t * 0.04, 0.35 + 0.65 * sstep(-0.6, 1.2, Math.sin(val * 2.2)));
};

const BALLS = 5;
const ballX = new Float32Array(BALLS), ballY = new Float32Array(BALLS);
let ballsAt = NaN;
const metaballs: Visual = (x, y, t, aspect) => {
  if (t !== ballsAt) {                                       // positions move once per frame, not once per LED
    ballsAt = t;
    for (let i = 0; i < BALLS; i++) {
      ballX[i] = Math.sin(t * (0.31 + i * 0.07) + i * 2.1) * aspect * 0.75;
      ballY[i] = Math.cos(t * (0.43 + i * 0.05) + i * 1.3) * 0.7;
    }
  }
  let field = 0;
  for (let i = 0; i < BALLS; i++) {
    const dx = x - ballX[i], dy = y - ballY[i];
    field += 0.085 / (dx * dx + dy * dy + 0.012);
  }
  house(field * 0.12 + t * 0.03, sstep(0.75, 1.15, field) * 0.9 + sat(field) * 0.1);
};

const interference: Visual = (x, y, t, aspect) => {
  const d1 = Math.hypot(x + aspect * 0.55, y - 0.3 * Math.sin(t * 0.4));
  const d2 = Math.hypot(x - aspect * 0.55, y + 0.3 * Math.sin(t * 0.5));
  const d3 = Math.hypot(x, y + 1.2);
  const val = Math.sin(d1 * 16 - t * 2.6) + Math.sin(d2 * 16 - t * 2.6) + Math.sin(d3 * 11 - t * 1.8);
  const c = sat((val + 1.2) / 3.6);
  px.r = c * c * c * 0.5; px.g = c * c * 0.95; px.b = 0.08 + c * 0.9;
};

export const SHADERS: Visual[] = [synthwave, aurora, warp, fire, kaleidoscope, metaballs, interference];

/* ---------- 'abstract' mode: geometric graphics ---------- */

const plasma: Visual = (x, y, t) => {
  const v = Math.sin(x * 3 + t) + Math.sin(y * 4 - t * 1.3) + Math.sin((x + y) * 2.5 + t * 0.7)
    + Math.sin(Math.hypot(x + Math.sin(t * 0.5), y + Math.cos(t * 0.4)) * 5);
  house(v * 0.14 + t * 0.03, 0.9);
};

const tunnel: Visual = (x, y, t) => {
  const cx = x - 0.25 * Math.sin(t * 0.5), cy = y - 0.2 * Math.cos(t * 0.37);
  const ax = Math.abs(cx), ay = Math.abs(cy);
  const d = Math.max(ax, ay) + 1e-3;
  const z = 0.6 / d + t * 1.5;
  const ring = Math.floor(z);
  const tile = Math.floor(((ax > ay ? cy / cx : cx / cy) + 1) * 2);   // four tiles along each wall
  const shade = sat(d * 1.8);
  if (fract(z) < 0.1) { px.r = 0.85 * shade; px.g = shade; px.b = shade; return; }
  if ((ring + tile) & 1) house(ring * 0.07, shade);
  else { px.r = 0.03 * shade; px.g = 0.03 * shade; px.b = 0.08 * shade; }
};

const grid: Visual = (x, y, t) => {
  const angle = t * 0.1, zoom = 2.6 + Math.sin(t * 0.3) * 0.7;
  const u = (x * Math.cos(angle) - y * Math.sin(angle)) * zoom, v = (x * Math.sin(angle) + y * Math.cos(angle)) * zoom;
  const lu = Math.abs(fract(u) - 0.5), lv = Math.abs(fract(v) - 0.5);
  const line = Math.max(sstep(0.42, 0.5, lu), sstep(0.42, 0.5, lv));
  const node = sstep(0.36, 0.5, lu) * sstep(0.36, 0.5, lv);
  const h = hash(Math.floor(u), Math.floor(v));
  const lit = h > 0.62 ? Math.max(0, Math.sin(t * 1.2 + h * 40)) * 0.55 : 0;
  house(h * 0.8 + t * 0.02, lit);
  px.r += line * 0.3 + node * 0.7; px.g += line * 0.85 + node * 0.3; px.b += line + node * 0.2;
};

const burst: Visual = (x, y, t) => {
  const r = Math.hypot(x, y);
  const rays = sstep(0, 0.12, Math.sin(Math.atan2(y, x) * 10 + t * 0.5 + Math.sin(r * 3 - t)));
  const rings = 0.5 + 0.5 * Math.sin(r * 12 - t * 3.2);
  const a = rays * (0.35 + 0.65 * rings);
  const core = Math.exp(-r * 4);
  px.r = a + core; px.g = a * mix(0.7, 0.25, rings) + core * 0.8; px.b = a * mix(0.24, 0.65, rings) + core * 0.4;
};

const chevrons: Visual = (x, y, t) => {
  const v = (y * 1.4 + Math.abs(x) * 1.1 - t * 0.7) * 2.2;
  const f = fract(v);
  house(Math.floor(v) * 0.13, sstep(0, 0.08, f) * (1 - sstep(0.62, 0.7, f)) * 0.9 + 0.06);
};

export const ABSTRACTS: Visual[] = [plasma, tunnel, grid, burst, chevrons];
