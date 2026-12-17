import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';

const { CUTS, SCORE_AT, STRINGS, SPIDER_CUT, WRECK_AT, RETURN_AT, END, DOLLY, FIRST_BREATH, SNAP, STILL, RUN, FADE_AT, BLACK_AT, LOGO_AT,
  REX_BREATH, REX_FALL, BURST, HIT_DELAY, TANK_BLASTS, SIGNAL_LOSS, SIGNAL_SECONDS, DRAGON_FIRE, DRAGON_REACH, DRAGON_ROAR, DOLLY_TRAVEL, FINAL_FRAME, SPIDER_SHOTS, atPose, captionAt, frameAt, exchange, response } =
  await import('../src/rendering/intro/timeline.ts');

test('opening traffic is sparse, varies within lanes and keeps clearance across the shot', async () => {
  const { avenue } = await import('../src/rendering/intro/street.ts');
  const { disposeScene } = await import('../src/rendering/intro/geometry.ts');
  const scene = new THREE.Scene();
  const tree = new THREE.BoxGeometry();
  const road = avenue(scene, [new THREE.Group()], { wind: { value: 0 }, model: () => tree, material: new THREE.MeshBasicMaterial() });
  const cars = road.root.getObjectsByProperty('name', 'avenue-car');
  assert.equal(cars.length, 56);
  const lanes = [0, 1, 2, 3].map(i => cars.filter(c => Math.round(c.position.x / 3.9 + 1.5) === i));
  const initial = cars.map(c => c.position.z);
  for (let frame = 0; frame < 10.76 * 24; frame++) {
    road.update(frame / 24);
    for (const lane of lanes) {
      assert.equal(lane.length, 14);
      for (let i = 1; i < lane.length; i++) {
        assert.ok(Math.abs(lane[i].position.z - lane[i - 1].position.z) >= 8);
      }
    }
  }
  const distances = cars.slice(0, 14).map((car, i) => car.position.z - initial[i]);
  assert.ok(Math.max(...distances) - Math.min(...distances) > 10);
  disposeScene(scene);
});

test('the park pan and the fading summer light leave the shadow projection fixed', async t => {
  const { city } = await import('../src/rendering/intro/city.ts');
  const { disposeScene } = await import('../src/rendering/intro/geometry.ts');
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const backdrop = city(scene);
  t.after(() => { backdrop.dispose(); disposeScene(scene); });
  const key = scene.children.find(o => o.isDirectionalLight && o.castShadow);
  let matrix;
  for (let time = atPose(3.65); time < atPose(7.07); time += 1 / 24) {
    backdrop.light('summer', frameAt(time).t, camera, new THREE.Vector3(time, 0, -10));
    scene.updateMatrixWorld();
    key.shadow.updateMatrices(key);
    matrix ??= key.shadow.matrix.clone();
    assert.ok(matrix.equals(key.shadow.matrix));
  }
});

test('the pressure wave reaches the river after ignition and freezes with the action', async t => {
  const { waterfront } = await import('../src/rendering/intro/waterfront.ts');
  const { disposeScene } = await import('../src/rendering/intro/geometry.ts');
  const scene = new THREE.Scene(), bank = waterfront(scene);
  t.after(() => disposeScene(scene));
  const river = bank.root.getObjectByName('river');
  const spray = bank.root.getObjectByName('river-spray');
  const radius = river.material.uniforms.radius;
  assert.equal(spray.material.uniforms.radius, radius);
  bank.update(frameAt(FIRST_BREATH));
  assert.equal(radius.value, 0);
  assert.equal(spray.visible, false);
  bank.update(frameAt(FIRST_BREATH + .15));
  assert.ok(radius.value > 0 && !spray.visible);
  bank.update(frameAt(SNAP));
  const held = radius.value;
  assert.ok(held > 200 && spray.visible);
  bank.update(frameAt(STILL));
  assert.equal(radius.value, held);
  bank.update(frameAt(DOLLY));
  assert.equal(radius.value, 0);
  assert.equal(spray.visible, false);
});

test('a fresh rex scar vents briefly from the moving plate and clears on rewind', async () => {
  const { impactScars } = await import('../src/rendering/intro/impactScars.ts');
  const root = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 2), new THREE.MeshPhongMaterial());
  root.add(plate);
  const scars = impactScars(root);
  const hit = () => scars.hit('one', .1, new THREE.Vector3(1, 0, 5), new THREE.Vector3(1, 0, 0), 2);
  scars.update(5);
  hit();
  hit();
  const puff = root.getObjectByName('rex-smoke');
  assert.equal(puff.material.uniforms.ember.value, 0);
  assert.equal(root.getObjectsByProperty('name', 'rex-smoke').length, 1);
  assert.equal(puff.parent.name, 'rex-impact');
  plate.position.y = 3;
  assert.ok(puff.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(1, 3, 1.12)) < 1e-6);
  const opacity = puff.material.uniforms.uHaze;
  const initial = opacity.value;
  scars.update(6.3);
  assert.ok(opacity.value > 0 && opacity.value < initial);
  assert.ok(puff.parent, 'smoke outlasts the flash');
  hit();
  assert.equal(opacity.value, initial);
  assert.equal(root.getObjectByName('rex-smoke'), puff, 'repeat hit keeps the same rising plume');
  scars.update(9.7);
  assert.equal(puff.parent, null);
  assert.ok(root.getObjectByName('rex-impact'));
  hit();
  assert.ok(root.getObjectByName('rex-smoke'), 'a cooled hole vents again on a new hit');
  assert.equal(root.getObjectsByProperty('name', 'rex-impact').length, 1);
  scars.update(9.75, 1);
  assert.equal(root.getObjectByName('rex-smoke'), undefined, 'the cut extinguishes old smoke');
  assert.ok(root.getObjectByName('rex-impact').material.uniforms.struck.value < 0);
  scars.hit('lit', 0, new THREE.Vector3(-1, 3, 5), new THREE.Vector3(-1, 3, 0), 2, true);
  const lit = root.getObjectByName('rex-smoke').material.uniforms;
  scars.update(10.03, 1);
  assert.equal(lit.ember.value, 1);
  assert.ok(Math.abs(lit.uTime.value - .28) < 1e-6);
  scars.update(10.75, 1);
  assert.equal(lit.ember.value, 0);
  assert.ok(lit.uHaze.value > 0, 'smoke trails off after the little flame goes out');
  scars.update(0);
  assert.equal(root.getObjectByName('rex-impact'), undefined);
  scars.update(5);
  hit();
  assert.ok(root.getObjectByName('rex-smoke'));
  scars.update(-1);
  assert.equal(root.getObjectByName('rex-smoke'), undefined);
  plate.geometry.dispose();
  plate.material.dispose();
});

test('fixed-rate exports share the epigraph and end on the same sample as the mix', async () => {
  const { FRAMES, FPS, RATE, SAMPLES, frameSeconds } = await import('../scripts/intro/format.ts');
  const { EPIGRAPH_SECONDS } = await import('../src/rendering/intro/timeline.ts');
  assert.equal(frameSeconds(0), -EPIGRAPH_SECONDS);
  assert.ok(frameSeconds(FRAMES - 1) < END && frameSeconds(FRAMES) >= END);
  assert.ok(Math.abs(SAMPLES - FRAMES * RATE / FPS) <= .5);
});

