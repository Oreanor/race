import * as THREE from 'three';

/** Whether a mesh of a car's file is a fitting: neither its painted body nor its glass (see carFinishes.ts). */
export const isFitting = (mesh: THREE.Mesh) => ['matte', 'bright', 'glow'].includes((mesh.material as THREE.Material).name);
