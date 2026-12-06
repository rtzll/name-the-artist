import type { Html } from "effect/ui/html";
import qrcode from "qrcode-generator";

export function QrCode<M>(
  h: Html.H<M>,
  options: {
    readonly value: string;
    readonly size?: number;
    readonly margin?: number;
    readonly title?: string;
  },
) {
  const size = options.size ?? 152;
  const margin = options.margin ?? 2;
  const qr = qrcode(0, "M");
  qr.addData(options.value);
  qr.make();
  const count = qr.getModuleCount();
  const total = count + margin * 2;
  const parts: string[] = [];
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        parts.push(`M${col + margin},${row + margin}h1v1h-1z`);
      }
    }
  }

  return h.svg
    .attrs({
      width: String(size),
      height: String(size),
      viewBox: `0 0 ${total} ${total}`,
      role: "img",
      "aria-label": options.title ?? "QR code",
      "shape-rendering": "crispEdges",
    })
    .children(
      h.rect.attrs({
        width: String(total),
        height: String(total),
        fill: "#ffffff",
      }),
      h.path.attrs({
        d: parts.join(""),
        fill: "#171717",
      }),
    );
}