test('one language-neutral master or one review copy share the same overlay clock', async () => {
  const { exportProfile, FRAMES, FPS } = await import('../scripts/intro/format.ts');
  const { storyAt, EPIGRAPH_SECONDS } = await import('../src/rendering/intro/timeline.ts');
  const master = exportProfile('test');
  assert.equal(master.file, 'Omni-Rider-Intro-test.mp4');
  assert.equal(master.suffix, '');
  assert.equal(master.language, 'und');
  for (const lang of ['ru', 'en', 'pt']) {
    const review = exportProfile('test', '--' + lang);
    assert.equal(review.file, 'Omni-Rider-Intro-' + lang.toUpperCase() + '-test.mp4');
    assert.equal(review.suffix, '&lang=' + lang);
  }
  assert.throws(() => exportProfile('test', '--both'));
  assert.equal(storyAt(0), undefined);
  assert.equal(storyAt(3)?.key, 'story.epigraph');
  assert.equal(storyAt(7.24)?.key, 'story.0');
  assert.equal(storyAt(18.4), undefined, 'REC is part of the picture, not a caption');
  assert.equal(storyAt(64.12)?.key, 'story.present');
  assert.equal(storyAt(75.7), undefined);
  const keys = new Set();
  for (let i = 0; i < FRAMES; i++) {
    const seconds = i / FPS;
    const cue = storyAt(seconds);
    if (!cue) continue;
    assert.ok(cue.opacity > 0 && cue.opacity <= 1);
    if (cue.key !== 'story.epigraph') {
      const { shot } = frameAt(seconds - EPIGRAPH_SECONDS);
      assert.deepEqual([cue.key, cue.position], captionAt(shot));
    }
    keys.add(cue.key);
  }
  assert.equal(keys.size, 11);
});

test('each cut lands on a score cue and all frames can be mapped back to the audio clock', () => {
  for (const { shot, time, pose } of CUTS) {
    assert.equal(frameAt(time).shot, shot);
    assert.equal(frameAt(time).opacity, shot === 'flyby' || shot === 'invasion' ? 1 : 0);
    assert.equal(atPose(pose), time);
  }
  let previous = -1;
  for (let t = 0; t < END; t += 1 / 60) {
    const f = frameAt(t);
    assert.ok(f.t > previous && f.u >= 0 && f.u <= 1 && f.opacity >= 0 && f.opacity <= 1);
    assert.ok(Math.abs(atPose(f.t) - t) < 1e-8);
    previous = f.t;
  }
  assert.equal(CUTS.length, 9);
  for (const [i, { time }] of CUTS.entries()) {
    assert.ok((CUTS[i + 1]?.time ?? END) - time >= 4);
    if (CUTS[i].shot === 'flyby') {
      for (let dt = -.55; dt < .55; dt += .02) assert.equal(frameAt(time + dt).opacity, 1);
    } else if (CUTS[i].shot === 'invasion') {
      for (let dt = -.3; dt < .3; dt += .02) assert.ok(frameAt(time + dt).dropout, 'cut hidden by static');
    } else if (i) {
      assert.ok(frameAt(time - .23).opacity < .5);
      assert.ok(frameAt(time + .23).opacity < .5);
    }
  }
  assert.equal(frameAt(SCORE_AT + 14.39).shot, 'invasion');
  assert.equal(frameAt(SCORE_AT + 18.49).shot, 'flyby');
  assert.equal(frameAt(WRECK_AT).shot, 'lastStand');
  assert.equal(frameAt(RETURN_AT).shot, 'runway');
  assert.equal(frameAt(SCORE_AT + 40.06).shot, 'together');
  assert.equal(frameAt(SCORE_AT + 57.8).shot, 'bite');
  assert.equal(frameAt(END).opacity, 0);
  assert.equal(frameAt(END).logoOpacity, 1);
});

test('traffic and a single air strike stay in sync, with continuous music through the wreck', async t => {
  const { introSound } = await import('../src/rendering/intro/score.ts');
  const { CLIPS } = await import('../src/audio/clips.ts');
  const starts = [];
  const param = () => ({ ramps: [], setValueAtTime() {}, linearRampToValueAtTime(value, t) { this.ramps.push([value, t - 3]); } });
  const connect = next => next;
  const original = globalThis.window;
  const originalContext = globalThis.AudioContext;
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
    if (originalContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalContext;
  });
  globalThis.window = { AudioContext: class {
    currentTime = 3;
    sampleRate = 48000;
    createBuffer(channels, length, rate) {
      const channel = new Float32Array(length);
      return { duration: length / rate, url: 'generated', getChannelData: () => channel };
    }
    createBiquadFilter() { return { connect, frequency: param(), Q: param() }; }
    createConvolver() { return { connect, disconnect() {} }; }
    createGain() { return { gain: param(), connect }; }
    createStereoPanner() { return { pan: param(), connect }; }
    createBufferSource() {
      return { playbackRate: param(), connect(next) { this.level ??= next.gain; return next; },
        start(at, offset) { this.cue = { at: at - 3, url: this.buffer.url, offset, rate: this.playbackRate.value, loop: this.loop, level: this.level }; starts.push(this.cue); },
        stop(at) { if (at != null) this.cue.end = at - 3; } };
    }
    decodeAudioData(url) { return { url, duration: 58.7735, sampleRate: 100, getChannelData: () => new Float32Array(20) }; }
  } };
  globalThis.AudioContext = window.AudioContext;
  t.mock.method(globalThis, 'fetch', async url => ({ ok: true, arrayBuffer: async () => url }));
  const sound = introSound(.55, new AbortController().signal);
  await sound.ready;
  sound.playFrom(0);
  const early = starts.filter(s => s.at < SCORE_AT);
  assert.ok(!starts.some(s => s.url.endsWith('/sirens.mp3')));
  const honks = early.filter(s => s.offset === CLIPS.horn[1]);
  assert.equal(honks.length, 3);
  assert.ok(honks[0].end < honks[1].at && honks[1].end - honks[0].at < .75);
  assert.ok(honks[1].end - honks[1].at > .35);
  assert.ok(honks[2].rate < honks[0].rate && honks[2].end - honks[2].at > .95);
  const growl = starts.find(s => s.url.endsWith('/monster-roar.mp3') && s.at >= WRECK_AT);
  assert.ok(growl.at < WRECK_AT + .15 && growl.end <= atPose(REX_BREATH[1].start));
  const generated = starts.filter(s => s.url === 'generated');
  assert.equal(generated.length, exchange.length - 2 + 1);
  assert.ok(Math.abs(generated[0].at - SIGNAL_LOSS) < 1e-8);
  assert.ok(Math.abs(generated[0].end - SIGNAL_LOSS - SIGNAL_SECONDS) < 1 / 48000);
  for (const [i, [pose]] of exchange.slice(2).entries()) {
    const spark = generated[1 + i];
    assert.ok(Math.abs(spark.at - atPose(pose + HIT_DELAY)) < 1e-8);
    assert.ok(spark.end - spark.at < .25);
  }
  assert.ok(!starts.some(s => s.url.endsWith('/action.mp3') && s.offset === CLIPS.deploy[1]));
  assert.ok(early.every(s => s.url.endsWith('/drive.mp3')));
  assert.equal(early.filter(s => s.offset === CLIPS['engine-cruise'][1]).length, 3);
  const launches = () => starts.filter(s => s.url.endsWith('/action.mp3') && s.offset === CLIPS['missile-launch'][1]);
  assert.ok(Math.abs(launches()[0].at - atPose(18.8)) < 1e-8);
  assert.ok(launches().filter(s => s.at < RETURN_AT).every(s => Math.abs(s.at - atPose(18.8)) < .43));
  const score = () => starts.filter(s => s.url.endsWith('/theme.mp3'));
  assert.equal(score().length, 1);
  const [track] = score();
  assert.equal(track.at, SCORE_AT);
  assert.equal(track.offset, 0);
  assert.equal(track.rate, 1);
  assert.equal(track.loop, false);
  assert.ok(Math.abs(track.end - SCORE_AT - 58.7735) < .001 && track.end > STILL);
  const [full, down, low, up, back] = track.level.ramps;
  assert.equal(full[0], down[0]);
  assert.ok(low[0] < full[0] * .5 && up[0] === low[0] && back[0] === full[0]);
  assert.ok(down[1] < low[1] && low[1] < up[1] && up[1] < FIRST_BREATH && back[1] > FIRST_BREATH);
  const release = track.level.ramps.slice(5);
  assert.ok(release.length > 8 && track.end - release[0][1] > 2.3);
  assert.ok(release.every(([level], i) => !i || level < release[i - 1][0]));
  assert.equal(release.at(-1)[0], 0);
  assert.ok(starts.every(s => s.end < LOGO_AT));
  sound.stop();
  starts.length = 0;
  const resume = atPose(18.8) - .25;
  sound.playFrom(resume);
  assert.equal(launches()[0].at, .25);
  const theme = starts.find(s => s.url.endsWith('/theme.mp3'));
  assert.equal(theme.at, 0);
  assert.equal(theme.offset, resume - SCORE_AT);
  sound.stop();
  starts.length = 0;
  sound.playFrom(RETURN_AT + 4);
  assert.equal(score().length, 1);
  assert.equal(score()[0].offset, RETURN_AT + 4 - SCORE_AT);
  sound.stop();
  starts.length = 0;
  sound.playFrom(FIRST_BREATH - .1);
  const resumed = score()[0].level.ramps;
  assert.equal(resumed[0][0], low[0]);
  assert.ok(resumed[2][0] === full[0] && resumed[2][1] < .25);
});

