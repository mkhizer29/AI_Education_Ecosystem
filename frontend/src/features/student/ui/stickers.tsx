/**
 * Decorative stickers used to sit on the student screens. The Notebook design drops purely
 * decorative art, so this renders nothing; call sites are kept so layouts stay unchanged.
 */
export type StickerKind = "bulb" | "pencil" | "equation" | "star" | "chat" | "check" | "target";

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function Sticker(_props: {
  kind: StickerKind;
  size?: number;
  tilt?: number;
  delay?: number;
  float?: boolean;
  className?: string;
}) {
  return null;
}
