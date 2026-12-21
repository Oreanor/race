import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import policeClips from '../src/audio/policeClips.json' with { type: 'json' };

const { GameAudio } = await import('../src/audio/GameAudio.ts');
const { activeHorn } = await import('../src/audio/trafficHorn.ts');
const { CLIPS } = await import('../src/audio/clips.ts');
const { PROP_KIND } = await import('../src/world3d/tiles/propKind.ts');

test('pickups use the original coin at its native pitch and crashes scale without retriggering each frame', t => {
  const sound = new GameAudio(), played = [];
  sound.sample = (name, gain, pan, rate, duration, options) => played.push({ name, gain, rate, options });
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  for (let i = 0; i < 12; i++) {
    sound.coin();
    sound.coin();
    time += 17;
    sound.coin();
    time += 100;
  }
  assert.equal(played.length, 12, 'a cluster collected across two frames rings once');
  for (const event of played) {
    assert.equal(event.name, 'coin');
    assert.equal(event.rate, 1);
  }
  played.length = 0;
  for (const strength of [0.12, 0.49, 1, 0.12, 0.49, 1]) {
    sound.crash(strength);
    time += 17;
    sound.crash(strength);
    time += 170;
  }
  assert.equal(played.length, 6);
  assert.match(played[0].name, /^bump-/);
  assert.match(played[1].name, /^crash-/);
  assert.match(played[2].name, /^wreck-/);
  for (let i = 0; i < 3; i++) assert.notEqual(played[i].name, played[i + 3].name);
  for (let i = 1; i < 3; i++) {
    assert.ok(played[i].gain > played[i - 1].gain);
    assert.ok(played[i].options.lowpass > played[i - 1].options.lowpass);
  }
  sound.knocked(PROP_KIND.fence, 23);
  sound.knocked(PROP_KIND.fence, 23);
  assert.equal(played.length, 8);
  assert.equal(played.at(-1).name, 'debris');
});

function param() {
  return {
    value: 0, setTargetAtTime(v) { assert.ok(Number.isFinite(v)); this.value = v; },
    setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; }, cancelScheduledValues() {},
  };
}

// Keep the real sample selection, timing and spatial mix. The fake context only records targets.
class Context {
  currentTime = 0;
  node = { connect: next => next, disconnect() {} };
  createBuffer(_, length, sampleRate) {
    const data = new Float32Array(length);
    return { duration: length / sampleRate, sampleRate, getChannelData: () => data };
  }
  createGain() { return { ...this.node, gain: param() }; }
  createDynamicsCompressor() { return { ...this.node, threshold: param(), ratio: param() }; }
  createStereoPanner() { return { ...this.node, pan: param() }; }
  createBiquadFilter() { return { ...this.node, frequency: param() }; }
  createBufferSource() { return { ...this.node, playbackRate: param(), start() {}, stop() { this.stopped = true; } }; }
  close() {}
}

function musicPlayer(t) {
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = { setTimeout() {} };
  globalThis.Audio = class extends EventTarget {
    constructor(src) { super(); this.src = src; }
    paused = true;
    plays = 0;
    pause() { this.paused = true; }
    async play() {
      this.plays++;
      if (this.blocked) throw Error('Playback needs a gesture');
      this.paused = false;
    }
  };
  const sound = new GameAudio();
  sound.ctx = Object.assign(new Context(), {
    state: 'running',
    suspend() { this.state = 'suspended'; }, resume() { this.state = 'running'; },
    createMediaElementSource() { return this.node; },
  });
  t.after(() => {
    sound.dispose();
    delete globalThis.Audio;
    delete globalThis.window;
    delete globalThis.document;
  });
  return { sound, hide(hidden) {
    document.hidden = hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  } };
}

test('Chaos loops the finale track without loading dragon lines for other beasts', t => {
  const { sound } = musicPlayer(t);
  const voice = t.mock.method(sound, 'prepareVoice', () => {});
  sound.fightMusic('dragon', false);
  const track = sound.music.element;
  assert.match(track.src, /\/music\/warehouse-ostinato\.mp3$/);
  assert.equal(track.loop, true);
  assert.equal(track.paused, false);
  assert.equal(voice.mock.callCount(), 0);
  sound.fightMusic(null);
  sound.fightMusic('dragon');
  assert.equal(sound.music.element.src, track.src);
  assert.equal(voice.mock.callCount(), 1);
});