test('the volley freezes at the bite, the dolly keeps moving and holds the last frame', () => {
  const snap = frameAt(SNAP);
  assert.equal(snap.shot, 'bite');
  assert.equal(frameAt(DOLLY).pull, 0);
  assert.equal(DOLLY, atPose(DRAGON_REACH));
  const firstBreath = atPose(DRAGON_FIRE[1]);
  assert.equal(frameAt(firstBreath + .15).pull, 0, 'the lens holds still as the fire bursts out');
  assert.ok(frameAt(RUN + 1 / 24).pull * DOLLY_TRAVEL > .2, 'then starts back on reflex');
  assert.ok(RUN - firstBreath > .1 && RUN - firstBreath < .3);
  assert.ok(SNAP - RUN > 1.2 && snap.pull < .15, 'long shallow section while the fireball keeps pace');
  assert.ok(frameAt(STILL - .9).pull < .5, 'most of the escape comes late');
  const fire = DRAGON_FIRE.map(atPose).sort((a, b) => a - b);
  assert.ok(fire[1] - fire[0] > .13 && fire[2] - fire[1] > .13 && SNAP - fire[2] > .4);
  assert.ok(frameAt(SNAP - .36).pull > 0 && snap.pull < .2);
  assert.ok(frameAt(SNAP - .36).action < snap.action);
  for (let time = SNAP; time < END; time += 1 / 60) {
    const f = frameAt(time);
    assert.equal(f.action, snap.action);
    if (time < FADE_AT) assert.equal(f.opacity, 1);
    if (time >= BLACK_AT) assert.equal(f.opacity, 0);
    if (time <= LOGO_AT) assert.equal(f.logoOpacity, 0);
    assert.equal(f.opacity * f.logoOpacity, 0);
    assert.equal(f.pull === 1, time >= STILL);
  }
  assert.ok(FADE_AT - STILL > 1 && BLACK_AT - FADE_AT > 1 && LOGO_AT > BLACK_AT);
  assert.ok(frameAt(FADE_AT + .6).opacity > .4 && frameAt(FADE_AT + .6).opacity < .6);
  assert.ok(frameAt(LOGO_AT + .55).logoOpacity > .4 && frameAt(END - 1).logoOpacity === 1);
});

test('one continuous reaction in the park, without an edit, black frame or caption', () => {
  assert.equal(frameAt(SIGNAL_LOSS).opacity, 1);
  assert.equal(frameAt(SIGNAL_LOSS + .2).shot, 'park');
  assert.equal(frameAt(SIGNAL_LOSS + .73).opacity, 1);
  assert.ok(frameAt(SIGNAL_LOSS + .92).opacity < .5);
  assert.ok(frameAt(SIGNAL_LOSS + SIGNAL_SECONDS).opacity < .001);
  assert.equal(frameAt(SIGNAL_LOSS + SIGNAL_SECONDS + .38).opacity, 1);
  assert.equal(atPose(6.53), SCORE_AT + STRINGS);
  assert.ok(atPose(6.53) >= 20);
  for (let time = 11.6; time < atPose(7.54) + .5; time += .01) {
    const frame = frameAt(time);
    assert.equal(frame.shot, 'park');
    assert.equal(frame.opacity, 1);
  }
  for (const shot of ['park', 'strike', 'roar', 'bite']) assert.equal(captionAt(shot), undefined);
});

test('the distant sky softens behind the dragon, then the whole formation comes into focus', async () => {
  const { focusAt } = await import('../src/rendering/intro/lens.ts');
  const camera = new THREE.PerspectiveCamera(42, 16 / 9, .18, 2300);
  const focus = new THREE.Vector2();
  function blurAt(metres) {
    const depth = .5 + .5 * new THREE.Vector3(0, 0, -metres).project(camera).z;
    return Math.max(0, 1 - (1 - depth) * focus.x) * focus.y * 1080;
  }
  for (const { time } of CUTS) {
    focusAt(frameAt(time), camera, 45, focus);
    assert.equal(blurAt(12), 0);
    assert.ok(blurAt(1800) > 1);
  }
  focusAt(frameAt(atPose(55.8)), camera, 45, focus);
  assert.equal(blurAt(90), 0, 'horns and wings stay sharp');
  assert.ok(blurAt(1800) > 10, 'the vortex is well out of focus');
  focusAt(frameAt(STILL), camera, 220, focus);
  assert.equal(blurAt(310), 0, 'the full formation and all three heads are in range');
  assert.ok(blurAt(1800) < 2);
});

test('only rapid moves use the shutter, and the freeze, captions and title stay clean', async () => {
  const { shutterAt } = await import('../src/rendering/intro/lens.ts');
  const exposure = new THREE.Vector4();
  for (const t of [20.32, 27.3, 28.6, 30.45, 40.62, (SNAP + STILL) / 2]) {
    shutterAt(frameAt(t), exposure);
    assert.ok(exposure.length() > .001 && exposure.length() < .05);
  }
  for (const t of [1, 15, 20.06, 21.62, 25.3, SPIDER_CUT, 34, 49, 56.9, SNAP, STILL, LOGO_AT, END]) {
    shutterAt(frameAt(t), exposure);
    assert.equal(exposure.length(), 0, 'at ' + t);
  }
});

