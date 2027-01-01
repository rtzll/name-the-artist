# Name the Artist

A Mac plays a clip from your library. You name the artist. Friends on the same network can join.

![The Mac host window mid-round next to two phones: one player choosing between four artists, another seeing the reveal with a correct answer](docs/screenshots/overview.png)

<sub>Demo library with made-up artists.</sub>

Use Node.js 26.15.1 (LTS) and Bun 1.5.0 for development on Apple Silicon. With [proto](https://moonrepo.dev/proto), `proto use` installs that Node version from [.prototools](.prototools). The first desktop build downloads the Electrobun version in [hutch.config.ts](hutch.config.ts). Electrobun 2.0.8 bundles its own Bun 1.4.4 runtime.

```sh
bun install --frozen-lockfile
bun run dev
```

## Map

`src/desktop/index.ts` starts the app. It opens one window onto a Bun server, `src/host/server.ts`. That server holds the track index (`src/host/library.ts`, SQLite + Effect `LibraryService`), the game (`src/shared/game.ts`, Effect v4 `GameRoom` service + `src/shared/protocol.ts` Schemas, memory only), and a host token. The UI is built with Effect UI (`app/root.ts`, `app/pages/host-page.ts` for the host window, `app/pages/player-page.ts` for `/join` on phones). `app/fluid/theme.css` carries the Fluid Functionalism design tokens.

The index stores paths. Removing a track deletes the row and leaves the file where it is.

Import walks absolute paths and skips names that start with `.`. A folder that already contains audio, or one imported with `asOneArtist`, is a single artist — its own folder name — including nested albums. A folder of folders is one artist per child. A bare file takes the parent folder’s name. Formats: mp3, m4a, flac, wav, ogg, aac, aiff. The title is the filename. A game needs two artists.

## Round

Lobby, playing, reveal. Clients receive `publicState`. During play that view includes the choices and who has answered, and withholds the correct artist, the title, and the points just earned. Those appear at reveal. The answering socket is told only its own locked option.

A correct answer scores 800, plus up to 200 for answering early. The window is `ROUND_MS` (20 seconds). The host plays a random slice of that length, then pauses. Solo reveals when the answer lands. A group round runs until the clock ends or the host ends it.

`POST /api/prepare` picks the track and the choices — the artist plus up to three others — and returns `{ id, trackId }`. `POST /api/start` enters `playing`.

Round counts are 5, 10, and 20. Import and remove fail once a mode is set, and while an import is already running. Join stops at 32 players. Reset rotates the invite and closes player sockets.

## Access

`POST /api/join` is open to the room. Other `/api/` routes need the host token, sent as `Authorization: Bearer`, or as `?host=` on `/ws` and `/api/audio`. The token is the `host` value in the window URL hash. `Host` has to be localhost or a local IPv4 address. A mismatched `Origin` is rejected.

Guesses are WebSocket messages, `{ type: "answer" }`, checked against the open round and the socket’s player.

## Working on it

`bun run dev` builds, then serves the window from Vite at `127.0.0.1:5173` and proxies `/api` and `/ws` to the game server. Phones still get the UI bundled at startup. Reloading the window reconnects, and can cut off the clip. Server and desktop changes need a restart. `NTA_HMR_PORT` moves Vite and has to differ from `NTA_PORT`.

`bun run dev:bundled` skips Vite. `bun run package` builds the stable app.

To run the CI checks after installing dependencies, prepare the Electrobun devkit first. TypeScript extends its generated `tsconfig.json`.

```sh
bun run prepare:desktop
bun run lint
bun run typecheck
bun test tests
bun run build
```

`bun run fixtures` needs ffmpeg and writes `.dev-data/fixture-library`. `bun run build:web` then `bun run serve:browser` uses port 4318 and `.dev-data/browser`, and prints `NTA_HOST_URL`. That URL is the host. With `NTA_MUTE=1` the printed URL ends in `&mute=1`, and that tab plays no clips or interface sounds.

The desktop server listens on 4317. `NTA_PORT` and `NTA_DATA_DIR` set the port and the library directory. A dev build logs host failures with the operation and the stage: the terminal for the desktop app, the browser console for `serve:browser`.

## License

MIT, see [LICENSE](LICENSE).

`app/fluid/theme.css` is derived from the [Fluid Functionalism registry](https://github.com/mickadesign/fluid-functionalism/tree/7e6ae290dd8f5a7657ae4a433a42e165bac3ece4) and composes the registry theme for the app. Fluid’s [MIT license and copyright notice](app/fluid/LICENSE) accompany the source.
