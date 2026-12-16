import * as THREE from 'three';
import type { MapLayer, ThreeMap } from '@/world3d/map/ThreeMap';
import { mercatorPerMeter, mercatorX01, mercatorY01 } from '@/world3d/map/camera';
import { standaloneUniforms, type SimpleLitUniforms } from '@/world3d/map/simpleLit';
import { fromLandmarkFrame, landmarksNear, type Landmark } from '@/world3d/landmarks/registry';
import { createLandmarkModel, type LandmarkModel } from '@/world3d/landmarks/models';

// The real landmarks (world3d/landmarks) where they stand: a model is made when the view comes
// within LOAD metres of it and let go past DROP, so only a city's own few are ever held. Each
// shows the LOD for its distance from the camera. Drawn in the map's one scene (fused), with
// the props' material: the city's light, fog and sun shadows.
//
// Nothing here may stall a frame: the LODs are built one a frame (the far one first, ~2-15 ms
// each), and a LOD shows only once its shaders have linked in parallel (a compile on the first
// draw cost 110-150 ms); till then the nearest LOD that is ready stands in.

const LOAD = 12_000;
const DROP = 16_000;
type Program = { isReady: () => boolean };
type Live = {
  landmark: Landmark;
  model: LandmarkModel;
  loaded: boolean;
  root: THREE.Group;
  ground: number | null;
  /** the LOD shown (-1: none yet) */
  shown: number;
  /** Per LOD, its shaders in the current WebGL context (null until submitted). */
  programs: (Program[] | null)[];
};

