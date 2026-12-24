import type { WebGLRenderer } from 'three';
import type { RenderItem } from 'three/src/renderers/webgl/WebGLRenderLists.js';

type Item = RenderItem & { material: { id: number } };

/**
 * What stands up is drawn before what it hides. A renderOrder below 0 is the ground's (WorldTiles.install)
 * or the sky's (sky.ts, clouds.ts), and says what lies over what; here all of it goes after the rest, each
 * onto what is still bare: the streets, the water, the land, its colours (they blend over the land, and
 * only where it shows: see overlayMaterial), and the sky behind it all.
 * Painted from the back, as it was, the card shaded the land, the grass and the asphalt under every house,
 * and the whole sky behind the city, only to cover them: from a jet over midtown nearly half of all it shaded.
 */
function stage(order: number) {
  if (order >= 0) return 2;
  if (order <= -18) return 7;
  return order > -2 ? 3 : order > -3.5 ? 4 : order < -3.95 ? 5 : 6;
}

// Cached vehicle parts have many paint materials but few shaders. Keep the
// city's order intact and use only already linked programs (no GL queries).
export function opaqueOrder(renderer: WebGLRenderer) {
  function bucket({ object, material }: RenderItem) {
    if (!object.userData.shared || !material.depthTest || !material.depthWrite) return 0;
    const state = renderer.properties.get(material) as { currentProgram?: { id: number } };
    return (state.currentProgram?.id ?? 0) + 1;
  }
  return (a: Item, b: Item) =>
    a.groupOrder - b.groupOrder ||
    (a.renderOrder === b.renderOrder ? 0 : stage(a.renderOrder) - stage(b.renderOrder) || a.renderOrder - b.renderOrder) ||
    bucket(a) - bucket(b) || a.material.id - b.material.id || a.z - b.z || a.id - b.id;
}
