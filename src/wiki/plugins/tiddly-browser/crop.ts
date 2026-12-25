import type { ClipRect } from "./messages";

/** Cuts `rect` out of a picture of the visible page. Both are base64 PNGs. */
export const cropPng = async (png: string, rect: ClipRect): Promise<string> => {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  // The picture is in device pixels, the box in the page's CSS pixels.
  const scale = image.naturalWidth / rect.viewWidth;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.width * scale));
  canvas.height = Math.max(1, Math.round(rect.height * scale));
  const { width, height } = canvas;
  canvas.getContext("2d")?.drawImage(image, rect.x * scale, rect.y * scale, width, height, 0, 0, width, height);
  return canvas.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
};