test('a fight resumes the same track only when the game is unpaused and visible', t => {
  const { sound, hide } = musicPlayer(t);
  sound.fightMusic('future');
  const track = sound.music.element;
  track.currentTime = 42;
  hide(true);
  assert.ok(track.paused);
  sound.setMusicPaused(true);
  hide(false);
  sound.unlock();
  assert.ok(track.paused);
  sound.setMusicPaused(false);
  assert.equal(sound.music.element, track);
  assert.equal(track.currentTime, 42);
  assert.equal(track.paused, false);
  sound.setMusicPaused(true);
  assert.ok(track.paused);
  hide(true);
  sound.setMusicPaused(false);
  assert.ok(track.paused);
  hide(false);
  sound.unlock();
  assert.equal(track.paused, false);
  assert.equal(track.plays, 3);
});

test('a playlist waits through pause and retries a blocked return on the next input', t => {
  const { sound, hide } = musicPlayer(t);
  sound.fightMusic('robomonsters');
  const track = sound.music.element, first = track.src;
  sound.setMusicPaused(true);
  track.dispatchEvent(new Event('ended'));
  assert.notEqual(track.src, first);
  assert.ok(track.paused);
  track.blocked = true;
  sound.setMusicPaused(false);
  assert.ok(track.paused);
  track.blocked = false;
  sound.unlock();
  assert.equal(track.paused, false);
  hide(true);
  sound.fightMusic(null);
  hide(false);
  sound.unlock();
  assert.ok(track.paused, 'a finished fight stays silent');
});

test('only active police start radio, even when the voice bank finishes loading after they leave', async t => {
  const sound = new GameAudio(), ctx = new Context();
  sound.ctx = ctx;
  sound.master = ctx.createGain();
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return new Response(new Uint8Array(1));
  });
  const cuts = Object.values(policeClips).flatMap(voice => Object.values(voice));
  const bank = new Float32Array(cuts.at(-1)[1]);
  for (const [a] of cuts) for (let i = 0; i < 12000; i++) bank[a + i] = .45 * Math.sin(i * .28);
  globalThis.OfflineAudioContext = class {
    async decodeAudioData() { return { getChannelData: () => bank }; }
  };
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
  t.after(() => {
    sound.dispose();
    delete globalThis.OfflineAudioContext;
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
  });
  const car = (kind, id = kind) => {
    sound.sampleBuffers.set('siren-' + kind, { duration: 1 });
    return { id, kind, position: [0, .0003], velocity: [0, 0] };
  };
  const patrols = [car('police', 'police-1'), car('police', 'police-response-2')];
  const frame = {
    active: true, speed: 0, revs: .08, muteEngine: true, slip: 0, litres: 2, position: [0, 0],
    heading: 0, velocity: [0, 0], ear: 110, urban: 0, night: 0, engines: [], trains: [],
    police: [car('alarm'), car('ambulance'), car('fire')], ownSiren: 'police',
  };
  sound.frame(frame);
  const ambulance = sound.sirens.get('ambulance').gain.gain.value;
  const chase = { ...frame, police: patrols, ownSiren: null };
  sound.frame({ ...chase, active: false });
  sound.setVolume(0);
  sound.frame(chase);
  assert.equal(requests.length, 0);
  sound.setVolume(.5);
  sound.frame(chase);
  sound.frame(chase);
  sound.frame(frame);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.match(requests[0], /\/sfx\/voices\/police\.mp3$/);
  assert.equal(sound.radio, undefined);
  const play = t.mock.method(sound, 'playRadio');
  sound.frame(chase);
  const first = sound.radio.source;
  assert.ok(Math.abs(sound.radio.level.gain.value - .6) < 1e-6);
  assert.equal(first.buffer.sampleRate, 22050);
  assert.ok(first.buffer.getChannelData(0).some(x => Math.abs(x) > .1));
  const level = () => sound.sirens.get('police-1').gain.gain.value;
  const ducked = level();
  assert.equal(sound.robotLine('mech', 'online'), false);
  first.onended();
  ctx.currentTime = sound.radioReady - .05;
  sound.frame(chase);
  assert.ok(level() > ducked);
  assert.ok(Math.abs(level() / ambulance - .8) < 1e-6, 'same distance, only the police siren is quieter');
  ctx.currentTime += .1;
  sound.frame(chase);
  assert.deepEqual(play.mock.calls.map(c => c.arguments[3].line), ['arrived', 'spotted']);
  const reply = sound.radio.source;
  sound.frame({ ...chase, active: false });
  assert.ok(reply.stopped);
  assert.equal(sound.radio, undefined);
  ctx.currentTime += 5;
  sound.frame(chase);
  assert.equal(sound.radio, undefined, 'resuming in front of the same patrol is not another arrival');
  sound.frame(frame);
  sound.frame(chase);
  const fresh = sound.radio.source;
  sound.frame(frame);
  assert.ok(fresh.stopped);
  ctx.currentTime += 2;
  sound.frame(frame);
  assert.equal(sound.radio, undefined, 'no late reply once the patrol is gone');
  assert.equal(requests.length, 1);
});

