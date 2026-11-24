import { ArtTile } from "@/components/brand-art";

/**
 * Decorative "stickers" for the student screens: the shared brand art tiles (components/brand-art)
 * under the names the student area already uses. Purely decorative (aria-hidden).
 */
export type StickerKind = "bulb" | "pencil" | "equation" | "star" | "chat" | "check" | "target";

export function Sticker(props: {
  kind: StickerKind;
  size?: number;
  tilt?: number;
  delay?: number;
  float?: boolean;
  className?: string;
}) {
  return <ArtTile {...props} />;
}
