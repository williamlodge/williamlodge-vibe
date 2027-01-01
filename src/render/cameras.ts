/* Camera positions, the eased moves between them, the orbit controls and the cinematic move. */
import * as THREE from 'three';
import { BALL, BOOTH, FOH, ROOM, STAGE } from '../core/layout';
import type { CameraView, ShowState } from '../core/state';
import type { Store } from '../core/store';
import { clamp, lerp } from '../core/util';

interface Pose { position: THREE.Vector3; target: THREE.Vector3; fov: number }
type FixedView = Exclude<CameraView, 'orbit' | 'cinematic'>;

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const FIXED: Record<FixedView, Pose> = {
  audience: { position: v(0, 1.65, 5.2), target: v(0, 3.3, -4), fov: 62 },
  foh: { position: v(FOH[0], FOH[1] + 0.25, FOH[2] + 0.9), target: v(0, 3.1, -3), fov: 56 },
  booth: { position: v(BOOTH.x + 0.45, STAGE.height + 1.95, BOOTH.z - 1.9), target: v(0, 3.1, 3), fov: 62 },
  left: { position: v(-10.6, 2.6, 5.6), target: v(1.5, 2.8, -2.2), fov: 54 },
  right: { position: v(10.6, 2.6, 5.6), target: v(-1.5, 2.8, -2.2), fov: 54 },
  // Not quite vertical: a camera looking straight down has no stable "up".
  overhead: { position: v(0, ROOM.height - 0.35, 2.6), target: v(0, 0, -0.9), fov: 74 },
};

const ORBIT_TARGET = v(0, 2.5, -1);
const ORBIT_MIN = 3, ORBIT_MAX = 18;       // metres
const WALL_GAP = 0.45;                     // keep the orbit camera this far inside the room

/** Stops on the cinematic tour: where the camera is and what it looks at. */
const TOUR: [THREE.Vector3, THREE.Vector3][] = [
  [v(-9.2, 1.3, 6.2), v(0, 3.6, 0)],
  [v(-4.2, 2.3, 2.4), v(0.5, 2.2, -4.6)],
  [v(0, 5.4, 5.2), v(0, 3.4, -1.5)],
  [v(4.6, 1.1, 2.2), v(BALL.x, 4.8, BALL.z)],
  [v(9.6, 3.4, 5.6), v(-1, 2.2, -3)],
  [v(4.5, 6.1, 3.4), v(-0.5, 0.8, -0.5)],
];
const TOUR_SECONDS = 96;
const TOUR_SECONDS_REDUCED = 420;
const MOVE_SECONDS = 1.8;

export interface CameraRig {
  update(dt: number, state: ShowState): void;
  setAspect(aspect: number): void;
  dispose(): void;
}

