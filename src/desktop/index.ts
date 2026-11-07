import {
  BrowserWindow,
  Utils,
  PATHS,
  ApplicationMenu,
  Updater,
} from "electrobun/main";
import {
  electrobunEventEmitter,
  type ElectrobunEvent,
} from "electrobun/main/events";
import { basename, join } from "node:path";
import { startHost } from "../host/server";
import { migrateLibrary } from "../host/migrate-library";

const diagnostics = (await Updater.localInfo.channel()) === "dev";

async function launchHost() {
  const dataDir = process.env.NTA_DATA_DIR || Utils.paths.userData;
  if (!process.env.NTA_DATA_DIR) {
    const previousDataDir = join(
      Utils.paths.appData,
      "dev.nametheartist.feasibility",
      basename(dataDir),
      "feasibility",
    );
    await migrateLibrary(previousDataDir, dataDir);
  }
  return startHost({
    assets: join(PATHS.VIEWS_FOLDER, "app"),
    dataDir,
    port: Number(process.env.NTA_PORT || 4317),
    diagnostics,
    chooseFolder: () =>
      Utils.openFileDialog({
        canChooseFiles: false,
        canChooseDirectory: true,
        allowsMultipleSelection: true,
      }),
  });
}

const host = await launchHost().catch(async (error: unknown) => {
  const portBusy =
    error instanceof Error && "code" in error && error.code === "EADDRINUSE";
  await Utils.showMessageBox({
    type: "error",
    title: "Name the Artist",
    message: "Couldn’t start Name the Artist",
    detail: portBusy
      ? "The game port is already in use. Close any other copy of the app and try again."
      : "Check that the app can access its local library and try again.",
  });
  process.exit(1);
});

ApplicationMenu.setApplicationMenu([
  { label: "Name the Artist", submenu: [{ role: "quit" }] },
  {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { role: "cut", accelerator: "CmdOrCtrl+X" },
      { role: "copy", accelerator: "CmdOrCtrl+C" },
      { role: "paste", accelerator: "CmdOrCtrl+V" },
      { role: "selectAll", accelerator: "CmdOrCtrl+A" },
    ],
  },
]);
const windowUrl = new URL(host.hostUrl);
if (diagnostics && process.env.NTA_HMR_WINDOW_PORT)
  windowUrl.port = process.env.NTA_HMR_WINDOW_PORT;
const mainWindow = new BrowserWindow({
  title: "Name the Artist",
  url: windowUrl.href,
  frame: { x: 110, y: 70, width: 1160, height: 660 },
  renderer: "native",
});
if (diagnostics) {
  electrobunEventEmitter.on(
    `host-message-${mainWindow.webview.id}`,
    (event: ElectrobunEvent<{ detail: unknown }, unknown>) => {
      const { detail } = event.data;
      if (
        detail &&
        typeof detail === "object" &&
        "type" in detail &&
        detail.type === "nta-host-diagnostic"
      ) {
        console.warn("[NTA webview]", new Date().toISOString(), detail);
      }
    },
  );
}