test('humans fire first and mistake the machines for a second wave before we learn who built them', async () => {
  assert.ok(exchange[0][0] < response[0][0]);
  assert.equal(exchange.filter(([time]) => time < response[0][0]).length, 5);
  assert.ok(atPose(exchange[0][0]) - RETURN_AT > 3.6);
  assert.ok(atPose(response.at(-1)[0] + BURST.at(-1)) - atPose(exchange[0][0]) > 5.5);
  assert.equal(new Set(response.map(([, , j]) => j)).size, 4);
  assert.ok(BURST.length >= 3);
  for (const [t, , j] of response) {
    assert.ok(exchange.every(([start, i]) => i !== j || start < t + HIT_DELAY));
  }
  assert.equal(frameAt(atPose(response.at(-1)[0])).shot, 'crossfire');
  assert.ok(CUTS.some(c => c.shot === 'together'));
  const { MESSAGES } = await import('../src/i18n/messages.ts');
  const lines = ['invasion', 'flyby', 'lastStand', 'runway', 'warning', 'crossfire', 'together', 'rescue', 'circle'].map(s => captionAt(s)[0]);
  assert.equal(captionAt('lastStand')[0], captionAt('wreck')[0]);
  assert.equal(captionAt('together')[0], captionAt('fall')[0]);
  for (const lang of ['ru', 'pt', 'en']) assert.ok(lines.every(k => MESSAGES[lang][k]));
  assert.deepEqual(lines.map(k => MESSAGES.ru[k]), [
    'Потом пришли они. Робомонстры из космоса.',
    'Военные бросили на них все силы.', 'Но наше оружие почти не причиняло им вреда.',
    'Следом пришли машины. Машины из будущего.', 'Поначалу мы приняли их за вторую волну Вторжения.',
    'Но это мы сами построили их сто лет спустя.', 'Должны были построить.',
    'Машины пришли на помощь своим создателям.', 'Ведь их настоящее теперь зависело от нашего.',
  ]);
});

