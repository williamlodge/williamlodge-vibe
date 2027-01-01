/* CAMERA: the view and the orbit position. */
import type { AppContext } from '../../core/contracts';
import { CAMERA_VIEWS, type CameraView } from '../../core/state';
import { bay, encoder, h, key } from '../kit';
import { degrees, type Page, type View } from './common';

const LABELS: Record<CameraView, string> = {
  audience: 'Audience', foh: 'Front of house', booth: 'DJ booth', left: 'Stage left', right: 'Stage right',
  overhead: 'Overhead', orbit: 'Orbit', cinematic: 'Cinematic',
};

export function cameraPage(ctx: AppContext, view: View): Page {
  const store = view.store;
  // The view is part of the look (cues store it), and the stage is told so it can move there.
  const go = (id: CameraView) => { ctx.store.set('camera.view', id); ctx.stage?.setView?.(id); };
  const el = h('div', {},
    bay('View', 'CAMERA',
      h('div', { class: 'pr-views', role: 'group', 'aria-label': 'Camera view' },
        ...CAMERA_VIEWS.map((id) => key({ label: LABELS[id], color: 'var(--data)', onPress: () => go(id), active: () => view.state.camera.view === id })))),
    bay('Orbit', 'POSITION',
      h('div', { class: 'encs' },
        encoder(store, 'camera.theta', { label: 'Around', format: degrees, title: 'Angle around the room' }),
        encoder(store, 'camera.phi', { label: 'Height', title: 'Low to high' }),
        encoder(store, 'camera.distance', { label: 'Distance', title: 'Near to far' })),
      h('p', { class: 'pr-note', text: 'These set the camera in the ORBIT view.' })));
  return { el };
}
