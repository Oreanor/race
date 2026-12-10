import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { pickSceneFormat, PostFx } from '../src/world3d/map/postFx.ts';
import { decalAlpha } from '../src/world3d/map/darkDecal.ts';

const RGBA16F = 0x881a, R11F_G11F_B10F = 0x8c3a, SRGB8_ALPHA8 = 0x8c43;
/** A context whose renderbuffers can be multisampled as `samples` says, per format. */
const glWith = (samples: Record<number, number[] | 'throws'>) => ({
  RENDERBUFFER: 0x8d41, SAMPLES: 0x80a9, RGBA16F, R11F_G11F_B10F, SRGB8_ALPHA8,
  getInternalformatParameter(_target: number, internal: number) {
    const list = samples[internal];
    if (list === 'throws') throw new Error('lost');
    return new Int32Array(list ?? []);
  },
}) as unknown as Parameters<typeof pickSceneFormat>[0];

test('the frame format: half floats for high quality, the 32-bit float format else, 8-bit sRGB as the last resort', () => {
  const all = glWith({ [RGBA16F]: [8, 4, 2], [R11F_G11F_B10F]: [4, 2], [SRGB8_ALPHA8]: [4] });
  assert.deepEqual(pickSceneFormat(all, true, true), { format: 'rgba16f', samples: 4 });
  assert.deepEqual(pickSceneFormat(all, true, false), { format: 'r11g11b10', samples: 4 });
  // a float format that can't be multisampled is passed over: edges would go jagged
  const noHalfMsaa = glWith({ [RGBA16F]: [], [R11F_G11F_B10F]: [4], [SRGB8_ALPHA8]: [4] });
  assert.deepEqual(pickSceneFormat(noHalfMsaa, true, true), { format: 'r11g11b10', samples: 4 });
  const noFloatMsaa = glWith({ [RGBA16F]: [2], [R11F_G11F_B10F]: [], [SRGB8_ALPHA8]: [4] });
  assert.deepEqual(pickSceneFormat(noFloatMsaa, true, false), { format: 'srgb8', samples: 4 });
  // floats not drawable at all
  assert.deepEqual(pickSceneFormat(all, false, true), { format: 'srgb8', samples: 4 });
  // a context that can't even say: no samples rather than a broken frame
  assert.deepEqual(pickSceneFormat(glWith({ [SRGB8_ALPHA8]: 'throws' }), false, true), { format: 'srgb8', samples: 0 });
});

test('dynamic resolution draws into part of the frame target, which keeps its size', () => {
  const bound: (THREE.WebGLRenderTarget | null)[] = [];
  const renderer = {
    getDrawingBufferSize: (out: THREE.Vector2) => out.set(1000, 500),
    getContext: () => glWith({ [RGBA16F]: [4], [R11F_G11F_B10F]: [4], [SRGB8_ALPHA8]: [4] }),
    extensions: { has: (name: string) => name === 'EXT_color_buffer_float' },
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) => bound.push(target),
  } as unknown as THREE.WebGLRenderer;
  const fx = new PostFx();
  fx.begin(renderer, 1);
  const target = bound.at(-1)!;
  assert.equal(fx.format, 'rgba16f');
  assert.equal(target.samples, 4);
  assert.deepEqual([target.width, target.height], [1000, 500]);
  assert.deepEqual(target.viewport.toArray(), [0, 0, 1000, 500]);
  assert.equal(target.scissorTest, false);
  fx.begin(renderer, 0.76);
  assert.equal(bound.at(-1), target, 'the same target: nothing reallocated');
  assert.deepEqual(target.viewport.toArray(), [0, 0, 760, 380]);
  assert.deepEqual(target.scissor.toArray(), [0, 0, 760, 380]);
  assert.equal(target.scissorTest, true, 'the rest is not even cleared');
  const uniforms = (fx as unknown as { final: THREE.ShaderMaterial }).final.uniforms;
  assert.deepEqual(uniforms.uDrawn.value.toArray(), [0.76, 0.76]);
  // the final pass reads up to the middle of the last drawn texel, never past it
  assert.deepEqual(uniforms.uLimit.value.toArray(), [759.5 / 1000, 379.5 / 500]);
  // medium quality: the target is made anew in the lighter format
  fx.setPrecise(false);
  fx.begin(renderer, 1);
  assert.notEqual(bound.at(-1), target);
  assert.equal(fx.format, 'r11g11b10');
  assert.equal(bound.at(-1)!.texture.type, THREE.UnsignedInt101111Type);
  fx.dispose();
});

test('a dark decal darkens linear light as much as it darkened the sRGB canvas', () => {
  const encode = (linear: number) => Math.pow(linear, 1 / 2.2);
  for (const alpha of [0.1, 0.32, 0.42, 0.92]) {
    for (const under of [0.05, 0.3, 0.8]) {
      // before: blended on encoded values
      const before = encode(under) * (1 - alpha);
      // now: blended in linear light with the raised alpha, then encoded
      const now = encode(under * (1 - decalAlpha(alpha)));
      assert.ok(Math.abs(before - now) < 1e-9, `alpha ${alpha} over ${under}: ${before} vs ${now}`);
    }
  }
  assert.equal(decalAlpha(0), 0);
  assert.equal(decalAlpha(1), 1);
});

test('a slow frame is drawn without multisampling; both targets are kept while it goes back and forth', () => {
  const bound: (THREE.WebGLRenderTarget | null)[] = [];
  const renderer = {
    getDrawingBufferSize: (out: THREE.Vector2) => out.set(1000, 500),
    getContext: () => glWith({ [RGBA16F]: [4], [R11F_G11F_B10F]: [4], [SRGB8_ALPHA8]: [4] }),
    extensions: { has: (name: string) => name === 'EXT_color_buffer_float' },
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) => bound.push(target),
  } as unknown as THREE.WebGLRenderer;
  const fx = new PostFx();
  fx.begin(renderer, 1);
  const multisampled = bound.at(-1)!;
  assert.equal(multisampled.samples, 4);
  fx.setMultisample(false);
  fx.begin(renderer, 1);
  const plain = bound.at(-1)!;
  assert.notEqual(plain, multisampled);
  assert.equal(plain.samples, 0);
  assert.deepEqual([plain.width, plain.height], [1000, 500], 'the same size: only the samples go');
  let disposed = 0;
  multisampled.addEventListener('dispose', () => disposed++);
  plain.addEventListener('dispose', () => disposed++);
  // back and forth on the edge of the budget: nothing is made anew, nothing thrown away
  fx.setMultisample(true);
  fx.begin(renderer, 1);
  assert.equal(bound.at(-1), multisampled);
  fx.setMultisample(false);
  fx.begin(renderer, 0.88);
  assert.equal(bound.at(-1), plain);
  assert.equal(disposed, 0);
  // settled on one kind: the other is let go after a while
  for (let i = 0; i < 500; i++) fx.begin(renderer, 0.88);
  assert.equal(bound.at(-1), plain);
  assert.equal(disposed, 1, 'the multisampled target is freed');
  fx.dispose();
  assert.equal(disposed, 2);
});
