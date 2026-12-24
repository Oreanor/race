import './register-game.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const { setText } = await import('../src/game/hud/indicators.ts');

test('no style looks into the whole page: with one, every text changed on it restyles everything', () => {
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const wide = css.match(/(?:^|[},])\s*(?::root|html|body|main|\.game-shell|\.map)[^{},\s]*:has\([^{]*/g) ?? [];
  assert.deepEqual(wide, []);
});

test('a changed text goes into the text node the element has, and the same text is not written', () => {
  let writes = 0, replaced = 0, data = '';
  const node = { nodeType: 3, nextSibling: null, get data() { return data; }, set data(v) { writes++; data = v; } };
  const element = {
    firstChild: null,
    get textContent() { return this.firstChild ? data : ''; },
    set textContent(v) { replaced++; data = v; this.firstChild = v ? node : null; },
  };
  setText(element, '340 m');
  assert.deepEqual([replaced, writes, data], [1, 0, '340 m']);
  setText(element, '340 m');
  setText(element, '339 m');
  assert.deepEqual([replaced, writes, data], [1, 1, '339 m']);
  setText(element, '');
  assert.equal(element.textContent, '');
});
