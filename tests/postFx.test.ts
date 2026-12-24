import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { pickSceneFormat, PostFx } from '../src/world3d/map/postFx.ts';
import { JUDGMENT_DAY } from '../src/world3d/map/judgmentDay.ts';
import { decalAlpha } from '../src/world3d/map/darkDecal.ts';

const { baseUniforms, groundMaterial, overlayMaterial } = await import('../src/world3d/map/materials.ts');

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

/**
 * A renderer whose GPU can (or cannot) draw half floats: `ext` the extension, `complete` the
 * probe framebuffer's status, `samples` the frame formats' multisampling. Records each pass.
 */
const rendererFor = ({ ext, complete, samples, size = [1000, 500] }: { ext: boolean; complete: boolean; samples: Record<number, number[]>; size?: [number, number] }) => {
  const FRAMEBUFFER_COMPLETE = 0x8cd5, INCOMPLETE = 0x8cd6;
  const gl = {
    ...glWith(samples),
    TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069, FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6,
    COLOR_ATTACHMENT0: 0x8ce0, FRAMEBUFFER_COMPLETE, RGBA: 0x1908, HALF_FLOAT: 0x140b,
    bound: { texture: 'old texture' as unknown, framebuffer: 'old framebuffer' as unknown },
    probes: 0,
    getParameter(name: number) { return name === 0x8069 ? this.bound.texture : this.bound.framebuffer; },
    createTexture: () => ({}), deleteTexture() {}, createFramebuffer: () => ({}), deleteFramebuffer() {},
    bindTexture(_t: number, texture: unknown) { this.bound.texture = texture; },
    bindFramebuffer(_t: number, framebuffer: unknown) { this.bound.framebuffer = framebuffer; },
    texImage2D() {}, framebufferTexture2D() {},
    checkFramebufferStatus() { this.probes++; return complete ? FRAMEBUFFER_COMPLETE : INCOMPLETE; },
  };
  const passes: (THREE.WebGLRenderTarget | null)[] = [];
  let current: THREE.WebGLRenderTarget | null = null;
  const inited = new Set<THREE.WebGLRenderTarget>();
  const renderer = {
    gl, passes, inited, autoClear: true,
    getDrawingBufferSize: (out: THREE.Vector2) => out.set(size[0], size[1]),
    getContext: () => gl,
    extensions: { has: (name: string) => ext && name === 'EXT_color_buffer_float' },
    getRenderTarget: () => current,
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) => { current = target; },
    initRenderTarget: (target: THREE.WebGLRenderTarget) => { inited.add(target); },
    initTexture() {},
    compile() {},
    render: () => { passes.push(current); },
  };
  return renderer as typeof renderer & THREE.WebGLRenderer;
};
const ALL = { [RGBA16F]: [4], [R11F_G11F_B10F]: [4], [SRGB8_ALPHA8]: [4] };
type Inside = { bloomA: THREE.WebGLRenderTarget | null; bloomB: THREE.WebGLRenderTarget | null; final: THREE.ShaderMaterial; black: THREE.Texture };

test('only the cinema lens samples depth, on both the live and the multisampled target', () => {
  const r = rendererFor({ ext: true, complete: true, samples: ALL });
  const map = new PostFx();
  map.begin(r);
  assert.equal(r.getRenderTarget()?.depthTexture, null);
  map.finish(r, 1);
  assert.equal((map as unknown as Inside).final.uniforms.uDepth, undefined);
  map.dispose();

  const focus = new THREE.Vector2(320, .01);
  const movie = new PostFx({ focus, shutter: new THREE.Vector4() });
  const { final } = movie as unknown as Inside;
  for (const msaa of [false, true, false]) {
    movie.setMultisample(msaa);
    movie.begin(r, msaa ? 1 : .75);
    const target = r.getRenderTarget()!;
    assert.equal(target.samples, msaa ? 4 : 0);
    assert.ok(target.depthTexture instanceof THREE.DepthTexture);
    movie.finish(r, 1);
    assert.equal(final.uniforms.uDepth.value, target.depthTexture);
    assert.equal(final.uniforms.uFocus.value, focus);
    assert.equal(movie.passes, 4, 'use the existing final pass');
  }
  movie.dispose();
});

test('the frame has a stencil where the scene marks its land, in one texture with the depth, and is made anew when that changes', () => {
  const r = rendererFor({ ext: true, complete: true, samples: ALL });
  const fx = Object.assign(new PostFx(), { water: true, stencil: true });
  fx.begin(r);
  const marked = r.getRenderTarget()!;
  assert.equal(marked.stencilBuffer, true);
  assert.equal(marked.resolveStencilBuffer, false);
  assert.equal(marked.depthTexture?.format, THREE.DepthStencilFormat);
  assert.equal(marked.depthTexture?.type, THREE.UnsignedInt248Type);
  fx.begin(r);
  assert.equal(r.getRenderTarget(), marked);
  fx.stencil = false;
  fx.begin(r);
  assert.equal(r.getRenderTarget()!.stencilBuffer, false);
  assert.equal(r.getRenderTarget()!.depthTexture?.format, THREE.DepthFormat);
  fx.dispose();

  const land = groundMaterial(baseUniforms('#ffffff')), lawn = overlayMaterial(baseUniforms('#ffffff'));
  assert.deepEqual([land.stencilWrite, land.stencilFunc, land.stencilZPass], [true, THREE.AlwaysStencilFunc, THREE.ReplaceStencilOp]);
  assert.deepEqual([lawn.stencilWrite, lawn.stencilFunc, lawn.stencilWriteMask], [true, THREE.EqualStencilFunc, 0]);
  assert.equal(lawn.stencilRef, land.stencilRef);
  assert.notEqual(land.stencilRef, 0, 'a cleared stencil is not land');
});

