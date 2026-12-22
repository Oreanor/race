import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import cuts from '../src/audio/voiceClips.json' with { type: 'json' };
const { stressFrame, parseBank, synthesize, synthesizeLine, renderVoiceTrack, defaultPatch, presets, linesFor, lines, rate, readPatch, savePatch } = await import('../src/audio/robotVoice.ts');
const { MECH_ID, TANK_ID, BATTLE_TANK_ID, DRAGON_ID, robotVoiceFor } = await import('../src/game/mech/MechSpec.ts');
const { GameAudio } = await import('../src/audio/GameAudio.ts');

const b = readFileSync(new URL('../public/sfx/voices/en.bin', import.meta.url));
const clips = parseBank(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

test('every line renders for its speaker at a usable level, with no clipping', () => {
  for (const voice of ['mech', 'tank', 'dragon']) {
    const patch = defaultPatch(voice, 'abyss');
    for (const id of linesFor(voice)) {
      const samples = synthesizeLine(clips, id, patch);
      const rms = Math.sqrt(samples.reduce((sum, s) => sum + s*s, 0) / samples.length);
      assert.ok(samples.length > rate*.4 && samples.length < rate*4);
      assert.ok(rms > .04 && rms < .3, voice + ' ' + id + ' ' + rms);
      assert.ok(samples.every(s => Math.abs(s) < 1));
    }
  }
});

test('bass adds low energy without extending syllables, hall decays without clipping', () => {
  const clip = clips.locked;
  const patch = { ...presets.abyss, echo: 0, hall: 0 };
  const dry = synthesize(clip, { ...patch, bass: 0 });
  const deep = synthesize(clip, patch);
  assert.equal(dry.length, deep.length);
  const energyBelow200 = pcm => {
    let a = 0, b = 0, energy = 0;
    for (const sample of pcm) {
      a += .05 * (sample - a);
      b += .05 * (a - b);
      energy += b*b;
    }
    return energy;
  };
  assert.ok(energyBelow200(deep) > energyBelow200(dry) * 4);
  const wet = synthesize(clip, { ...patch, bass: 100, drive: 100, echo: 100, hall: 100 });
  assert.ok(wet.every(s => Math.abs(s) < 1));
  assert.ok(wet.slice(deep.length).some(s => Math.abs(s) > .01));
  assert.ok(wet.slice(-240).every(s => Math.abs(s) < .01));
  const silence = synthesize(new Uint8Array(clip.length), presets.abyss);
  assert.ok(silence.every(s => s === 0));
});

// Measure an octave-width band in the rendered waveform.
function level(pcm, hz) {
  const w = 2 * Math.PI * hz / rate, alpha = Math.sin(w) / (2 * Math.SQRT2);
  const a = 2 * Math.cos(w) / (1 + alpha), r = (1 - alpha) / (1 + alpha);
  let energy = 0, y1 = 0, y2 = 0;
  for (let i = 2; i < pcm.length; i++) {
    const y = alpha / (1 + alpha) * (pcm[i] - pcm[i-2]) + a * y1 - r * y2;
    energy += y * y;
    y2 = y1;
    y1 = y;
  }
  return 10 * Math.log10(energy / pcm.length);
}

test('Bass is audible above the sub range without simply turning up the whole voice', () => {
  for (const voice of ['mech', 'tank']) {
    const patch = defaultPatch(voice, 'abyss');
    const [off, half, full] = [0, 50, 100].map(bass => synthesize(clips.scan, {...patch, bass}));
    assert.ok(level(half, 320) - level(off, 320) > 3);
    assert.ok(level(full, 320) - level(half, 320) > 3);
    assert.ok(Math.abs(level(full, 2500) - level(off, 2500)) < 1);
  }
});

test('the roar adds bass to the opening words without covering consonants or filling pauses', () => {
  const patch = { ...defaultPatch('dragon', 'abyss'), drive: 100, metal: 49, accent: 0 };
  const original = synthesize(clips.order, patch);
  const spoken = synthesizeLine(clips, 'order', patch);
  assert.equal(spoken.length, original.length);
  for (const hz of [80, 120]) assert.ok(level(spoken, hz) - level(original, hz) > 4);
  for (const hz of [1800, 3500]) assert.ok(level(spoken, hz) - level(original, hz) > 2);
  const silent = { ...clips, order: new Uint8Array(clips.order.length) };
  assert.ok(synthesizeLine(silent, 'order', patch).every(s => s === 0));
  assert.deepEqual(spoken.slice(-rate / 2), original.slice(-rate / 2));
  assert.deepEqual(synthesizeLine(clips, 'order', presets.standard), synthesize(clips.order, presets.standard));
  assert.deepEqual(synthesizeLine(clips, 'locked', patch), synthesize(clips.locked, patch));
});

test('the farewell keeps the low dragon voice and follows pitch changes below 64 Hz', () => {
  const patch = defaultPatch('dragon', 'abyss');
  const line = synthesizeLine(clips, 'return', patch);
  const raised = synthesizeLine(clips, 'return', { ...patch, pitch: 50 });
  assert.equal(raised.length, line.length);
  assert.notDeepEqual(raised, line);
  const dry = { ...patch, drive: 50 };
  assert.deepEqual(synthesizeLine(clips, 'return', dry), synthesize(clips.return, dry, undefined, true));
});

test('the carrier is repeatable and tuning pitch does not change speech speed', () => {
  const clip = clips.locked;
  const a = synthesize(clip, presets.standard);
  assert.deepEqual(synthesize(clip, presets.standard), a);
  const b = synthesize(clip, {...presets.standard, pitch: 118});
  assert.equal(b.length, a.length);
  assert.notDeepEqual(b, a);
  assert.ok(synthesize(clip, {...presets.standard, speed: 120}).length < a.length);
});

test('only the walker and heavy tank use Atlas, each with its own Abyss mix', () => {
  assert.equal(robotVoiceFor(MECH_ID), 'mech');
  assert.equal(robotVoiceFor(TANK_ID), 'tank');
  assert.equal(robotVoiceFor(BATTLE_TANK_ID), null);
  assert.equal(robotVoiceFor(DRAGON_ID), null);
  assert.equal(robotVoiceFor('01'), null);
  const tank = defaultPatch('tank', 'abyss'), mech = defaultPatch('mech', 'abyss');
  assert.deepEqual(tank, {
    bass: 100, hall: 55, pitch: 42, speed: 95, formant: 70, brightness: 87, sub: 18, metal: 35, drive: 50, echo: 49, accent: 10,
  });
  assert.deepEqual(mech, {
    bass: 98, hall: 25, pitch: 44, speed: 100, formant: 70, brightness: 100, sub: 18, metal: 0, drive: 41, echo: 46, accent: 10,
  });
  const a = synthesize(clips.scan, mech), b = synthesize(clips.scan, tank);
  assert.equal((a.length / rate).toFixed(2), '2.03');
  assert.ok(a.length < b.length);
  assert.notDeepEqual(a, b);
});

test('the dragon has its own vocabulary and Abyss tuning', () => {
  assert.deepEqual(defaultPatch('dragon', 'abyss'), {
    bass: 100, hall: 48, pitch: 40, speed: 83, formant: 70, brightness: 100, sub: 28, metal: 0, drive: 58, echo: 32, accent: 11,
  });
  assert.equal(linesFor('mech').length, 19);
  assert.deepEqual(linesFor('mech'), linesFor('tank'));
  // the Hunter says all of theirs, and its own three over the radio
  assert.deepEqual(linesFor('hunter').filter(id => !linesFor('mech').includes(id)).map(id => lines[id]),
    ['Target in sight.', 'Target terminated.', 'Systems activated.']);
  assert.ok(linesFor('dragon').every(id => !linesFor('mech').includes(id)));
  assert.deepEqual(linesFor('dragon').map(id => lines[id]), [
    'Purging fire.', 'Death to humans.', 'Destroy.', 'I am the order.', 'Pathetic.',
    'Obey.', 'Silence.', 'Burn.', 'Only ashes remain.',
    'Thou shalt die.', 'Bend thy knee.', 'Thy doom is nigh.', 'Begone.', 'Dust thou art.', "I'll be back.",
  ]);
});

test('game and lab share independent, range-checked voice settings', t => {
  const data = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => data.get(key), setItem: (key, value) => data.set(key, value),
  } });
  t.after(() => { delete globalThis.localStorage; });
  data.set('omni.voice.2.atlas.abyss', JSON.stringify({ pitch: 40 }));
  assert.equal(readPatch('mech').pitch, 44);
  savePatch('tank', {...presets.standard, pitch: 110, speed: 0}, 'standard');
  assert.deepEqual(readPatch('tank'), {...presets.standard, pitch: 110});
  savePatch('mech', {...readPatch('mech'), bass: 95}, 'abyss');
  const oldDragon = { bass: 33, hall: 25, pitch: 76, speed: 60, formant: 95, brightness: 68, sub: 17, metal: 12, drive: 20, echo: 7, accent: 0 };
  savePatch('dragon', oldDragon, 'abyss');
  assert.deepEqual(readPatch('dragon'), defaultPatch('dragon', 'abyss'));
  savePatch('dragon', {...oldDragon, drive: 80}, 'abyss');
  assert.deepEqual(readPatch('dragon'), {...oldDragon, drive: 80});
  savePatch('dragon', defaultPatch('dragon', 'abyss'), 'abyss');
  savePatch('dragon', {...readPatch('dragon'), speed: 75}, 'abyss');
  assert.deepEqual(readPatch('dragon'), {...defaultPatch('dragon', 'abyss'), speed: 75});
  assert.deepEqual(readPatch('mech'), {...defaultPatch('mech', 'abyss'), bass: 95});
  assert.deepEqual(readPatch('tank', 'abyss'), presets.abyss);
  assert.equal(readPatch('tank').pitch, 110);
  assert.equal(defaultPatch('mech', 'abyss').bass, 98);
});

