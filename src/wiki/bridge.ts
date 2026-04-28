import { invoke } from "@tauri-apps/api/core";

export interface TwStatus {
  username: string;
  anonymous: boolean;
  read_only: boolean;
  space: {
    recipe: string;
  };
}

export type TwFields = Record<string, string>;

export interface TwPutTiddlerResult {
  bag: string;
  revision: string;
}

export interface TauriBridge {
  tw_get_status: () => Promise<TwStatus>;
  tw_get_skinny_tiddlers: () => Promise<TwFields[]>;
  tw_get_tiddler: (title: string) => Promise<TwFields>;
  tw_put_tiddler: (title: string, fields: TwFields) => Promise<TwPutTiddlerResult>;
  tw_delete_tiddler: (title: string) => Promise<void>;
}

const bridge: TauriBridge = {
  tw_get_status: () => invoke<TwStatus>("tw_get_status"),
  tw_get_skinny_tiddlers: () => invoke<TwFields[]>("tw_get_skinny_tiddlers"),
  tw_get_tiddler: (title) => invoke<TwFields>("tw_get_tiddler", { title }),
  tw_put_tiddler: (title, fields) =>
    invoke<TwPutTiddlerResult>("tw_put_tiddler", { title, fields }),
  tw_delete_tiddler: (title) => invoke<void>("tw_delete_tiddler", { title }),
};

declare global {
  interface Window {
    __TW_TAURI_BRIDGE__?: TauriBridge;
  }
}

export function installTauriBridge() {
  window.__TW_TAURI_BRIDGE__ = bridge;
}

export function removeTauriBridge() {
  delete window.__TW_TAURI_BRIDGE__;
}
