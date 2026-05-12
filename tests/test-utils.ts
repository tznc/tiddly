import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

import { getSharedAppState, openDesktopPath, openDesktopWiki, type SharedAppState, twPutTiddler } from "../src/lib/api";
import type { TwFields } from "@/src/lib/types";
const randomString = () => Math.random().toString(36).substring(2, 15);

export type CreateTiddlerOverrides = { title?: string } & Partial<TwFields>;

function createTempDir(): string {
  return mkdtempSync(join(tmpdir(), "tiddly-test-wiki-"));
}
const require = createRequire(import.meta.url);
const tauriTest = require("../src-tauri/target/index.cjs");

export const getAppState = () => tauriTest.getAppState();

export class TestWiki {
  readonly rootPath: string;

  constructor() {
    this.rootPath = createTempDir();
  }
  async open() {
    return await openDesktopPath(this.rootPath);
  }
  createTiddler(
    overrides: { title?: string; fields?: Partial<TwFields> } = {}
  ) {
    const { title, ...fieldOverrides } = overrides;
    return twPutTiddler(title ?? randomString(), {
      text: randomString(),
      ...fieldOverrides,
    } as unknown as TwFields);
  }
}