test('the game MP3s contain a cut for every line of both Voice Lab presets', () => {
  for (const [name, table] of Object.entries(cuts)) {
    const voice = name.startsWith('dragon') ? 'dragon' : name === 'tank' || name === 'hunter' ? name : 'mech';
    const patch = defaultPatch(voice, name.endsWith('standard') ? 'standard' : 'abyss');
    const track = renderVoiceTrack(clips, voice, patch);
    assert.deepEqual(table, track.cuts);
    const file = readFileSync(new URL('../public/sfx/voices/' + name + '.mp3', import.meta.url));
    assert.equal(file.toString('ascii', 0, 3), 'ID3');
    assert.ok(Math.abs(file.length / 12000 - track.samples.length / rate) < 0.2, name);
  }
});

function radioFixture(t) {
  const requests = [], settings = new Map();
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return new Response(url);
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => settings.get(key), setItem: (key, value) => settings.set(key, value),
  } });
  t.after(() => { delete globalThis.localStorage; });
  const sound = new GameAudio();
  const node = { connect: next => next, disconnect() {} };
  const played = [];
  sound.ctx = {
    currentTime: 0,
    createGain: () => ({ ...node, gain: {setTargetAtTime(v) { this.value = v; }} }),
    createStereoPanner: () => ({ ...node, pan: {} }),
    decodeAudioData: async bytes => ({ url: new TextDecoder().decode(bytes), duration: 60 }),
    createBufferSource: () => ({ ...node, start(_, offset, duration) {
      played.push([this.buffer.url, Math.round(offset * rate), Math.round(duration * rate)]);
    }, stop() { this.stopped = true; } }),
    createBuffer(_, length, rate) {
      const samples = new Float32Array(length);
      return { samples, duration: length / rate, getChannelData: () => samples };
    },
  };
  sound.master = node;
  sound.heard = { active: true, position: [0, 0], velocity: [0, 0], heading: 0, ear: 15 };
  return { sound, played, requests };
}

