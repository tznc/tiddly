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
  for (const [name, slug, sections] of entries) {
    const page = readFileSync(`docs/reference/plugins/${slug}.md`, 'utf8');
    assert.ok(page.includes(`# ${name}\n`), slug);
    const headings = page.split(/^## /m).slice(1);
    for (const [anchor, symbols] of Object.entries(sections)) {
      const section = headings.find(text => text.split('\n')[0]?.toLowerCase().replaceAll(' ', '-') === anchor);
      assert.ok(section, `${slug} missing #${anchor}`);
      for (const symbol of symbols) assert.ok(section.includes(symbol), `${slug} missing ${symbol}`);
    }
  }
});

test('the anchor reference includes all extension points', () => {
  const page = readFileSync('docs/reference/plugin-api/anchors.md', 'utf8');
  for (const {name} of ANCHORS) assert.ok(page.includes(name), name);
});
