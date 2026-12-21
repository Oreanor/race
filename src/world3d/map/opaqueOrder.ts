import type { WebGLRenderer } from 'three';
import type { RenderItem } from 'three/src/renderers/webgl/WebGLRenderLists.js';

type Item = RenderItem & { material: { id: number } };

// Cached vehicle parts have many paint materials but few shaders. Keep the
// city's order intact and use only already linked programs (no GL queries).
export function opaqueOrder(renderer: WebGLRenderer) {
  function bucket({ object, material }: RenderItem) {
    if (!object.userData.shared || !material.depthTest || !material.depthWrite) return 0;
    const state = renderer.properties.get(material) as { currentProgram?: { id: number } };
    return (state.currentProgram?.id ?? 0) + 1;
  }
  return (a: Item, b: Item) =>
    a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder ||
    bucket(a) - bucket(b) || a.material.id - b.material.id || a.z - b.z || a.id - b.id;
}
