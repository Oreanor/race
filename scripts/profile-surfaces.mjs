// Installed by bench-frame in its disposable profile before navigation.
export function watchSurfaces(control = false) {
  const world = window.__cityRider?.map?.world;
  if (!world) { requestAnimationFrame(() => watchSurfaces(control)); return; }
  const mesh = world.mesh, samples = {};
  for (const [object, name] of [[world, 'mesh'], [world, 'freeDoomed'], [world, 'unload'],
    [world, 'install'], [world, 'update'], [world.vegetation, 'buildSteps']]) {
    const fn = object[name];
    if (typeof fn !== 'function') continue;
    const times = samples[name] = [];
    if (name === 'buildSteps') {
      object[name] = function* (...args) {
        const it = fn.apply(this, args);
        for (;;) {
          const start = performance.now(), step = it.next();
          times.push(performance.now() - start);
          if (step.done) return step.value;
          yield step.value;
        }
      };
    } else object[name] = function (...args) {
      const start = performance.now(), result = fn.apply(this, args);
      times.push(performance.now() - start);
      return result;
    };
  }
  const stats = times => {
    const a = times.splice(0).sort((a,b) => a-b);
    const round = x => Math.round(x*100)/100;
    const q = k => round(a[Math.ceil(k*a.length)-1] ?? 0);
    return [a.length, round(a.reduce((n,x) => n+x, 0)), q(.5), q(.95), q(.99), q(1)];
  };
  const surfacesOf = d => [d.ground.terrain, ...d.ground.layers, d.ground.water,
    d.streams, d.roads, d.roadEdges, d.roadMarks, d.rails].filter(m => m.index.length);
  const centerSavings = d => d.buildings.chunks.reduce((n, c) =>
    n + c.ground.length * 8 - c.center.byteLength - (c.wallQuads?.byteLength ?? 0), 0);
  // Same build, old surface buffers and eviction weights. The worker, packed
  // wall representation and disposal queue still run the current code.
  if (control) {
    const install = world.install;
    world.install = function (key, data) {
      let extraBytes = centerSavings(data);
      for (const s of surfacesOf(data)) {
        s.bounds = undefined;
        if (s.index.BYTES_PER_ELEMENT === 4) continue;
        extraBytes += s.index.byteLength;
        s.index = Uint32Array.from(s.index);
      }
      install.call(this, key, data);
      this.tiles.get(key).bytes += extraBytes;
    };
  }
  // Compare buffer layouts for exactly the same resident set, including any retiring Lite copies.
  const resident = () => {
    let bytes = 0, saved = 0, copies = 0;
    for (const tile of world.tiles.values()) for (let live = tile; live; live = live.retire) {
      copies++;
      bytes += live.bytes;
      saved += centerSavings(live.data);
      for (const s of surfacesOf(live.data)) saved += s.index.length * 4 - s.index.byteLength;
    }
    return control ? { copies, simulatedBytes: bytes } : { copies, bytes, oldLayoutBytes: bytes + saved };
  };
  window.reportSurfaces = replay => {
    const stages = Object.fromEntries(Object.entries(samples).map(([k,a]) => [k,stats(a)]));
    if (!replay) return { stages, resident: resident() };
    const live = world.tiles.get('14/7808/6190');
    if (!live) throw Error('Missing Coimbra test tile');
    const d = live.data;
    const surfaces = surfacesOf(d);
    const times = [];
    for (let i=-6; i<31; i++) {
      const start = performance.now();
      const detached = surfaces.map(s => mesh.call(world, s, world.roadMat, !!s.uvs));
      if (i>=0) times.push(performance.now()-start);
      for (const m of detached) m.geometry.dispose();
    }
    return { control, stages, resident:resident(), replay:stats(times), key:live.key, lite:d.lite,
      bytes:control ? undefined : live.bytes,
      surfaces:surfaces.length, prepared:surfaces.filter(s=>s.bounds).length,
      vertices:surfaces.reduce((n,m)=>n+m.ground.length,0),
      triangles:surfaces.reduce((n,m)=>n+m.index.length,0)/3,
      indexBytes:surfaces.reduce((n,m)=>n+m.index.byteLength,0),
      centers:d.buildings.chunks.reduce((n,c)=>n+c.center.byteLength+(c.wallQuads?.byteLength??0),0) };
  };
}
