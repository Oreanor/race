import * as THREE from 'three';

export type JetFlame = { flame: THREE.Mesh; core: THREE.Mesh };

/** Two nested cones, running down the local negative Y axis from the nozzle. */
export function buildJetFlame(): JetFlame {
  const cone = (radius: number, sides: number, color: string) => {
    const geometry = new THREE.ConeGeometry(radius, 1, sides, 1, true).rotateX(Math.PI).translate(0, -0.5, 0);
    const material = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      // light added to light: the order of the two sides does not matter, and two passes cost three
      // a second draw and a fresh look-up of the shader for each, every frame
      forceSinglePass: true,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    mesh.renderOrder = 6;
    return mesh;
  };
  return { flame: cone(0.38, 16, '#ff8a2a'), core: cone(0.2, 12, '#fff3cc') };
}

export function updateJetFlame({ flame, core }: JetFlame, thrust: number, length = 1) {
  const on = thrust > 0.03;
  flame.visible = core.visible = on;
  if (!on) return;
  const flicker = 0.85 + Math.random() * 0.3;
  const width = 0.8 + 0.4 * thrust;
  flame.scale.set(width, (1.4 + 2.2 * thrust) * flicker * length, width);
  core.scale.set(1, (0.9 + 1.2 * thrust) * flicker * length, 1);
}

/**
 * The player's own jets, for the heat haze the last pass lays behind them (postFx): only the
 * player's vehicle shimmers, so the cost stays at a handful of jets. The vehicle layer sets
 * the list every frame; a flame that is hidden, or hangs on a hidden model, puts up nothing.
 */
export const playerJetHaze: { jets: readonly JetFlame[] } = { jets: [] };
