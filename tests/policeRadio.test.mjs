import { test } from 'node:test';
import assert from 'node:assert/strict';
import clips from '../src/audio/policeClips.json' with { type: 'json' };
import { chase, defaults, lines, megaphone, mix, PatrolRadio, rate, transmission, units, voices } from '../src/audio/policeRadio.ts';

test('live crews trade reports as they approach, without replaying stages or late replies', () => {
  const patrol = new PatrolRadio();
  const calls = [
    patrol.next(400, 0), patrol.next(320, 2),
    patrol.next(180, 6), patrol.next(120, 8),
    patrol.next(45, 12), patrol.next(20, 14),
  ];
  assert.deepEqual(calls.map(c => c.line), ['backup', 'responding', 'spotted', 'pursuit', 'arrived', 'joining']);
  assert.ok(calls.every(c => c.gap >= .09 && c.gap <= .24));
  for (let i = 1; i < calls.length; i++) assert.notEqual(calls[i].voice, calls[i - 1].voice);
  assert.equal(patrol.next(110, 30), undefined);
  assert.equal(patrol.next(35, 40), undefined);
  const delayed = new PatrolRadio();
  assert.equal(delayed.next(350, 0).line, 'backup');
  assert.equal(delayed.next(30, 8).line, 'arrived');
});

test('all four officers have every English line and non-overlapping cuts', () => {
  let end = 0;
  assert.equal(voices.length, 4);
  for (const voice of voices) {
    assert.deepEqual(Object.keys(clips[voice]), Object.keys(lines));
    for (const [a, b] of Object.values(clips[voice])) {
      assert.equal(a, end);
      assert.ok(b - a > .4 * rate && b - a < 6 * rate);
      end = b;
    }
  }
});

test('the chase rotates voices, keeps each unit consistent and ends with a PA command', () => {
  let seed = 42;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 2 ** 32;
  const leads = new Set(), endings = new Set();
  for (let n = 0; n < 80; n++) {
    const calls = chase(random);
    assert.ok(calls.every(c => c.gap >= .09 && c.gap <= .24));
    const crew = new Map();
    for (const [i, { voice, unit, line }] of calls.entries()) {
      assert.ok(units.includes(unit));
      if (crew.has(unit)) assert.equal(crew.get(unit), voice);
      assert.notEqual(calls[i - 1]?.voice, voice);
      crew.set(unit, voice);
      assert.equal(megaphone.includes(line), i === calls.length - 1);
    }
    assert.equal(new Set(crew.values()).size, 4);
    assert.equal(calls[0].line, 'spotted');
    assert.equal(calls.at(-2).line, 'arrived');
    assert.ok(calls.findIndex(c => c.line === 'lost') > calls.findIndex(c => c.line === 'pursuit'));
    leads.add(calls[0].voice);
    endings.add(calls.at(-1).line);
  }
  assert.deepEqual(leads, new Set(voices));
  assert.deepEqual(endings, new Set(megaphone));
});

test('radio speech is brisker for each officer, with extra urgency on backup calls', () => {
  const bank = new Float32Array(clips[voices.at(-1)].backup[1]);
  const keying = Math.round(.127 * rate) + Math.round(.17 * rate);
  const duration = Math.round(.6 * rate);
  for (const voice of voices) {
    function spoken(line) {
      const start = clips[voice][line][0] + 128;
      for (let i = 0; i < duration; i++) bank[start + i] = .45 * Math.cos(i * .28);
      const samples = transmission(bank, { voice, line }, defaults);
      assert.ok(samples.every(x => Math.abs(x) < 1));
      return samples.length - keying;
    }
    const report = spoken('spotted'), urgent = spoken('backup');
    assert.ok(report < duration * .95 && urgent < report && urgent > duration * .85);
  }
});

test('radio keying and PA reflections are independent and repeatable in the WAV mix', () => {
  const bank = new Float32Array(clips.joe.exit[1]);
  const calls = ['spotted', 'exit'].map(line => ({ line, voice: 'joe', unit: 12, gap: .3 }));
  for (const { line } of calls) {
    const start = clips.joe[line][0] + 800;
    for (let i = 0; i < rate / 2; i++) bank[start + i] = .45 * Math.sin(i * .28);
  }
  const { cues, pcm } = mix(bank, calls, defaults);
  assert.ok(pcm.every(x => Math.abs(x) < 1));
  assert.equal(cues[1].start, cues[0].samples.length + Math.round(.3 * rate));
  assert.ok(cues[0].samples.slice(0, 1000).some(x => Math.abs(x) > .05));
  const dry = { ...defaults, megaphone: { ...defaults.megaphone, echo: 0 } };
  assert.deepEqual(transmission(bank, calls[0], dry), cues[0].samples);
  const late = samples => samples.slice(Math.round(.65 * rate)).some(x => Math.abs(x) > .01);
  assert.ok(late(cues[1].samples));
  assert.ok(!late(transmission(bank, calls[1], dry)));
});