export function createCameraRig(camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, store: Store): CameraRig {
  const tourPath = new THREE.CatmullRomCurve3(TOUR.map(([p]) => p), true, 'centripetal');
  const tourTarget = new THREE.CatmullRomCurve3(TOUR.map(([, t]) => t), true, 'centripetal');
  let tourPhase = 0;

  const current: Pose = { position: FIXED.foh.position.clone(), target: FIXED.foh.target.clone(), fov: FIXED.foh.fov };
  const from: Pose = { position: v(0, 0, 0), target: v(0, 0, 0), fov: 50 };
  const want: Pose = { position: v(0, 0, 0), target: v(0, 0, 0), fov: 50 };
  let activeView: CameraView | null = null;   // null until the first frame, which always cuts
  let blend = 1;                              // 0..1 through the move from `from` to `want`
  let aspect = 1;
  const dir = v(0, 0, 0);

  function desired(view: CameraView, state: ShowState): void {
    if (view === 'orbit') {
      const az = (state.camera.theta - 0.5) * Math.PI * 2;      // 0.5 = straight in front of the stage
      const el = THREE.MathUtils.degToRad(lerp(3, 84, clamp(state.camera.phi)));
      dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      // Shorten the boom rather than let the camera leave the room.
      let reach = lerp(ORBIT_MIN, ORBIT_MAX, clamp(state.camera.distance));
      const limit = (origin: number, d: number, lo: number, hi: number): number => (d > 0 ? (hi - origin) / d : d < 0 ? (lo - origin) / d : Infinity);
      reach = Math.min(reach,
        limit(ORBIT_TARGET.x, dir.x, -ROOM.width / 2 + WALL_GAP, ROOM.width / 2 - WALL_GAP),
        limit(ORBIT_TARGET.y, dir.y, WALL_GAP, ROOM.height - WALL_GAP),
        limit(ORBIT_TARGET.z, dir.z, -ROOM.depth / 2 + WALL_GAP, ROOM.depth / 2 - WALL_GAP));
      want.position.copy(ORBIT_TARGET).addScaledVector(dir, reach);
      want.target.copy(ORBIT_TARGET);
      want.fov = 55;
    } else if (view === 'cinematic') {
      tourPath.getPoint(tourPhase, want.position);
      tourTarget.getPoint(tourPhase, want.target);
      want.fov = 50;
    } else {
      const pose = FIXED[view] ?? FIXED.foh;
      want.position.copy(pose.position);
      want.target.copy(pose.target);
      want.fov = pose.fov;
    }
  }

  /* ---- orbit input: drag to turn, pinch or wheel to zoom, arrow keys for both ---- */
  const inOrbit = (): boolean => store.state.camera.view === 'orbit';
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchGap = 0;

  function turn(dTheta: number, dPhi: number): void {
    const cam = store.state.camera;
    store.set('camera.theta', (((cam.theta + dTheta) % 1) + 1) % 1);
    store.set('camera.phi', clamp(cam.phi + dPhi));
  }
  const zoom = (delta: number): void => store.set('camera.distance', clamp(store.state.camera.distance + delta));
  const gap = (): number => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  function onPointerDown(e: PointerEvent): void {
    if (!inOrbit()) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) pinchGap = gap();
  }
  function onPointerMove(e: PointerEvent): void {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (!inOrbit()) return;
    if (pointers.size === 1) {
      // Dragging pulls the room round with the pointer.
      turn(-dx / Math.max(1, canvas.clientWidth) * 0.6, dy / Math.max(1, canvas.clientHeight) * 0.8);
    } else if (pointers.size === 2) {
      const now = gap();
      zoom((pinchGap - now) / Math.max(1, canvas.clientHeight) * 1.2);
      pinchGap = now;
    }
  }
  function onPointerUp(e: PointerEvent): void {
    pointers.delete(e.pointerId);
    if (pointers.size === 2) pinchGap = gap();
  }
  function onWheel(e: WheelEvent): void {
    if (!inOrbit()) return;
    e.preventDefault();
    zoom(clamp(e.deltaY, -120, 120) * 0.0006);
  }
  function onKeyDown(e: KeyboardEvent): void {
    if (!inOrbit()) return;
    const step = e.shiftKey ? 0.05 : 0.015;
    switch (e.key) {
      case 'ArrowLeft': turn(-step, 0); break;
      case 'ArrowRight': turn(step, 0); break;
      case 'ArrowUp': turn(0, step); break;
      case 'ArrowDown': turn(0, -step); break;
      case '+': case '=': zoom(-step * 2); break;
      case '-': case '_': zoom(step * 2); break;
      default: return;
    }
    e.preventDefault();
  }

  const hadTabIndex = canvas.hasAttribute('tabindex');
  if (!hadTabIndex) canvas.tabIndex = 0;       // lets the canvas take arrow keys
  const previousTouchAction = canvas.style.touchAction;
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('keydown', onKeyDown);

  return {
    update(dt, state) {
      const view = state.camera.view;
      const reduced = state.quality.reducedMotion;
      tourPhase = (tourPhase + dt / (reduced ? TOUR_SECONDS_REDUCED : TOUR_SECONDS)) % 1;

      if (view !== activeView) {
        const cut = activeView === null || reduced;
        activeView = view;
        from.position.copy(current.position);
        from.target.copy(current.target);
        from.fov = current.fov;
        blend = cut ? 1 : 0;
        // Touch drags only belong to the camera while it is the orbit view; otherwise the page scrolls.
        canvas.style.touchAction = view === 'orbit' ? 'none' : previousTouchAction;
        if (view !== 'orbit') pointers.clear();
      }
      desired(view, state);
      blend = Math.min(1, blend + dt / MOVE_SECONDS);
      const k = blend * blend * blend * (blend * (blend * 6 - 15) + 10);   // smootherstep: gentle start and stop
      current.position.lerpVectors(from.position, want.position, k);
      current.target.lerpVectors(from.target, want.target, k);
      current.fov = lerp(from.fov, want.fov, k);

      camera.position.copy(current.position);
      camera.lookAt(current.target);
      // The stated field of view is for a landscape frame. On a tall screen widen it so the
      // stage still fits across the width.
      const half = Math.tan(THREE.MathUtils.degToRad(current.fov) / 2) * Math.max(1, 1.25 / aspect);
      const fov = Math.min(100, THREE.MathUtils.radToDeg(Math.atan(half) * 2));
      if (Math.abs(fov - camera.fov) > 1e-3 || camera.aspect !== aspect) {
        camera.fov = fov;
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld();
    },
    setAspect(value) { aspect = value; },
    dispose() {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('keydown', onKeyDown);
      canvas.style.touchAction = previousTouchAction;
      if (!hadTabIndex) canvas.removeAttribute('tabindex');
    },
  };
}
