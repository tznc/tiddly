/** Files a plugin carries: images, stylesheets and data dropped onto the workshop. */

export interface Asset {
  /** File name, and the key in the component's `assets` prop. */
  name: string;
  type: string;
  /** Base64 for images and audio, plain text for the rest: how TiddlyWiki stores each type. */
  text: string;
}

export const ASSET_LIMIT_BYTES = 2 * 1024 * 1024;

const BINARY: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  mp3: "audio/mpeg",
};
const TEXT: Record<string, string> = {
  svg: "image/svg+xml",
  css: "text/css",
  json: "application/json",
  csv: "text/csv",
  txt: "text/plain",
  md: "text/x-markdown",
};

export const ASSET_ACCEPT = [...Object.keys(BINARY), ...Object.keys(TEXT)]
  .map((extension) => `.${extension}`)
  .join(",");

const cleanName = (name: string) =>
  (name.split(/[\\/]/).pop() ?? "").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[.-]+/, "");

const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
};

const readBuffer = (file: Blob) =>
  new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });

/** Reads a dropped file. The extension decides the type, because a dropped file can claim any. */
export const readAsset = async (file: File): Promise<Asset> => {
  const name = cleanName(file.name);
  const extension = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();
  const binary = Object.hasOwn(BINARY, extension);
  if (!binary && !Object.hasOwn(TEXT, extension)) {
    throw new Error(
      `${file.name || "This file"} cannot be added. Use PNG, JPG, GIF, WebP, SVG, MP3, CSS, JSON, CSV, TXT or MD files.`,
    );
  }
  if (file.size > ASSET_LIMIT_BYTES) throw new Error(`${file.name} is larger than 2 MB.`);
  const bytes = new Uint8Array(await readBuffer(file));
  return binary
    ? { name, type: BINARY[extension], text: base64(bytes) }
    : { name, type: TEXT[extension], text: new TextDecoder().decode(bytes) };
};