test('driving samples start first, loops follow revs and slip, remote vehicles and sirens fade out', async t => {
  const idle = [], sound = new GameAudio();
  globalThis.window = { AudioContext: Context };
  globalThis.requestIdleCallback = fn => idle.push(fn);
  t.after(() => {
    sound.dispose();
    delete globalThis.window;
    delete globalThis.requestIdleCallback;
  });
  let bytes = 0;
  const banks = [];
  sound.loadBank = async (_, bank) => {
    banks.push(bank);
    const data = readFileSync(new URL('../public/sfx/' + bank + '.mp3', import.meta.url));
    assert.ok(data.toString('ascii', 0, 3) === 'ID3' || data[0] === 255);
    bytes += data.length;
    for (const [name, [group]] of Object.entries(CLIPS)) {
      if (group === bank) sound.sampleBuffers.set(name, { name, duration: 1 });
    }
  };
  sound.unlock();
  assert.deepEqual(banks, ['drive']);
  assert.ok(bytes < 200_000);
  assert.ok(sound.sampleBuffers.has('coin') && sound.sampleBuffers.has('crash-1') && sound.sampleBuffers.has('engine-idle'));
  await Promise.resolve();
  while (idle.length) {
    idle.shift()();
    await Promise.resolve();
  }
  assert.equal(sound.sampleBuffers.size, Object.keys(CLIPS).length);
  assert.equal(new Set(banks).size, banks.length);
  const car = { id: 'car', position: [0.00015, 0], velocity: [-15, 0] };
  const frame = {
    active: true, speed: 0, revs: 0.08, throttle: false, boost: false, slip: 0, litres: 2,
    position: [0, 0], heading: 0, velocity: [0, 0], ear: 15, urban: 0.8, night: 0,
    police: [car], engines: [car], ownSiren: 'alarm', trains: [{ ...car, kind: 'rail', vintage: false }],
  };
  sound.frame(frame);
  const gain = name => sound.carLoops.get(name)?.gain.gain.value ?? 0;
  const remote = sound.sirens.get('car'), motor = sound.motors.get('car'), train = sound.trainVoices.get('car');
  assert.equal(sound.sirens.get('__own').src.buffer.name, 'siren-alarm');
  assert.equal(remote.src.buffer.name, 'siren-police');
  assert.ok(remote.pan.pan.value > 0 && remote.src.playbackRate.value > 1);
  assert.ok(gain('engine-idle') > 0 && !gain('skid'));
  sound.hornOn(true);
  sound.frame({ ...frame, revs: 0.52, speed: 26, slip: 0.65, ownSiren: 'fire' });
  assert.ok(gain('horn') > 0 && gain('skid') > 0 && gain('road') > 0);
  assert.ok(gain('engine-cruise') > 0 && gain('engine-power') > 0 && !gain('engine-idle'));
  assert.equal(sound.sirens.get('__own').src.buffer.name, 'siren-fire');
  sound.hornOn(false);
  sound.frame({ ...frame, muteEngine: true });
  assert.equal(gain('engine-idle') + gain('engine-cruise') + gain('engine-power') + gain('horn'), 0);
  sound.frame({ ...frame, active: false });
  for (const voice of [remote, motor, train]) assert.ok(voice.src.stopped);
  for (const name of sound.carLoops.keys()) assert.equal(gain(name), 0);
});

