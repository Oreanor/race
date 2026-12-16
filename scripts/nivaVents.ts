import * as THREE from 'three';

// The scan folds back on itself at the old vents. Bring those vertices onto
// the sheet metal between the glass and the hatch before painting the slots.
export function smoothNivaPillars(position: THREE.BufferAttribute, box: THREE.Box3) {
  const unit = (box.max.x - box.min.x) / 1000;
  const centre = (box.min.z + box.max.z) / 2;
  for (let i = 0; i < position.count; i++) {
    const y = (position.getY(i) - box.min.y) / unit;
    if (y < 290 || y > 402) continue;
    const x = (position.getX(i) - box.min.x) / unit;
    const across = x - 860 + 0.56 * (y - 350);
    const z = (position.getZ(i) - centre) / unit;
    if (Math.abs(across) > 23 || Math.abs(z) < 160) continue;
    const side = Math.sign(z);
    const depth = 190 - 0.22 * (y - 350) - 0.09 * across;
    position.setZ(i, centre + side * depth * unit);
  }
}
