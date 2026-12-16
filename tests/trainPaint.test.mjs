import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ShaderLib } from 'three';
import { modelLoader } from '../src/rendering/modelLoader.ts';
import { railModels, trainPaint } from '../src/rendering/trainPaint.ts';

test('rail paint shares one program across models and needs no texture at either LOD', async () => {
  const loader = modelLoader();
  const programs = new Set(), schemes = new Set();
  for (const [name, file] of Object.entries(railModels)) {
    const shader = { ...ShaderLib.standard, uniforms: {} };
    trainPaint(shader, name);
    programs.add(shader.fragmentShader);
    schemes.add(shader.uniforms.uRailModel.value);
    assert.match(shader.fragmentShader, /railColor\(vRail\)/);
    assert.doesNotMatch(shader.fragmentShader, /#include <map_fragment>|texture2D/);

    for (const prefix of ['', 'lod/']) {
      const url = new URL('../public/models/trains/' + prefix + file, import.meta.url);
      const bytes = await readFile(url);
      const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
      assert.equal(gltf.parser.json.images, undefined, url.href);
      assert.equal(gltf.parser.json.textures, undefined, url.href);
      const mesh = gltf.scene.getObjectByProperty('isMesh', true);
      assert.equal(mesh.material.map, null, url.href);
      assert.equal(mesh.geometry.attributes.uv, undefined, url.href);
      // Paint is authored in the original local grid, including on the far mesh.
      const declared = mesh.geometry.boundingBox.clone();
      mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox;
      assert.ok(bounds.equals(declared), url.href);
      assert.ok(bounds.min.x >= 0 && bounds.min.x < 256 && Math.abs(bounds.max.x - 16383) < 256, url.href);
    }
  }
  assert.equal(programs.size, 1);
  assert.equal(schemes.size, Object.keys(railModels).length);
});
