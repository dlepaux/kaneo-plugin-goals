import type { CSSProperties } from "react";

// A board's colour, the same on every load and in every view: from its slug,
// not its position. The Now view's tokens and the focus chips share it, so a
// chip reads as the legend for the tokens.

const PALETTE = [
  "#3b82f6",
  "#ec4899",
  "#8b5cf6",
  "#10b981",
  "#f59e0b",
  "#06b6d4",
  "#ef4444",
  "#84cc16",
  "#f97316",
  "#14b8a6",
];

export function boardColor(slug: string): string {
  let hash = 0;
  for (const ch of slug) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length] ?? "#3b82f6";
}

// The colour goes to a dot beside the ticket, never to the text: no hue in the
// palette reads at 4.5:1 on a light background.
export function boardVar(color: string): CSSProperties {
  return { "--kpg-board": color } as CSSProperties;
}
