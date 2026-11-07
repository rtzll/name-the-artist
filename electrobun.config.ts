import type { ElectrobunConfig } from "electrobun";
export default {
  app: {
    name: "Name the Artist",
    identifier: "com.christianrotzoll.nametheartist",
    version: "0.1.1",
  },
  build: {
    mainProcess: "bun",
    bun: { entrypoint: "src/desktop/index.ts" },
    copy: { "build/client": "views/app" },
    buildFolder: "desktop-build",
    artifactFolder: "artifacts",
    mac: { bundleCEF: false, icons: "assets/icon.iconset" },
    win: { bundleCEF: false, icon: "assets/icon.png" },
    linux: { bundleCEF: false, icon: "assets/icon.png" },
  },
  runtime: { exitOnLastWindowClosed: true },
} satisfies ElectrobunConfig;
