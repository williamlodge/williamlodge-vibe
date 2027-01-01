/* Audio-reactive modulation and the automatic director. Runs right after the audio engine:
   the modulation writes ctx.mod for this frame, the director steers the store. */
import type { AppContext, Engine } from '../core/contracts';
import { createDirector } from './director';
import { createReactive } from './reactive';

export { getDirectorStatus, type DirectorStatus } from './director';

export function createReact(ctx: AppContext): Engine {
  const reactive = createReactive(ctx);
  const director = createDirector(ctx);
  return {
    update(dt) {
      reactive.update(dt);
      director.update(dt);
    },
    dispose() {
      director.dispose();
    },
  };
}
