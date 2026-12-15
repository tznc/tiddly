import type { CSSProperties } from "react";
import { Img, staticFile } from "remotion";

/** The app icon, rounded and lifted as on the site's hero. */
export function Logo({ size, style }: { size: number; style?: CSSProperties }) {
  return (
    <Img
      src={staticFile("img/logo.png")}
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.23,
        boxShadow: "0 16px 40px -12px rgba(29,28,46,0.35)",
        ...style,
      }}
    />
  );
}
