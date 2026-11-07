import { createServer } from "vite";

function readPort(name: string, defaultPort: number) {
  const port = Number(process.env[name] || defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(`${name} must be a port between 1 and 65535.`);
  return port;
}

const hostname = "127.0.0.1";
const hostPort = readPort("NTA_PORT", 4317);
const vitePort = readPort("NTA_HMR_PORT", 5173);
if (hostPort === vitePort)
  throw new Error("NTA_HMR_PORT must differ from NTA_PORT.");

// The bundled UI still serves phones and other LAN players.
const build = Bun.spawn(["bun", "run", "build"], {
  stdio: ["inherit", "inherit", "inherit"],
});
const buildStatus = await build.exited;
if (buildStatus !== 0) process.exit(buildStatus);

const target = `http://${hostname}:${hostPort}`;
const vite = await createServer({
  server: {
    host: hostname,
    port: vitePort,
    strictPort: true,
    proxy: {
      // Keep Host and Origin paired for the game server's origin check.
      "/api": { target, changeOrigin: false },
      "/ws": { target, changeOrigin: false, ws: true },
    },
  },
});

try {
  await vite.listen();
  vite.printUrls();

  const detached = process.platform !== "win32";
  const desktop = Bun.spawn(["electrobun", "run", "--env=dev"], {
    env: { ...process.env, NTA_HMR_WINDOW_PORT: String(vitePort) },
    stdio: ["ignore", "inherit", "inherit"],
    detached,
  });
  // Electrobun's CLI spawns the native app as a descendant.
  const stopDesktop = () => {
    try {
      if (detached) process.kill(-desktop.pid, "SIGTERM");
      else desktop.kill();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  };
  process.once("SIGINT", stopDesktop);
  process.once("SIGTERM", stopDesktop);
  try {
    process.exitCode = await desktop.exited;
  } finally {
    process.off("SIGINT", stopDesktop);
    process.off("SIGTERM", stopDesktop);
  }
} finally {
  await vite.close();
}