test('player and bot radio render the emitting vehicle’s voice', async t => {
  const { sound, played } = radioFixture(t);
  sound.robotLine('mech', 'locked');
  await new Promise(resolve => setImmediate(resolve));
  sound.ctx.currentTime = 10;
  sound.robotContact('tank', [0, 0]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(played.length, 2);
  assert.deepEqual(played[0], ['/sfx/voices/mech.mp3', ...cuts.mech.locked]);
  assert.deepEqual(played[1], ['/sfx/voices/tank.mp3', ...cuts.tank.spotted]);
});

test('the descending dragon takes the radio once and lands with a full roar', async t => {
  const { sound, played } = radioFixture(t);
  const at = [0, .004];
  const roars = [];
  sound.sample = (name, gain) => roars.push({ name, gain });
  sound.robotLine('mech', 'locked');
  await new Promise(resolve => setImmediate(resolve));
  const old = sound.radio;
  assert.equal(sound.dragonLine('arrival', at), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(old.source.stopped, true);
  assert.deepEqual(played[1], ['/sfx/voices/dragon.mp3', ...cuts.dragon.order]);
  assert.ok(sound.radio.level.gain.value > .8 && sound.radio.level.gain.value <= 1);
  assert.ok(cuts.dragon.order[1] / rate < 2.6);
  assert.equal(roars.length, 0);
  sound.ctx.currentTime = 3;
  sound.dragonRoar(at, 2.36, 'rear');
  assert.equal(roars[0].name, 'dragon-roar');
  assert.equal(roars[0].gain, .75 * Math.sqrt(sound.placed(at, 4000).gain));
  assert.equal(sound.dragonLine('attack', at), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(played.length, 2);
});

test('the entrance stays fixed and the farewell is reserved for the last hit', t => {
  const { sound } = radioFixture(t);
  const heard = new Set();
  sound.speak = (voice, line) => {
    assert.equal(voice, 'dragon');
    heard.add(line);
    return true;
  };
  for (const cue of ['arrival', 'arrival']) {
    assert.ok(sound.dragonLine(cue));
    sound.ctx.currentTime += 9;
  }
  assert.deepEqual([...heard], ['order']);
  for (const cue of ['attack', 'tail', 'rear', 'kill', 'spiral']) {
    for (let i = 0; i < 5; i++) {
      assert.ok(sound.dragonLine(cue));
      sound.ctx.currentTime += 9;
    }
    if (cue === 'attack') assert.ok(heard.has('die'));
  }
  assert.ok(!heard.has('return'));
  assert.ok(sound.dragonLine('attack'));
  assert.ok(sound.dragonLine('death'), 'farewell overrides the combat cooldown');
  assert.deepEqual(heard, new Set(linesFor('dragon')));
});

test('the dragon death blast carries as far as the farewell and survives a nearby explosion', t => {
  const { sound } = radioFixture(t);
  const samples = [];
  sound.sample = (name, gain) => samples.push({ name, gain });
  const position = [0, 0.027];
  sound.explosion(null);
  samples.length = 0;
  sound.explosion(position, true);
  assert.deepEqual(samples.map(({ name }) => name), ['explosion', 'rumble', 'debris']);
  assert.ok(samples[0].gain > 0.25);
  assert.ok(samples[1].gain > 0.1);
});

test('the horn key makes the dragon say a random line, not over itself and not the one just said', async t => {
  const { sound, played } = radioFixture(t);
  assert.equal(sound.dragonTaunt(), true);
  assert.equal(sound.dragonTaunt(), false, 'a second press while the first line loads is ignored');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(played.length, 1);
  assert.equal(played[0][0], '/sfx/voices/dragon.mp3');
  assert.equal(sound.dragonTaunt(), false, 'a second press while the line plays is ignored');
  const first = Object.entries(cuts.dragon).find(([, cut]) => cut[0] === played[0][1])[0];
  sound.radio = undefined;
  sound.ctx.currentTime = 1;
  assert.equal(sound.dragonTaunt(), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.notEqual(played[1][1], cuts.dragon[first][0]);
});

test('a nearby spiral announces Purging fire over the roar, even on a busy channel', async t => {
  const { sound, played, requests } = radioFixture(t);
  const roars = [];
  sound.sample = (name, gain) => roars.push({name, gain});
  const dragon = id => ['/sfx/voices/dragon.mp3', ...cuts.dragon[id]];
  sound.prepareVoice();
  assert.deepEqual(requests, ['/sfx/voices/dragon.mp3']);
  assert.equal(sound.dragonLine('attack', [.1, 0]), false);
  assert.equal(sound.dragonLine('attack'), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(played[0], dragon('destroy'));
  const old = sound.radio;
  sound.ctx.currentTime = .5;
  assert.equal(sound.dragonLine('kill'), false);
  sound.dragonRoar([0, 0], 2.78, 'spiral');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(old.source.stopped, true);
  assert.equal(old.level.gain.value, 0);
  assert.deepEqual(played[1], dragon('purging'));
  assert.equal(sound.dragonLine('spiral'), false);
  sound.ctx.currentTime = 4;
  sound.dragonRoar(null, 2.78, 'spiral');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(played[2], dragon('purging'));
  assert.equal(requests.length, 1, 'preload, attack and warnings share one decode');
  sound.heard.active = false;
  sound.ctx.currentTime = 14;
  sound.dragonRoar(null, 2.78, 'spiral');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(played.length, 3);
  assert.ok(roars[0].gain < roars[2].gain);
});

test('custom dragon tuning is prepared off-thread once and switching back restores the MP3', async t => {
  const { sound, requests } = radioFixture(t);
  const patch = { ...defaultPatch('dragon', 'abyss'), pitch: 60 };
  savePatch('dragon', patch, 'abyss');
  const jobs = [];
  let stopped = 0;
  globalThis.Worker = class {
    postMessage(job) {
      jobs.push(job);
      this.onmessage({ data: { samples: new Float32Array(40), cuts: { purging: [10, 30] } } });
    }
    terminate() { stopped++; }
  };
  t.after(() => { delete globalThis.Worker; });
  sound.prepareVoice();
  const track = await sound.voices.get(sound.ctx, 'dragon');
  assert.deepEqual(jobs, [{ voice: 'dragon', patch }]);
  assert.equal(stopped, 1);
  assert.deepEqual(track.cuts.purging, [10, 30]);
  assert.deepEqual(requests, []);
  savePatch('dragon', presets.standard, 'standard');
  await sound.voices.get(sound.ctx, 'dragon');
  assert.deepEqual(requests, ['/sfx/voices/dragon-standard.mp3']);
});

test('Accent lifts stressed syllables without changing timing', () => {
  const flat = { ...defaultPatch('dragon', 'abyss'), accent: 0 };
  const a = synthesize(clips.order, flat, [62]), b = synthesize(clips.order, { ...flat, accent: 60 }, [62]);
  assert.equal(a.length, b.length);
  assert.notDeepEqual(a, b);
  assert.ok(synthesize(new Uint8Array(clips.order.length), { ...flat, accent: 100 }, [62]).every(s => s === 0));
});

test('every marked stress falls inside its clip', () => {
  for (const [line, marks] of Object.entries(stressFrame)) for (const at of marks) assert.ok(at >= 0 && at < clips[line].length / 40, line);
  assert.deepEqual(stressFrame.humans, [12, 73]);
});
