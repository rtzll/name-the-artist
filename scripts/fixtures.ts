import { mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
const root = resolve(".dev-data/fixture-library");
for (const [artist, frequency] of [
  ["Amber Ensemble", 220],
  ["Cobalt Quartet", 330],
  ["Moss Orchestra", 440],
] as const) {
  const folder = join(root, artist, "Album, one");
  await mkdir(folder, { recursive: true });
  for (const format of ["mp3", "m4a", "flac"]) {
    const file = join(folder, `Signal ${frequency}.${format}`);
    const child = Bun.spawn(
      [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=${frequency}:duration=24:sample_rate=44100`,
        "-af",
        "volume=0.15",
        file,
      ],
      { stdout: "ignore", stderr: "inherit" },
    );
    if (await child.exited) throw Error("ffmpeg fixture generation failed");
  }
}
console.log(root);
