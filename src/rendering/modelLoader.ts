import type { LoadingManager } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/** Game, preview and editor read the same GLBs. The decoder ships with Three, including offline. */
export function modelLoader(manager?: LoadingManager) {
  return new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
}
