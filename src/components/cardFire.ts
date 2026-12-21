import * as THREE from 'three';

/** The model's own sockets point along local +Z, including when the card is turned. */
export function cardFire(pivot: THREE.Object3D, size: number) {
  const sockets: THREE.Object3D[] = [];
  pivot.traverse(part => {
    if (part.name === 'muzzle-laser' || part.name === 'muzzle-mg') sockets.push(part);
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, '#fff');
  gradient.addColorStop(0.1, '#fffada');
  gradient.addColorStop(0.24, '#ff6733eb');
  gradient.addColorStop(0.48, '#ff18296b');
  gradient.addColorStop(1, '#fa002000');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const plasma = new THREE.CylinderGeometry(1, 1, 1, 8).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false };
  const core = new THREE.MeshBasicMaterial({ color: 0xffece5, ...additive });
  const halo = new THREE.MeshBasicMaterial({ color: 0xff0529, opacity: 0.6, ...additive });
  const guns = sockets.map(socket => {
    const root = new THREE.Group();
    socket.add(root);
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map, ...additive }));
    flash.position.z = size * 0.035;
    const light = new THREE.PointLight(0xff3020, 0, size * 0.94);
    light.position.z = size * 0.09;
    const bolt = new THREE.Group();
    const glow = new THREE.Mesh(plasma, halo);
    glow.scale.set(3.5, 3.5, 1);
    bolt.add(new THREE.Mesh(plasma, core), glow);
    root.add(flash, light, bolt);
    return { root, flash, light, bolt };
  });
  return {
    draw(time?: number) {
      guns.forEach(({ flash, light, bolt }, i) => {
        // A still gets the same instant of the volley regardless of when the user leaves.
        const t = time === undefined ? (i ? -0.07 : 0.075) : (time / 1000) % 2.85 - i * 0.41;
        const pulse = Math.max(0, 1 - Math.abs(t - 0.06) / 0.21);
        flash.scale.setScalar(size * (0.075 + 0.31 * pulse));
        flash.material.opacity = 0.45 + 0.55 * pulse;
        light.intensity = size * size * (0.012 + pulse * 0.42);
        bolt.visible = t > 0 && t < 0.3;
        if (bolt.visible) {
          const length = Math.min(t, 0.09) * size * 10;
          bolt.position.z = t * size * 10 - length;
          bolt.scale.set(size * 0.0065, size * 0.0065, length);
        }
      });
    },
    dispose() {
      for (const { root, flash } of guns) {
        root.removeFromParent();
        flash.material.dispose();
      }
      plasma.dispose();
      core.dispose();
      halo.dispose();
      map.dispose();
    },
  };
}
