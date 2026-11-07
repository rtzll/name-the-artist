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
console.log("NTA_HOST_URL=" + host.hostUrl);
