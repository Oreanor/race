import * as THREE from 'three';

/** Tile transforms only change on placement, rebase or an explicit edit.
 * Three still visits descendants when matrixWorldAutoUpdate is false. */
export class TileGroup extends THREE.Group {
  override updateMatrixWorld(force?: boolean) {
    if (force || this.matrixWorldNeedsUpdate || this.matrixAutoUpdate) super.updateMatrixWorld(force);
  }
}

// The fused vehicle layer gets a new parent transform every frame. When a
// hidden LOD returns we must refresh it even if its own local pose is static.
function updateShown(object: THREE.Object3D) {
  if (!object.visible) return;
  if (!object.children.length || object.updateMatrixWorld !== THREE.Object3D.prototype.updateMatrixWorld
    || (object as THREE.LOD).isLOD) {
    // Keep custom updates (e.g. skinning) and Three's own LOD selection intact.
    object.updateMatrixWorld(true);
    return;
  }
  object.updateWorldMatrix(false, false);
  object.matrixWorldNeedsUpdate = false;
  for (const child of object.children) updateShown(child);
}

export class VehicleScene extends THREE.Scene {
  override updateMatrixWorld(force?: boolean) {
    if (force || !this.parent) return super.updateMatrixWorld(force);
    this.updateWorldMatrix(false, false);
    this.matrixWorldNeedsUpdate = false;
    for (const child of this.children) updateShown(child);
  }
}
