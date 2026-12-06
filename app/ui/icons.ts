import type { Html } from "effect/ui/html";

export type IconName =
  | "arrow-right"
  | "check"
  | "copy"
  | "disc"
  | "folder-open"
  | "headphones"
  | "list-music"
  | "moon"
  | "play"
  | "sun"
  | "users"
  | "x";

export function Icon<M>(
  h: Html.H<M>,
  name: IconName,
  options?: {
    readonly size?: number;
    readonly className?: string;
    readonly strokeWidth?: number;
  },
) {
  const size = String(options?.size ?? 16);
  const strokeWidth = String(options?.strokeWidth ?? 1.75);
  const svg = h.svg
    .class(options?.className)
    .attrs({
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": strokeWidth,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });

  switch (name) {
    case "arrow-right":
      return svg.children(
        h.path.attrs({ d: "M5 12h14" }),
        h.path.attrs({ d: "m12 5 7 7-7 7" }),
      );
    case "check":
      return svg.children(h.path.attrs({ d: "M20 6 9 17l-5-5" }));
    case "copy":
      return svg.children(
        h.rect.attrs({ width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }),
        h.path.attrs({ d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }),
      );
    case "disc":
      return svg.children(
        h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
        h.path.attrs({ d: "M6 12c0-1.7.7-3.2 1.8-4.2" }),
        h.circle.attrs({ cx: "12", cy: "12", r: "2" }),
        h.path.attrs({ d: "M18 12c0 1.7-.7 3.2-1.8 4.2" }),
      );
    case "folder-open":
      return svg.children(
        h.path.attrs({
          d: "m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",
        }),
      );
    case "headphones":
      return svg.children(
        h.path.attrs({
          d: "M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3",
        }),
      );
    case "list-music":
      return svg.children(
        h.path.attrs({ d: "M21 15V6" }),
        h.path.attrs({ d: "M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" }),
        h.path.attrs({ d: "M12 12H3" }),
        h.path.attrs({ d: "M16 6H3" }),
        h.path.attrs({ d: "M12 18H3" }),
      );
    case "moon":
      return svg.children(
        h.path.attrs({ d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" }),
      );
    case "play":
      return svg.children(h.polygon.attrs({ points: "6 3 20 12 6 21 6 3" }));
    case "sun":
      return svg.children(
        h.circle.attrs({ cx: "12", cy: "12", r: "4" }),
        h.path.attrs({ d: "M12 2v2" }),
        h.path.attrs({ d: "M12 20v2" }),
        h.path.attrs({ d: "m4.93 4.93 1.41 1.41" }),
        h.path.attrs({ d: "m17.66 17.66 1.41 1.41" }),
        h.path.attrs({ d: "M2 12h2" }),
        h.path.attrs({ d: "M20 12h2" }),
        h.path.attrs({ d: "m6.34 17.66-1.41 1.41" }),
        h.path.attrs({ d: "m19.07 4.93-1.41 1.41" }),
      );
    case "users":
      return svg.children(
        h.path.attrs({ d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" }),
        h.circle.attrs({ cx: "9", cy: "7", r: "4" }),
        h.path.attrs({ d: "M22 21v-2a4 4 0 0 0-3-3.87" }),
        h.path.attrs({ d: "M16 3.13a4 4 0 0 1 0 7.75" }),
      );
    case "x":
      return svg.children(
        h.path.attrs({ d: "M18 6 6 18" }),
        h.path.attrs({ d: "m6 6 12 12" }),
      );
  }
}