test('the game rigs keep finite poses, the low camera looks up then reveals the formation, the dragon bites last', async t => {
  const { loadSculptureParts } = await import('../src/rendering/mech/walkerParts.ts');
  for (const [part, path] of [['walker', 'walker'], ['tank', 'tank'], ['battleTank', 'battle-tank']]) {
    await loadSculptureParts(part, async () => {
      const buf = await readFile(new URL('../public/models/mech/' + path + '.glb', import.meta.url));
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    });
  }
  const { cast } = await import('../src/rendering/intro/cast.ts');
  const { Cues } = await import('../src/rendering/intro/effects.ts');
  const { invasion } = await import('../src/rendering/intro/invasion.ts');
  const { arrival } = await import('../src/rendering/intro/arrival.ts');
  const { alliance } = await import('../src/rendering/intro/alliance.ts');
  const { FORMATION, FRONT_Z, posts, ranks } = await import('../src/rendering/intro/formation.ts');
  const { disposeScene } = await import('../src/rendering/intro/geometry.ts');
  const scene = new THREE.Scene(), fx = new Cues(scene);
  const crew = cast(scene, { engine: new THREE.Group(), police: new THREE.Group(), patrol: new THREE.Group(), traffic: [] });
  const lead = crew.planes[1] = t.mock.fn(crew.planes[1]);
  const fighter = crew.planes[0] = t.mock.fn(crew.planes[0]);
  const fireEngine = crew.backupTruck = t.mock.fn(crew.backupTruck);
  const flightTimes = [];
  const projection = new THREE.PerspectiveCamera(42, 16 / 9, .18, 2300);
  const eye = new THREE.Vector3(), gaze = new THREE.Vector3(), shots = new Map();
  const camera = (at, look, fov, roll = 0) => {
    assert.ok(at.distanceTo(look) > 0 && Number.isFinite(at.distanceTo(look)) && fov > 0);
    eye.copy(at);
    gaze.copy(look);
    projection.position.copy(at);
    projection.lookAt(look);
    projection.rotateZ(roll);
    projection.fov = fov;
    projection.updateProjectionMatrix();
    projection.updateMatrixWorld();
  };
  const attack = invasion(scene, crew, fx, camera), gate = arrival(scene, crew, fx, camera), finale = alliance(scene, crew, fx, camera);
  t.after(() => { crew.dispose(); fx.dispose(); attack.dispose(); gate.dispose(); finale.dispose(); disposeScene(scene); });
  const approach = [];
  const pursuit = [];
  const roarAngles = [];
  const shells = scene.getObjectByName('tank-shells');
  const spiral = [];
  const guard = gate.root.children.find(child => child.userData.beacon && child.renderOrder === 9);
  const jet = attack.root.getObjectByName('rex-breath');
  const wreckFire = attack.root.getObjectByName('fighter-wreck-fire');
  const fireball = attack.root.getObjectByName('worm-fireball');
  let throwing = false, throws = 0;
  let wreckPose;
  const windowFires = finale.rescue.getObjectsByProperty('name', 'window-fire');
  assert.equal(windowFires.length, 3);
  for (const [i, fire] of windowFires.entries()) {
    const sill = i ? 12.78 : 8.78;
    const root = fire.position.y + fire.scale.y * fire.children[0].geometry.attributes.position.getY(0);
    assert.ok(root < sill && root > sill - .3);
    assert.ok(fire.position.z < -19.455 && fire.position.z > -19.74);
  }
  const marks = new Map();
  const water = finale.rescue.getObjectByName('rescue-water');
  const wetWindows = new Set();
  const pulses = attack.root.getObjectsByProperty('name', 'spider-pulse');
  const tilted = new Set();
  const airborne = [0, 0, 0, 0];
  assert.equal(pulses.length, 2);
  const breaths = new Set();
  const breathingHeads = new Set();
  const hotHeads = new Set();
  function checkBreath(volume, throat, head, jaw, depth) {
    const root = volume.localToWorld(new THREE.Vector3(0, 0, -volume.material.uniforms.uTail.value));
    const source = throat.getWorldPosition(new THREE.Vector3());
    const axis = volume.getWorldDirection(new THREE.Vector3());
    assert.ok(root.distanceTo(source) < 1e-4, 'jet begins in the throat');
    const upper = jaw.parent.getWorldDirection(new THREE.Vector3());
    const lower = jaw.getWorldDirection(new THREE.Vector3());
    const middle = upper.add(lower).normalize();
    const hinge = jaw.getWorldPosition(new THREE.Vector3());
    const scale = head.getWorldScale(new THREE.Vector3()).z;
    const opening = hinge.addScaledVector(middle, depth * scale);
    const ray = new THREE.Ray(source, axis);
    assert.ok(ray.distanceToPoint(opening) / scale < .075, 'centreline crosses midway between the teeth');
  }
  const shields = new Set(), parked = new Map(), run = [];
  const centre = crew.dragon.heads[1].mouth;
  const lastHead = new Map();
  function checkTurn(head, limit) {
    const pose = head.getWorldQuaternion(new THREE.Quaternion());
    const previous = lastHead.get(head);
    if (previous) assert.ok(previous.angleTo(pose) < limit, 'continuous turn within the shot');
    lastHead.set(head, pose);
  }
  const { QUAY_EDGE } = await import('../src/rendering/intro/waterfront.ts');
  let bite = false;
  for (let time = atPose(8.78); time < END; time += 1 / 12) {
    const f = frameAt(time);
    const prior = frameAt(time - 1 / 12);
    if (f.chapter === 2) flightTimes.push(time);
    if (time >= SNAP && prior.time < SNAP) {
      t.mock.method(fx, 'light');
      t.mock.method(fx, 'bolt');
      t.mock.method(fx, 'shell');
    }
    if (prior.time >= SNAP) finale.waterfrontView(f);
    else {
      crew.reset();
      fx.reset();
      const dt = f.action - prior.action;
      if (f.chapter < 4) attack.update(f, dt);
      else if (f.t < 42.6) gate.update(f, dt);
      else finale.update(f, dt, eye);
    }
    if (time > atPose(SPIDER_SHOTS[1]) && time < SPIDER_CUT - .12) {
      assert.ok(pulses.every(p => p.visible && p.scale.x > .7));
      const [a, b] = pulses.map(p => p.position.clone().project(projection));
      assert.ok(b.x - a.x > .06, 'two distinct pulses before the flash');
    }
    if (f.chapter === 5 && time < SNAP) assert.equal(eye.y, 1.63, 'keep the viewer on the ground');
    if (f.shot === 'circle') {
      assert.ok(eye.z < -14);
      assert.ok(gaze.y - eye.y > 20);
    }
    if (f.shot === 'lastStand' || f.shot === 'wreck') checkTurn(crew.dino.model.dino.head, .4);
    if (f.chapter === 5 && f.t > 56 && time < SNAP) {
      for (const { head } of crew.dragon.heads) checkTurn(head, .5);
    }
    if (f.shot === 'roar') roarAngles.push(projection.getWorldDirection(new THREE.Vector3()));
    if (f.shot === 'lastStand' || f.shot === 'wreck') {
      const aircraft = fighter.mock.calls.at(-1).result;
      aircraft.updateWorldMatrix(true, false);
      wreckPose ??= aircraft.matrixWorld.clone();
      assert.ok(aircraft.visible && aircraft.matrixWorld.equals(wreckPose), 'the wreck is planted from the first frame');
      const anchor = aircraft.worldToLocal(wreckFire.getWorldPosition(new THREE.Vector3()));
      assert.ok(wreckFire.visible && anchor.distanceTo(new THREE.Vector3(0, .99, -1.71)) < 1e-5);
      assert.ok(wreckFire.quaternion.angleTo(aircraft.quaternion) < 1e-5);
      if (fireball.visible && !throwing) throws++;
      throwing = fireball.visible;
      const climb = crew.lizard.rig.model.root.parent.position.y;
      if (f.t > 26.2 && f.t < 26.7) assert.ok(climb > 2.8, 'rise over the wreck');
      if (f.t > 28.5) assert.equal(climb, 0, 'back on the tarmac');
    }
    if (f.chapter < 4 || f.shot === 'together' || f.shot === 'fall') {
      const scars = crew.dino.model.root.getObjectsByProperty('name', 'rex-impact');
      if (f.t < 20.32) assert.equal(scars.length, 0);
      if (f.shot === 'wreck') assert.ok(scars.length >= 4, 'air strike left persistent damage');
      if (f.t > 46) assert.ok(scars.length >= 8, 'new impacts in the street fight');
      for (const scar of scars) {
        assert.ok(scar.parent.isMesh && scar.geometry.attributes.position.count > 0);
        if (marks.has(scar)) assert.equal(scar.parent, marks.get(scar));
        marks.set(scar, scar.parent);
      }
    }
    if (f.shot === 'rescue') {
      const mech = crew.walkers.find(m => m.model.root.parent.visible);
      assert.ok(mech && mech.rig.aimError < .08, 'already facing the windows when the shot opens');
      assert.ok(water.visible);
      const g = water.geometry;
      wetWindows.clear();
      for (let k = 0; k < g.drawRange.count; k += 6) {
        const tip = g.index.getX(k + 5);
        const point = new THREE.Vector3().fromBufferAttribute(g.attributes.position, tip);
        if (point.z > -19) continue;
        if (point.y < 12 && point.x < -2) wetWindows.add('lower');
        if (point.y > 13 && Math.abs(point.x) < 1.5) wetWindows.add('centre');
        if (point.y > 13 && Math.abs(point.x - 4) < 1.5) wetWindows.add('right');
      }
      assert.equal(wetWindows.size, 3, 'all three streams reach separate windows');
      assert.equal(scene.getObjectsByProperty('name', 'intro-patrol').filter(c => c.visible).length, 5);
    }
    if (f.chapter >= 1 && f.chapter <= 3 && jet.visible) {
      const source = REX_BREATH.find(({ start, end }) => f.t > start && f.t < end);
      assert.ok(source);
      breaths.add(source);
      const axis = jet.position.clone().sub(crew.dino.muzzle()).normalize();
      assert.ok(axis.dot(crew.dino.model.dino.head.getWorldDirection(new THREE.Vector3())) > .999);
      if (f.t > source.start + .15 && f.t < source.end - .48) {
        const { head, jaw } = crew.dino.model.dino;
        checkBreath(jet, crew.dino.model.mgMuzzles[0], head, jaw, 1.94);
      }
    }
    if (f.chapter === 5 && time < SNAP) {
      for (const [i, { throat }] of crew.dragon.heads.entries()) {
        const heat = throat.getObjectByName('dragon-heat-' + i);
        assert.ok(!heat.visible || time > atPose(DRAGON_FIRE[i]) - 1);
        if (time < atPose(DRAGON_FIRE[i]) && heat.visible && heat.material.uniforms.intensity.value > .9) hotHeads.add(i);
      }
    }
    if (f.shot === 'bite' && time <= STILL) {
      const tip = finale.crowd.getObjectByName('dragon-breath-1');
      if (tip.visible) pursuit.push(tip.scale.x / tip.position.distanceTo(eye) / Math.tan(projection.fov * Math.PI / 360));
      if (time >= SNAP - .5) {
        const screen = tip.position.clone().project(projection);
        assert.ok(tip.position.z < eye.z && Math.abs(screen.x) < .04 && Math.abs(screen.y) < .55,
          'the fire stays in front of the retreating lens and on the centreline through the flash');
      }
      for (const [i, { throat, head, jaw }] of crew.dragon.heads.entries()) {
        const fire = finale.crowd.getObjectByName('dragon-breath-' + i);
        if (!fire.visible) continue;
        checkBreath(fire, throat, head, jaw, 2.4);
        breathingHeads.add(i);
      }
    }
    if (f.shot === 'runway' && f.t > 32 && f.t < 33) {
      assert.ok(eye.z < 8, 'the visitors are seen first from near the portal');
    }
    if (f.t >= exchange[0][0] && f.t < 42.6) {
      for (const [start, i] of exchange) {
        const age = f.t - start;
        if (age < 0 || age >= HIT_DELAY) continue;
        assert.equal(shells.count, 1);
        assert.ok(crew.tanks[i].model.arms[0].position.z < 0, 'visible recoil on the tank');
        if (f.t < response[0][0]) assert.equal(fx.streakCount, 0, 'no laser from the tank');
      }
      for (const tank of crew.tanks.slice(0, 4)) {
        if (tank.model.cabin.position.y > .26) airborne[crew.tanks.indexOf(tank)]++;
        if (tank.model.cabin.position.y > .7) tilted.add(tank);
        for (const visitor of [...crew.walkers.slice(0, 3), crew.heavy[0]]) {
          assert.ok(tank.model.root.parent.position.z - visitor.model.root.parent.position.z >= 50);
        }
      }
      if (f.t < 35.1) assert.ok(eye.x > 70 && eye.y > 10, 'first shot visible from the side');
      const visitors = [crew.walkers[0], crew.walkers[1], crew.heavy[0], crew.walkers[2]];
      const node = u => u.model.root.parent;
      const side = u => node(u).position.clone().project(projection).x;
      assert.ok(crew.tanks.slice(0, 4).every(u => side(u) < -.15 && side(u) > -1), 'tanks screen left at ' + f.t);
      assert.ok(visitors.every(u => side(u) > .1 && side(u) < 1), 'visitors screen right at ' + f.t);
      if (f.t < exchange[2][0] - .1) assert.ok(!guard.visible);
      if (guard.visible) {
        const owner = visitors.findIndex(u => Math.abs(node(u).position.x - guard.position.x) < .001);
        assert.ok(owner >= 0);
        shields.add(owner);
      }
      for (const [start, , j] of response) {
        if (f.t < start + HIT_DELAY + .34) continue;
        const position = node(crew.tanks[j]).position;
        if (parked.has(j)) assert.ok(parked.get(j).equals(position));
        parked.set(j, position.clone());
      }
    }
    if (f.t > 46.21 && f.t < 48.26) run.push(crew.dino.model.root.parent.position.clone());
    if (f.t >= 30.5 && f.t < 42.6) spiral.push(eye.clone());
    if (time > DOLLY - .5 && prior.time < SNAP) {
      approach.push({ lens: eye.z, jaw: centre.getWorldPosition(new THREE.Vector3()).z });
    }
    if (!shots.has(f.shot)) shots.set(f.shot, []);
    shots.get(f.shot).push(eye.clone());
    if (crew.dragon.biteState()) {
      assert.equal(f.shot, 'bite');
      bite = true;
    }
  }
  for (const [shot, positions] of shots) {
    if (shot === 'roar') {
      assert.ok(roarAngles[0].angleTo(roarAngles.at(-1)) > .04, 'tilt up with the head');
      continue;
    }
    assert.ok(positions[0].distanceTo(positions.at(-1)) > .2, 'camera moves in ' + shot);
  }
  assert.equal(throws, 3, 'three separate lobs from the worm');
  const flight = lead.mock.calls.map(call => call.arguments).filter(args => !args[4]);
  const roll = flight.map(args => args[2]);
  assert.ok(Math.max(...roll) - Math.min(...roll) > 2 * Math.PI - .3);
  const at = flightTimes[flight.findIndex(args => args[5] === 1)];
  assert.ok(Math.abs(at - atPose(18.8)) < 1 / 12);
  assert.ok(flight.every(args => args[5] <= 1));
  const frozen = shots.get('bite');
  const patrols = scene.getObjectsByProperty('name', 'intro-patrol');
  const engine = fireEngine.mock.calls.at(-1).result;
  const troops = [...crew.walkers, ...crew.tanks, ...crew.heavy].map(unit => unit.model.root.parent);
  assert.deepEqual(troops.map(node => node.visible), ranks.map(Boolean), 'whoever has a place in the ranks is there');
  const rear = Math.max(...troops.filter(node => node.visible).map(node => node.position.z));
  const truck = engine.position.clone().project(projection);
  assert.ok(engine.visible && Math.abs(truck.x) < .1 && truck.y > -1 && truck.y < -.7, 'the fire engine closes the lane in the middle');
  assert.deepEqual(patrols.map(car => car.visible), posts.map(Boolean));
  const line = patrols.filter(car => car.visible);
  assert.ok(line.some(car => car.position.x < 0) && line.some(car => car.position.x > 0));
  for (const car of line) {
    const { y } = car.position.clone().project(projection);
    assert.ok(car.position.z > rear, 'parked behind the rear rank');
    assert.ok(y > -1.04 && y < -.9, 'along the bottom edge of the frame');
    if (car === patrols[9] || car === patrols[8]) assert.ok(car.getWorldDirection(new THREE.Vector3()).z < -.7, 'face the battle');
  }
  // Measure only the visible armour. The full rig also includes hidden geometry.
  const clip = new THREE.Matrix4().multiplyMatrices(projection.projectionMatrix, projection.matrixWorldInverse);
  const heads = crew.dragon.heads.map(({ mouth }) => mouth.getWorldPosition(new THREE.Vector3()).project(projection));
  assert.ok(heads.every(p => Math.abs(p.x) < .34 && p.y > .15 && p.y < .65));
  assert.ok(heads[2].x - heads[0].x > .43, 'the dragon still fills the upper centre');
  const flanks = [];
  for (const { model } of [...crew.walkers, ...crew.tanks, ...crew.heavy]) {
    if (!model.root.parent.visible) continue;
    const box = new THREE.Box3(), point = new THREE.Vector3();
    model.root.updateWorldMatrix(true, true);
    model.root.traverseVisible(mesh => {
      if (!mesh.isMesh) return;
      const m = new THREE.Matrix4().multiplyMatrices(clip, mesh.matrixWorld);
      const vertices = mesh.geometry.attributes.position;
      for (let i = 0; i < vertices.count; i++) box.expandByPoint(point.fromBufferAttribute(vertices, i).applyMatrix4(m));
    });
    const { min, max } = box;
    if (crew.tanks.some(unit => unit.model === model)) assert.ok(min.x > -1 && max.x < 1 && max.y < 0, 'tanks stay in the lower frame');
    for (const p of heads) {
      assert.ok(max.x < p.x - .075 || min.x > p.x + .075 || max.y < p.y - .07, 'no silhouette across a head');
    }
    if (max.y - min.y > 1) flanks.push(Math.sign(min.x));
  }
  assert.ok(flanks.includes(-1) && flanks.includes(1), 'a mech over half the frame high on either side');
  const wings = crew.dragon.root.getObjectsByProperty('name', 'dragon-wing');
  assert.equal(wings.length, 2);
  for (const wing of wings) {
    const part = name => wing.getObjectByName('dragon-wing-' + name);
    assert.ok(part('wrist').position.y - part('elbow').position.y > 3.7);
    const tips = [2, 3, 4, 5].map(i => {
      const finger = part('finger' + i);
      return finger.rotation.z + finger.getObjectByName('dragon-wing-tip').rotation.z;
    });
    assert.ok(tips.every((a, i) => a < (i ? tips[i - 1] : 0)), 'each fingertip curves down');
    const skin = part('fan').geometry.getAttribute('position');
    assert.ok(skin.array.every(Number.isFinite));
  }
  for (let i = 1; i < spiral.length; i++) {
    const r = p => Math.hypot(p.x, p.z - 69);
    assert.ok(r(spiral[i]) > r(spiral[i - 1]));
  }
  assert.ok(spiral[0].x < 0 && spiral.at(-1).x > 90);
  assert.ok(spiral.at(-1).y > 35);
  assert.equal(shields.size, 4);
  assert.equal(parked.size, 4);
  assert.equal(breaths.size, 2);
  assert.equal(tilted.size, 2);
  for (const { index, delay, flight } of TANK_BLASTS) {
    const start = response.find(([, , j]) => j === index)[0] + HIT_DELAY + delay;
    const duration = atPose(start + flight) - atPose(start);
    assert.ok(Math.abs(duration - (index === 0 ? .88 : .67)) < .02);
    assert.ok(Math.abs(airborne[index] / 12 - duration) < .14, 'the turret stays aloft for the full arc');
  }
  assert.ok(crew.tanks.every(t => t.model.cabin.position.length() === 0));
  assert.equal(gate.root.getObjectsByProperty('name', 'runway-fire').filter(f => f.visible).length, 4);
  assert.deepEqual([...wetWindows], ['lower', 'centre', 'right']);
  assert.ok(run.at(-1).z > run[0].z + 20);
  assert.ok(run.at(-1).x < run[0].x - 12);
  assert.ok(frozen.every(p => p.x === 0 && p.y >= 1.63) && frozen.at(-1).y > 4, 'rise gently through the ranks');
  assert.ok(Math.abs(frozen.at(-1).z - shots.get('roar')[0].z - DOLLY_TRAVEL + FINAL_FRAME.forward) < .4);
  assert.ok(frozen.at(-1).equals(frozen.at(-20)));
  for (const foot of crew.dragon.feet.slice(-2)) {
    const at = foot.getWorldPosition(new THREE.Vector3());
    assert.ok(Math.abs(at.y) < .01 && at.z > QUAY_EDGE + 40);
  }
  const distances = [];
  // Hold the normal camera arc fixed to measure just the roar impulse.
  const roar = frameAt(atPose(DRAGON_ROAR));
  const jolt = dt => {
    finale.waterfrontView({ ...roar, time: roar.time + dt });
    return Math.atan2(gaze.y - eye.y, eye.z - gaze.z);
  };
  const pitch = jolt(0);
  assert.equal(jolt(.04), pitch);
  assert.ok(pitch - jolt(.13) > .002 && pitch - jolt(.13) < .005);
  assert.ok(jolt(.27) > pitch && jolt(.27) - pitch < .0015);
  assert.equal(jolt(.4), pitch);
  // Measure the change on screen, even when the neck is moving towards us.
  const shoulderSpan = time => {
    finale.waterfrontView(frameAt(time));
    const side = x => new THREE.Vector3(x, 42, -80).project(projection).x;
    return side(20) - side(-20);
  };
  const atIgnition = shoulderSpan(atPose(DRAGON_FIRE[1]));
  const underway = shoulderSpan(RUN + .3);
  assert.ok(underway < .78 * atIgnition, 'open the frame visibly as the operator starts back');
  assert.ok(shoulderSpan(RUN + 1) < .85 * underway, 'keep backing out as the flame grows');
  let lastSpan = Infinity;
  for (let i = 0; i <= 240; i++) {
    const time = DOLLY + i * (STILL - DOLLY) / 240;
    finale.waterfrontView(frameAt(time));
    distances.push(eye.z);
    if (time < SNAP) continue;
    const mouths = crew.dragon.heads.map(({ mouth }) => mouth.getWorldPosition(new THREE.Vector3()).project(projection));
    const span = mouths[2].x - mouths[0].x;
    assert.ok(span < lastSpan, 'no optical reversal during the retreat');
    lastSpan = span;
  }
  const steps = distances.slice(1).map((z, i) => z - distances[i]);
  assert.ok(steps.slice(0, steps.findIndex(v => v > 0)).every(v => v === 0), 'hold still until the reflex');
  const speeds = steps.slice(steps.findIndex(v => v > 0));
  const peak = speeds.indexOf(Math.max(...speeds));
  assert.ok(peak / speeds.length > .7 && peak / speeds.length < .85, 'one late surge');
  assert.ok(speeds.at(-1) < speeds[peak] * .01, 'ease all the way to rest');
  assert.ok(speeds.every((v, i) => v > 0 && (!i || (i <= peak ? v > speeds[i-1] : v < speeds[i-1]))));
  const pace = pursuit.findIndex(p => p > .7), held = pursuit.slice(pace, pace + 10);
  assert.ok(held.every(p => p > .7 && p < 1.1) && Math.max(...held) / Math.min(...held) < 1.3,
    'the fireball runs down the lens and keeps pace with it, large in the frame');
  const top = pursuit.indexOf(Math.max(...pursuit));
  assert.ok(pursuit[top + 6] < .65 * pursuit[top] && pursuit.at(-1) < .3, 'it falls behind once everything freezes');
  assert.ok(bite);
  assert.ok(approach.at(-1).lens - approach[0].lens > 15, 'camera retreats before the action freezes');
  assert.ok(approach.at(-1).jaw - approach[0].jaw > 15, 'middle neck extends towards the viewer');
  assert.equal(breathingHeads.size, 3);
  assert.equal(hotHeads.size, 3, 'each throat lights before its own jet');
  for (const [i, { mouth }] of crew.dragon.heads.entries()) {
    const tip = finale.crowd.getObjectByName('dragon-breath-' + i).getWorldPosition(new THREE.Vector3());
    assert.ok(fx.light.mock.calls[i].result.position.distanceTo(mouth.getWorldPosition(new THREE.Vector3())) < 1);
    const jet = tip.clone().sub(mouth.getWorldPosition(new THREE.Vector3()));
    assert.ok(jet.length() > 20);
    assert.ok(jet.normalize().dot(mouth.getWorldDirection(new THREE.Vector3())) > .999);
  }
  assert.equal(fx.shell.mock.calls.length, 6);
  assert.equal(fx.bolt.mock.calls.length, 2);
  const lines = [...fx.shell.mock.calls, ...fx.bolt.mock.calls].map(c => c.arguments);
  assert.equal(lines.length, 8);
  const ages = lines.map(([, , age]) => age);
  assert.equal(new Set(ages).size, ages.length);
  assert.ok(Math.max(...ages) - Math.min(...ages) > .06);
  for (const [from, target, age] of lines) {
    assert.ok(target.equals(lines[0][1]), 'tracers converge on the same point');
    assert.ok(from.distanceTo(target) > 120);
    assert.ok(age > 0 && age < HIT_DELAY * .5, 'tracers are still on the army side of the quay');
  }
  const trails = finale.trails.filter(m => m.visible);
  const above = trails.filter(m => m.air);
  const puffs = finale.crowd.getObjectByName('waterfront-smoke').children.find(m => m.visible);
  assert.ok(puffs.geometry.instanceCount > 100, 'game smoke particles cover the frozen trails');
  assert.equal(above.length, 5);
  const jets = scene.getObjectsByProperty('name', 'waterfront-jet');
  assert.equal(jets.length, 2);
  for (const plane of jets) {
    const ndc = plane.position.clone().project(projection);
    const heading = plane.getWorldDirection(new THREE.Vector3());
    if (ndc.x > 0) {
      assert.ok(heading.x > .3 && heading.y > .3, 'right jet begins to break up and away');
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(plane.quaternion);
      const top = up.dot(eye.clone().sub(plane.position).normalize());
      assert.ok(top > .18 && top < .33, 'a foreshortened glimpse of the upper wing');
    }
    else assert.ok(heading.x > .4 && heading.y < 0, 'left jet is still descending');
    assert.ok(plane.visible && Math.abs(ndc.x) > .5 && Math.abs(ndc.x) < .86 && ndc.y > .52 && ndc.y < .91);
    const smoke = above.map(m => m.start.clone().project(projection))
      .filter(p => p.x * ndc.x > 0);
    assert.equal(smoke.length, ndc.x > 0 ? 2 : 3);
    if (ndc.x > 0) assert.ok(smoke.every(p => Math.hypot((ndc.x - p.x) * 960, (ndc.y - p.y) * 540) > 85),
      'both trails clear the turning jet');
  }
  assert.equal(trails.length - above.length, 9);
  const cluster = [];
  for (const trail of trails) {
    const { start, end, bend, small } = trail;
    const axis = lines[0][1].clone().sub(start);
    const plume = end.clone().sub(start);
    const aerial = above.includes(trail);
    const part = plume.length() / axis.length();
    // The forward aircraft is over the quay, ahead of the tank line.
    if (aerial) {
      assert.ok(axis.length() > 75 && part > .07 && part < .66, `${axis.length()} m, ${part}`);
      assert.ok(plume.normalize().dot(axis.normalize()) > .999, 'air trails converge on the dragon');
      assert.ok(start.clone().project(projection).y < 1, 'launch under the visible wing');
      const tip = end.clone().project(projection);
      assert.ok(Math.abs(tip.x) < 1 && tip.y > .24 && tip.y < 1, 'air trail visible: ' + tip.toArray());
    } else {
      assert.ok(bend > 0 && plume.z < 0 && plume.length() > 2);
      const tip = end.clone().project(projection);
      if (small) {
        assert.ok(tip.x > 0);
        cluster.push(tip);
      } else assert.ok(tip.x < 0);
    }
  }
  assert.equal(cluster.length, 8);
  const bounds = new THREE.Box3().setFromPoints(cluster).getSize(new THREE.Vector3());
  assert.ok(bounds.x < .18 && bounds.y < .32, 'the eight tips form a compact volley');
  assert.ok(cluster.every((p, i) => cluster.slice(i + 1).every(q => Math.hypot(p.x - q.x, p.y - q.y) > .01)),
    'individual tips remain distinct');
  assert.equal(finale.vehicles().length, FORMATION);
  const formation = [...finale.vehicles().filter(node => node.visible), ...jets];
  assert.equal(formation.length, ranks.filter(Boolean).length + posts.filter(Boolean).length + 1 + jets.length);
  const depth = list => list.filter(Boolean).map(([, z]) => z);
  assert.ok(Math.min(...depth(ranks.slice(6, 12))) < Math.min(...depth([...ranks.slice(0, 6), ...ranks.slice(12)])), 'the tanks lead');
  finale.moveFormation(0);
  finale.waterfrontView(frameAt(STILL), { forward: 0, tilt: 0, yaw: 0 });
  const positions = formation.map(node => node.position.clone());
  const dragon = crew.dragon.root.parent.position.clone();
  const endpoints = trails.map(m => m.end.clone());
  const smokePositions = () => puffs.geometry.attributes.iPos.array.slice(0, puffs.geometry.instanceCount * 3);
  const initialSmoke = smokePositions();
  const still = frameAt(STILL);
  finale.waterfrontView(still, { forward: 0, tilt: 0, yaw: 0 });
  const originalEye = eye.clone(), originalGaze = gaze.clone();
  const pivot = eye.clone().lerp(gaze, (eye.z - FRONT_Z + 12) / (eye.z - gaze.z));
  for (const forward of [35, -18, 0]) {
    finale.moveFormation(forward);
    const shift = new THREE.Vector3(0, 0, -forward);
    formation.forEach((node, i) => assert.ok(node.position.equals(positions[i].clone().add(shift))));
    assert.ok(crew.dragon.root.parent.position.equals(dragon));
    trails.forEach((m, i) => {
      const unchanged = m.end.distanceTo(endpoints[i]) < 1e-6;
      assert.equal(unchanged, forward === 0);
    });
    finale.waterfrontView(still, { forward, tilt: 0, yaw: 0 });
    const fire = finale.crowd.getObjectByName('dragon-breath-1');
    assert.ok(fire.position.distanceTo(new THREE.Vector3(0, 6, FRONT_Z - forward)) < 1, 'centre jet follows the front ranks');
    const heldSmoke = smokePositions();
    if (!forward) assert.deepEqual(heldSmoke, initialSmoke);
    assert.ok(eye.equals(originalEye.clone().add(shift)) && gaze.equals(originalGaze.clone().add(shift)));
    for (const [tilt, yaw] of [[-.5, 0], [5, 90], [5, -90], [15, 180]]) {
      finale.waterfrontView(still, { forward, tilt, yaw });
      assert.deepEqual(smokePositions(), heldSmoke);
      const centre = pivot.clone().add(shift);
      if (Math.abs(yaw) === 90) assert.ok(eye.x * Math.sign(yaw) > 130 && Math.abs(eye.z - centre.z) < 1e-6);
      if (yaw === 180) assert.ok(eye.z < centre.z);
      assert.ok(eye.y > 0 && (eye.y - originalEye.y) * tilt > 0);
      assert.ok(Math.abs(eye.distanceTo(centre) - originalEye.distanceTo(pivot)) < 1e-6);
      assert.ok(centre.project(projection).setZ(0).length() < 1e-6);
    }
  }
  const edit = { forward: 0, tilt: 0, yaw: 0, removed: [3], added: [6, 1, 12, 20, 23, 24],
    offsets: { [FORMATION]: [11, 3], '-2': [.18, .1] } };
  const mouth = crew.dragon.heads[1].mouth;
  const beforeEdit = mouth.getWorldPosition(new THREE.Vector3());
  finale.moveFormation(0, edit);
  finale.waterfrontView(still, edit);
  assert.equal(finale.vehicles().length, FORMATION + 6);
  assert.equal(finale.vehicles()[FORMATION].position.x, 11);
  assert.equal(finale.vehicles()[3].visible, false);
  assert.equal(trails.filter(t => t.small && t.visible).length, 0);
  const moved = mouth.getWorldPosition(new THREE.Vector3());
  assert.ok(moved.x > beforeEdit.x && moved.y < beforeEdit.y);
  assert.ok(moved.distanceTo(beforeEdit) > 1);
  finale.moveFormation(0);
  finale.waterfrontView(still, { forward: 0, tilt: 0, yaw: 0 });
  assert.equal(finale.vehicles().length, FORMATION);
  assert.ok(mouth.getWorldPosition(new THREE.Vector3()).distanceTo(beforeEdit) < .001);
  const impact = atPose(REX_FALL);
  const bounce = dt => {
    finale.update(frameAt(impact + dt), .001, eye);
    return gaze.y - eye.y;
  };
  assert.ok(Math.abs(bounce(.04) - bounce(0)) > 1);
  assert.ok(Math.abs(bounce(.72) - bounce(.68)) < .4);
  // Internal beats share a single take even when the action changes.
  for (const pose of [11.48, 17.1, 20.1, 27.2, 35, 38.5, 45.7, 57.5, 59.38]) {
    const time = atPose(pose);
    const track = pose < 30 ? attack : pose < 42 ? gate : finale;
    track.update(frameAt(time - .001), .001, eye);
    const a = eye.clone(), b = gaze.clone();
    assert.equal(frameAt(time).opacity, 1);
    track.update(frameAt(time + .001), .002, eye);
    assert.ok(eye.distanceTo(a) < 1 && gaze.distanceTo(b) < 1, 'continuous camera at ' + pose);
  }
});
