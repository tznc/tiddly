import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {entries} from '../src/components/PluginIndex/entries.ts';
import {FIRST_PARTY_PLUGINS} from '../../src/wiki/plugins/registry.ts';
import {ANCHORS} from '../../src/wiki/plugins/anchors.ts';

test('every built-in plugin has one searchable reference page', () => {
  const slugs = new Set(entries.map(([, slug]) => slug));
  assert.equal(slugs.size, entries.length);
  for (const {slug} of FIRST_PARTY_PLUGINS) assert.ok(slugs.has(slug), slug);
  for (const [name, slug, symbols] of entries) {
    const page = readFileSync(`docs/reference/plugins/${slug}.md`, 'utf8');
    assert.ok(page.includes(`# ${name}\n`), slug);
    for (const symbol of symbols) assert.ok(page.includes(symbol), `${slug} missing ${symbol}`);
  }
});

test('the anchor reference includes all extension points', () => {
  const page = readFileSync('docs/reference/plugin-api/anchors.md', 'utf8');
  for (const {name} of ANCHORS) assert.ok(page.includes(name), name);
});