test('no float targets: no bloom targets, one final pass, a frame all the same', () => {
  const r = rendererFor({ ext: false, complete: false, samples: { [SRGB8_ALPHA8]: [4] } });
  const fx = new PostFx();
  fx.prepare(r);
  const inside = fx as unknown as Inside;
  assert.equal(inside.bloomA, null);
  assert.equal(inside.bloomB, null);
  assert.equal(r.inited.size, 1, 'only the frame target is made');
  assert.equal(fx.format, 'srgb8');
  fx.begin(r, 1);
  r.render();
  r.passes.length = 0;
  fx.finish(r, 1);
  assert.deepEqual(r.passes, [null], 'one pass, onto the canvas');
  assert.equal(fx.passes, 1);
  assert.equal(inside.final.uniforms.uBloom.value, inside.black);
  assert.equal(inside.final.uniforms.uBloomStrength.value, 0);
  assert.equal(fx.bloomActive, false);
  assert.equal(r.gl.probes, 0, 'no extension: not even probed');
  fx.dispose();
});

test('floats drawable but not multisampled: an 8-bit frame, and its bloom still drawn', () => {
  const r = rendererFor({ ext: true, complete: true, samples: { [RGBA16F]: [], [R11F_G11F_B10F]: [], [SRGB8_ALPHA8]: [4] } });
  const fx = new PostFx();
  fx.prepare(r);
  assert.equal(fx.format, 'srgb8');
  assert.equal(fx.bloomActive, true);
  assert.equal(r.gl.probes, 1);
  assert.deepEqual([r.gl.bound.texture, r.gl.bound.framebuffer], ['old texture', 'old framebuffer'], 'the probe put the bindings back');
  fx.begin(r, 1);
  r.passes.length = 0;
  fx.finish(r, 0);
  assert.equal(r.passes.length, 4);
  fx.begin(r, 1);
  fx.finish(r, 0);
  assert.equal(r.gl.probes, 1, 'probed once, not every frame');
  fx.dispose();
});

test('an incomplete half-float framebuffer turns bloom off though the extension is there', () => {
  const r = rendererFor({ ext: true, complete: false, samples: ALL });
  const fx = new PostFx();
  fx.begin(r, 1);
  fx.finish(r, 1);
  assert.equal(fx.passes, 1);
  assert.equal((fx as unknown as Inside).bloomA, null);
  fx.dispose();
});

test('full HDR: four passes after the scene with bloom, one without; low → high → low frees and remakes the glow', () => {
  const r = rendererFor({ ext: true, complete: true, samples: ALL });
  const fx = new PostFx();
  const inside = fx as unknown as Inside;
  fx.prepare(r);
  assert.equal(fx.format, 'rgba16f');
  assert.equal(r.inited.size, 3, 'frame and both glow targets');
  fx.begin(r, 1);
  r.render();
  r.passes.length = 0;
  fx.finish(r, 1);
  assert.deepEqual(r.passes, [inside.bloomA, inside.bloomB, inside.bloomA, null]);
  assert.equal(inside.final.uniforms.uBloom.value, inside.bloomA!.texture);
  assert.ok(Math.abs(inside.final.uniforms.uBloomStrength.value - (0.22 + JUDGMENT_DAY.grade.bloomNight)) < 1e-9);
  // low quality: the glow's targets are freed, nothing points at them
  const [a, b] = [inside.bloomA!, inside.bloomB!];
  let freed = 0;
  a.addEventListener('dispose', () => freed++);
  b.addEventListener('dispose', () => freed++);
  fx.bloom = false;
  fx.begin(r, 1);
  r.passes.length = 0;
  fx.finish(r, 1);
  assert.equal(freed, 2);
  assert.equal(inside.bloomA, null);
  assert.equal(inside.bloomB, null);
  assert.deepEqual(r.passes, [null]);
  assert.equal(inside.final.uniforms.uBloom.value, inside.black);
  // high again: made anew; multisampling off changes nothing for the glow
  fx.bloom = true;
  fx.setMultisample(false);
  fx.begin(r, 0.76);
  r.passes.length = 0;
  fx.finish(r, 0);
  assert.equal(r.passes.length, 4);
  assert.notEqual(inside.bloomA, a);
  assert.deepEqual([inside.bloomA!.width, inside.bloomA!.height], [250, 125], 'a quarter of the full target');
  fx.dispose();
  assert.equal(inside.bloomA, null);
});

test('a new size remakes the glow targets at a quarter of it', () => {
  const r = rendererFor({ ext: true, complete: true, samples: ALL });
  const fx = new PostFx();
  const inside = fx as unknown as Inside;
  fx.begin(r, 1);
  const a = inside.bloomA!;
  let freed = 0;
  a.addEventListener('dispose', () => freed++);
  r.getDrawingBufferSize = (out: THREE.Vector2) => out.set(3840, 2160);
  fx.begin(r, 1);
  assert.equal(freed, 1);
  assert.deepEqual([inside.bloomA!.width, inside.bloomA!.height], [960, 540]);
  fx.dispose();
});

test('no material can write more light than the frame has numbers for', () => {
  const [, most] = THREE.ShaderChunk.opaque_fragment.match(/gl_FragColor = vec4\( min\( outgoingLight, vec3\( ([\d.]+) \) \)/) ?? [];
  assert.ok(Number(most) > 8, 'the bloom still tells a lamp from a white wall');
  assert.ok(THREE.DataUtils.fromHalfFloat(THREE.DataUtils.toHalfFloat(Number(most))) < 65504);
});