export function landmarksLayer(): MapLayer & { scene: THREE.Scene; placement: THREE.Matrix4; fuse: (world?: SimpleLitUniforms) => void } {
  let map: ThreeMap | null = null;
  const scene = new THREE.Scene();
  const placement = new THREE.Matrix4();
  let uniforms: SimpleLitUniforms = standaloneUniforms();
  const live = new Map<string, Live>();
  let origin: [number, number] | null = null;
  let checked = 0;
  const at = new THREE.Vector3();

  /** Metres east and south of the origin (the scene's own frame). */
  function local(lng: number, lat: number): [number, number] {
    const perMeter = mercatorPerMeter(origin![1]);
    return [(mercatorX01(lng) - mercatorX01(origin![0])) / perMeter, (mercatorY01(lat) - mercatorY01(origin![1])) / perMeter];
  }

  function setOrigin(next: [number, number]) {
    origin = next;
    const perMeter = mercatorPerMeter(next[1]);
    // scene: x east, y up, z south, metres round the origin → mercator 0..1
    placement.set(
      perMeter, 0, 0, mercatorX01(next[0]),
      0, 0, perMeter, mercatorY01(next[1]),
      0, perMeter, 0, 0,
      0, 0, 0, 1,
    );
    for (const item of live.values()) place(item);
  }

  function place(item: Live) {
    const [x, z] = local(item.landmark.anchor[0], item.landmark.anchor[1]);
    item.root.position.set(x, item.ground ?? 0, z);
    item.root.rotation.set(0, item.landmark.heading, 0);
    item.root.updateMatrix();
  }

  /** The ground a landmark stands on. A sunk one (a pyramid) on the mean of its corners: the relief there may hold
   *  the monument itself, as at Giza, where the middle reads 40 m over the sand. */
  function groundUnder(landmark: Landmark) {
    if (!landmark.sink) return map!.groundAt(landmark.anchor, null);
    const [x0, , z0, x1, , z1] = landmark.bounds;
    let sum = 0;
    for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) {
      const height = map!.groundAt(fromLandmarkFrame(landmark, x, z), null);
      if (height == null) return null;
      sum += height;
    }
    return sum / 4;
  }

  function drop(id: string, item: Live) {
    scene.remove(item.root);
    item.model.dispose();
    live.delete(id);
  }

  /** Which landmarks are near the view: take in the new, let go of the far; the ground under each. */
  function refresh() {
    if (!map) return;
    const { lng, lat } = map.getCenter();
    const keep = landmarksNear(lng, lat, DROP);
    for (const [id, item] of live) {
      if (keep.includes(item.landmark)) continue;
      drop(id, item);
      map.shadowTouched();
    }
    for (const landmark of landmarksNear(lng, lat, LOAD)) {
      if (live.has(landmark.id)) continue;
      const model = createLandmarkModel(landmark, uniforms);
      if (!model) continue;
      const root = new THREE.Group();
      root.name = landmark.id;
      root.matrixAutoUpdate = false;
      const item: Live = { landmark, model, root, ground: null, shown: -1, loaded: !model.pending, programs: [null, null, null] };
      // the scene's metres are true near its origin: a new city's landmark moves it there
      if (!origin || Math.abs(landmark.anchor[1] - origin[1]) > 0.3 || Math.abs(landmark.anchor[0] - origin[0]) > 0.5) setOrigin(landmark.anchor);
      live.set(landmark.id, item);
      place(item);
      scene.add(root);
      model.pending?.then(() => {
        if (live.get(landmark.id) !== item) return;
        item.loaded = true;
        map?.triggerRepaint();
      }).catch((error) => console.warn(`Landmark ${landmark.id} did not load`, error));
    }
    // the tiles come in later than the model, and relief can be switched
    for (const item of live.values()) {
      const ground = groundUnder(item.landmark);
      if (ground != null && ground !== item.ground) {
        item.ground = ground;
        place(item);
        map.shadowTouched(item.root);
      }
    }
  }

  /** One LOD built this frame, for one landmark at most. */
  function buildOne() {
    for (const item of live.values()) {
      if (!item.loaded) continue;
      const detail = item.model.details.find((d) => !item.programs[d]);
      if (detail === undefined) continue;
      let group = item.model.lods[detail];
      if (!group) {
        group = item.model.build(detail);
        group.visible = false;
        item.root.add(group);
      }
      item.programs[detail] = map!.prepareShaders(group);
      return;
    }
  }

  const ready = (item: Live, d: number) => item.programs[d]?.every((p) => p.isReady()) ?? false;
  const resetPrograms = () => {
    for (const item of live.values()) item.programs.fill(null);
  };

  return {
    id: 'landmarks',
    type: 'custom',
    scene,
    placement,
    fuse(world) {
      if (!world) return;
      // Tile draws write their own fade into the shared world uniform.
      uniforms = { ...world, uTileFade: { value: 1 } };
      // one made before this had the stand-in light: made again
      for (const [id, item] of live) drop(id, item);
    },
    onAdd(next) {
      map = next;
      map.on('webglcontextlost', resetPrograms);
      refresh();
    },
    render() {
      if (!map) return;
      const now = performance.now();
      if (now - checked > 1000) { checked = now; refresh(); }
      buildOne();
      // each one's LOD by its distance from the camera (scene metres; the scene's matrix is last frame's)
      const eye = uniforms.uCameraPos.value;
      for (const item of live.values()) {
        at.set(0, item.landmark.bounds[4] * 0.4, 0).applyMatrix4(item.root.matrix).applyMatrix4(scene.matrix);
        const d = at.distanceTo(eye);
        const wanted = d < item.landmark.lods[0] ? 0 : d < item.landmark.lods[1] ? 1 : 2;
        // the wanted LOD, or the nearest to it that is ready
        let lod = -1;
        for (const step of [0, 1, -1, 2, -2]) if (lod < 0 && ready(item, wanted + step)) lod = wanted + step;
        if (lod === item.shown) continue;
        item.model.lods.forEach((g, i) => { if (g) g.visible = i === lod; });
        item.shown = lod;
        map.shadowTouched(item.root);
      }
    },
    onRemove() {
      map?.off('webglcontextlost', resetPrograms);
      for (const [id, item] of live) drop(id, item);
    },
  };
}
