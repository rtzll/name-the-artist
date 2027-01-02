// Pure helpers for the round orb: the countdown colour and the level followers.

export type Rgb = [number, number, number];

const hex = (value: string): Rgb => [
  parseInt(value.slice(1, 3), 16) / 255,
  parseInt(value.slice(3, 5), 16) / 255,
  parseInt(value.slice(5, 7), 16) / 255,
];
const toLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
const toSrgb = (c: number) =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;

function oklab(color: Rgb): Rgb {
  const r = toLinear(color[0]);
  const g = toLinear(color[1]);
  const b = toLinear(color[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.min(1, Math.max(0, toSrgb(c)))) as Rgb;
}

const toLch = ([L, a, b]: Rgb): Rgb => [
  L,
  Math.hypot(a, b),
  (Math.atan2(b, a) * 180) / Math.PI,
];
const fromLch = ([L, C, h]: Rgb): Rgb => [
  L,
  C * Math.cos((h * Math.PI) / 180),
  C * Math.sin((h * Math.PI) / 180),
];

// Cool for the first half of the round, then it heats up. "warm" sends the hue
// up through violet and pink; the short way from blue to orange goes grey.
const firstColor = toLch(oklab(hex("#4cd6ff")));
const stops: [number, Rgb, "warm"?][] = (
  [
    [0.48, "#4cb4ff"],
    [0.68, "#ff9a3a", "warm"],
    [0.86, "#ff5a2a"],
    [1, "#ff2b3a"],
  ] as const
).map(([at, color, path]) => [at, toLch(oklab(hex(color))), path]);

/** The orb's colour for a round that is `progress` (0 to 1) of the way through. */
export function orbColor(progress: number): Rgb {
  const p = Math.min(1, Math.max(0, progress));
  let start = 0;
  let from = firstColor;
  for (const [end, to, path] of stops) {
    if (p > end) {
      start = end;
      from = to;
      continue;
    }
    const k = (p - start) / (end - start);
    let hue = to[2] - from[2];
    if (path === "warm") while (hue < 0) hue += 360;
    else if (hue > 180) hue -= 360;
    else if (hue < -180) hue += 360;
    return fromOklab(
      fromLch([
        from[0] + (to[0] - from[0]) * k,
        from[1] + (to[1] - from[1]) * k,
        from[2] + hue * k,
      ]),
    );
  }
  return fromOklab(fromLch(from));
}

/**
 * A critically damped spring (no overshoot) that settles in about `response`
 * seconds. It starts at its first target and carries its velocity when the
 * target moves, so a change of screen mid-glide never jumps.
 */
export function createSpring(response: number) {
  const omega = (2 * Math.PI) / response;
  let value: number | undefined;
  let velocity = 0;
  return (target: number, dt: number, instant = false) => {
    if (value === undefined || instant) {
      value = target;
      velocity = 0;
      return value;
    }
    const steps = 4;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      velocity += (omega * omega * (target - value) - 2 * omega * velocity) * h;
      value += velocity * h;
    }
    return value;
  };
}

/**
 * Follows one frequency band: rises fast, falls slowly, and scales itself to the
 * loudest recent value so quiet and loud tracks both move the orb. Returns 0 to 1.
 */
export function createFollower(attack: number, release: number, floor: number) {
  let value = 0;
  let peak = floor;
  return (raw: number) => {
    peak = Math.max(raw, peak * 0.997, floor);
    const target = Math.min(1, raw / peak);
    value += (target - value) * (target > value ? attack : release);
    return value;
  };
}
