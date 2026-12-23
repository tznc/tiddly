import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const block = (selector) => {
  const start = css.indexOf(`${selector}{`);
  assert.notEqual(start, -1, `missing block ${selector}`);
  const body = css.slice(start + selector.length + 1, css.indexOf("}", start));
  return Object.fromEntries(
    body
      .split(";")
      .map((d) => d.trim())
      .filter((d) => d.startsWith("--"))
      .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]),
  );
};

const light = block(':root,[data-theme="light"]');
const dark = block('[data-theme="dark"]');
const systemDark = block(':root:not([data-theme="light"])');
const semantic = (t) => Object.keys(t).filter((k) => k.startsWith("--color-"));

const resolve = (value, theme) => {
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  return ref ? resolve(theme[ref[1]] ?? light[ref[1]], theme) : value;
};

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("the dark theme sets every semantic colour the light theme sets", () => {
  assert.deepEqual(semantic(dark).sort(), semantic(light).sort());
});

test("the system dark theme matches the data-theme dark block", () => {
  for (const key of semantic(dark)) assert.equal(systemDark[key], dark[key], key);
});

const pairs = [
  ["--color-ink", "--color-bg", 7],
  ["--color-muted", "--color-bg", 4.5],
  ["--color-muted", "--color-surface", 4.5],
  ["--color-muted", "--color-surface-2", 4.5],
  ["--color-action-ink", "--color-action", 4.5],
  ["--color-action", "--color-bg", 3],
  ["--color-accent-soft-ink", "--color-accent-soft", 4.5],
  ["--color-focus", "--color-bg", 3],
];

for (const [name, theme] of [
  ["light", light],
  ["dark", dark],
]) {
  for (const [fg, bg, min] of pairs) {
    test(`${name}: ${fg} on ${bg} is at least ${min}:1`, () => {
      const ratio = contrast(resolve(theme[fg], theme), resolve(theme[bg], theme));
      assert.ok(ratio >= min, `${ratio.toFixed(2)}:1`);
    });
  }
}
