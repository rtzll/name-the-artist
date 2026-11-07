# Name the Artist

Name the Artist is a music guessing game for Apple Silicon Macs. Play solo or
host a game for friends on the same Wi-Fi. The Mac plays short clips from your
music library, and players guess the artist.

## Run from source

Use an Apple Silicon Mac with Node.js 22.22 or newer and Bun 1.4.4. The first
desktop build downloads the Electrobun toolchain pinned in
[hutch.config.ts](hutch.config.ts).

```sh
bun install --frozen-lockfile
bun run dev
```

## Play

1. Use **Choose folders** to add artist folders or a collection with one
   folder per artist. An artist folder with tracks at its top level can also
   contain nested albums. If an artist folder contains only album folders, you
   can group them under that artist using **Browse tracks** → **Import as one
   artist**. Add at least two artists.
2. Pick a round count and choose **Play solo** or **Host on Wi-Fi**.
3. For a Wi-Fi game, have players join the same trusted local network and scan
   the QR code. Wait until everyone connects before starting the first round.
4. Guess within 20 seconds. A correct answer earns 800 points, plus up to 200
   for answering quickly.

The Mac keeps the music files and a local SQLite index. Phones receive choices
and results over the local network. **Remove** in the track list removes the
index entry and leaves the original file in place.

## Development

```sh
bun run prepare:desktop
bun run typecheck
bun test
bun run build
```

Run `bun run dev` to hot-reload React and CSS in the desktop window while
the game host keeps running. A full page refresh reconnects to the
same game and can interrupt the current clip. Restart the command for
desktop or game-server changes. Phones use the player UI bundled at startup.
Vite listens on `127.0.0.1:5173` by default. Set `NTA_HMR_PORT` to change it.
Run `bun run dev:bundled` to test the desktop app with its bundled UI.

With FFmpeg installed, `bun run fixtures` generates synthetic audio under
`.dev-data/fixture-library`. For browser development, run `bun run build:web`
and `bun run serve:browser`, then open the host URL printed in the terminal.
Keep that URL local because it grants access to the development host controls.

During desktop development, the terminal shows host request and audio failures
with the operation and failure stage. For browser development, host UI
diagnostics appear in the browser console.

The desktop host uses port 4317 by default. Set `NTA_PORT` or `NTA_DATA_DIR`
when running the desktop app to use a different port or library directory.

## License

Name the Artist is available under the [MIT License](LICENSE).

The interface includes source from the
[Fluid Functionalism registry](https://github.com/mickadesign/fluid-functionalism/tree/7e6ae290dd8f5a7657ae4a433a42e165bac3ece4).
The local copies use relative imports, adapt the Card links for React Router,
and compose the registry theme for the app. Fluid’s
[MIT license and copyright notice](app/fluid/LICENSE) accompany the source.