test('traffic taps twice or repeats a tap and hold, independently of our own horn', t => {
  const sound = new GameAudio(), ctx = new Context();
  sound.ctx = ctx;
  sound.master = ctx.createGain();
  sound.sampleBuffers.set('horn', { duration: 0.8 });
  const gates = [];
  const loop = sound.loopVoice.bind(sound);
  t.mock.method(sound, 'loopVoice', (name, fromStart, gate) => {
    if (gate) gates.push(t.mock.method(gate.gain, 'setTargetAtTime'));
    return loop(name, fromStart, gate);
  });
  const car = (id, x, kind) => ({ id, position: [x, 0], velocity: [0, 0], ...activeHorn({ kind, at: 0 }, 0) });
  const horns = [car('near', -0.0001, 'double'), car('right', 0.0006, 'insistent'), car('far', 0.003, 'double')];
  const frame = {
    active: true, speed: 0, revs: 0, slip: 0, litres: 2, muteEngine: true,
    position: [0, 0], heading: 0, velocity: [0, 0], ear: 15, urban: 0, night: 0,
    police: [], engines: [], trains: [], horns,
  };
  sound.hornOn(true);
  sound.frame(frame);
  sound.frame(frame);
  assert.equal(gates.length, 2);
  const changes = gates.map(gate => gate.mock.calls.map(c => c.arguments.slice(0, 2)));
  assert.deepEqual(changes[0], [[0, 0.15], [1, 0.27], [0, 0.46]]);
  assert.deepEqual(changes[1].map(([level]) => level), [0, 1, 0, 1, 0, 1, 0]);
  for (const i of [2, 6]) assert.ok(changes[1][i][1] - changes[1][i - 1][1] > 0.7);
  const [a, b] = sound.trafficHorns.values();
  assert.ok(a.pan.pan.value < 0 && b.pan.pan.value > 0 && a.gain.gain.value > b.gain.gain.value);
  sound.frame({ ...frame, horns: [horns[1]] });
  assert.ok(a.src.stopped && !b.src.stopped && sound.carLoops.get('horn').gain.gain.value > 0);
  sound.frame({ ...frame, active: false });
  assert.ok(b.src.stopped && !sound.trafficHorns.size);
  sound.dispose();
});

test('bank offsets work with or without MP3 encoder padding and preserve the loop period', () => {
  const sound = new GameAudio();
  for (const hz of [44100, 48000]) {
    for (const padding of [0, 1105]) {
      const marker = Math.round(0.025 * hz) + padding;
      const input = new Float32Array(14 * hz);
      input[marker] = 0.6;
      for (const [name, [group, offset, seconds, loop]] of Object.entries(CLIPS)) {
        if (group !== 'drive') continue;
        const start = marker + Math.round(offset * hz), length = Math.round(seconds * hz);
        input.fill(0.25, start, start + length);
        if (loop) input.fill(0.5, start + length, start + length + Math.round(hz * 0.012));
        if (name === 'coin') input[start] = 0.75;
      }
      const ctx = { createBuffer: (_, length) => {
        const data = new Float32Array(length);
        return { data, getChannelData: () => data };
      } };
      sound.unpack(ctx, 'drive', { getChannelData: () => input, sampleRate: hz, numberOfChannels: 1 });
      assert.equal(sound.sampleBuffers.get('coin').data[0], 0.75);
      const idle = sound.sampleBuffers.get('engine-idle').data;
      assert.equal(idle.length, hz);
      assert.equal(idle[0], 0.5);
      assert.equal(idle.at(-1), 0.25);
    }
  }
});
