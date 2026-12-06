import { resolve } from "node:path";
import { startHost } from "./server";
import { migrateLibrary } from "./migrate-library";

const dataDir = resolve(".dev-data/browser");
await migrateLibrary(resolve(".feasibility/browser"), dataDir);

const host = await startHost({
  assets: resolve("build/client"),
  dataDir,
  diagnostics: true,
  port: Number(process.env.NTA_PORT || 4318),
});
// NTA_MUTE=1 hands out a host URL that plays no sound, for automated testing.
const mute = process.env.NTA_MUTE === "1" ? "&mute=1" : "";
console.log("NTA_HOST_URL=" + host.hostUrl + mute);
