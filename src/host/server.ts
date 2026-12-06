import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join, resolve, sep } from "node:path";
import type { ServerWebSocket } from "bun";
import { Effect, Exit, Option, Schema, Scope, Stream } from "effect";

import {
  makeGameRoom,
  publicState,
  SOLO_ID,
  type GameState,
  type Round,
} from "../shared/game";
import {
  ClientWsMessage,
  ConfigureGameRequest,
  FolderImportRequest,
  ImportRequest,
  JoinRequest,
  PrepareRoundRequest,
  RemoveTrackRequest,
  RenamePlayerRequest,
  StartRoundRequest,
  type RoomState,
  type Track,
} from "../shared/protocol";
import { Library } from "./library";

type SocketData = { playerId: string | null; host: boolean };

const decodeJoinRequest = Schema.decodeUnknownOption(JoinRequest);
const decodeConfigureGame = Schema.decodeUnknownOption(ConfigureGameRequest);
const decodeFolderImport = Schema.decodeUnknownOption(FolderImportRequest);
const decodeImportRequest = Schema.decodeUnknownOption(ImportRequest);
const decodeRemoveTrack = Schema.decodeUnknownOption(RemoveTrackRequest);
const decodeRenamePlayer = Schema.decodeUnknownOption(RenamePlayerRequest);
const decodePrepareRound = Schema.decodeUnknownOption(PrepareRoundRequest);
const decodeStartRound = Schema.decodeUnknownOption(StartRoundRequest);
const decodeClientWs = Schema.decodeUnknownOption(ClientWsMessage);

export async function startHost(options: {
  assets: string;
  dataDir: string;
  port?: number;
  hostname?: string;
  diagnostics?: boolean;
  chooseFolder?: () => Promise<string[]>;
}) {
  await mkdir(options.dataDir, { recursive: true });
  const library = new Library(join(options.dataDir, "library.sqlite"));
  const scope = Effect.runSync(Scope.make());
  const room = await Effect.runPromise(
    makeGameRoom().pipe(Scope.provide(scope)),
  );

  const hostToken = randomBytes(24).toString("hex");
  let invite = randomBytes(16).toString("hex");
  let importing = false;
  const players = new Map<string, string>();
  const sockets = new Set<ServerWebSocket<SocketData>>();
  let pending: Round | null = null;

  const addresses = () => [
    ...new Set(
      Object.values(networkInterfaces())
        .flatMap((items) => items ?? [])
        .filter((a) => a.family === "IPv4" && !a.internal)
        .map((a) => a.address),
    ),
  ];

  const connected = () =>
    new Set(
      [...sockets]
        .map((s) => s.data.playerId)
        .filter((id): id is string => Boolean(id)),
    );

  const toRoomState = (snap: GameState): RoomState => ({
    ...publicState(snap),
    serverNow: Date.now(),
    connected: [...connected()],
  });

  const currentSnapshot = () => Effect.runPromise(room.snapshot);
  const currentState = async () => toRoomState(await currentSnapshot());

  const broadcastSnapshot = (snap: GameState) => {
    const payload = JSON.stringify({ type: "state", state: toRoomState(snap) });
    for (const ws of sockets) {
      ws.send(payload);
    }
  };

  const broadcastCurrent = async () => {
    broadcastSnapshot(await currentSnapshot());
  };

  // Stream every state transition from GameRoom's PubSub to connected sockets.
  Effect.runFork(
    Stream.runForEach(room.changes, (snap) =>
      Effect.sync(() => broadcastSnapshot(snap)),
    ).pipe(Scope.provide(scope)),
  );

  const json = (value: unknown, status = 200) =>
    Response.json(value, {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  const fail = (message: string, status = 400) =>
    json({ error: message }, status);

  const server = Bun.serve<SocketData>({
    hostname: options.hostname ?? "0.0.0.0",
    port: options.port ?? 4317,
    maxRequestBodySize: 128 * 1024,
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (!["localhost", "127.0.0.1", ...addresses()].includes(url.hostname))
        return fail("Unexpected host", 403);
      const origin = req.headers.get("origin");
      if (origin && origin !== url.origin)
        return fail("Unexpected origin", 403);
      const remote = srv.requestIP(req)?.address;
      const local =
        remote === "127.0.0.1" ||
        remote === "::1" ||
        remote === "::ffff:127.0.0.1";
      const isHost =
        local &&
        (req.headers.get("authorization") === `Bearer ${hostToken}` ||
          (["/ws", "/api/audio"].some((p) => url.pathname.startsWith(p)) &&
            url.searchParams.get("host") === hostToken));

      try {
        if (url.pathname === "/ws") {
          const playerId =
            players.get(url.searchParams.get("player") ?? "") ?? null;
          if (!isHost && !playerId) return fail("Invalid session", 401);
          if (srv.upgrade(req, { data: { playerId, host: isHost } })) return;
          return fail("WebSocket upgrade failed");
        }

        if (url.pathname === "/api/join" && req.method === "POST") {
          const decoded = decodeJoinRequest(await req.json());
          if (Option.isNone(decoded)) return fail("Invalid request");
          const body = decoded.value;
          const snapshot = await currentSnapshot();
          if (
            body.invite !== invite ||
            snapshot._tag === "Setup" ||
            snapshot.mode !== "group"
          )
            return fail(
              "This invitation has expired. Scan the current QR code.",
              403,
            );
          const existing =
            typeof body.token === "string"
              ? players.get(body.token)
              : undefined;
          if (existing) return json({ id: existing, token: body.token });
          if (snapshot._tag !== "Lobby")
            return fail(
              "This game has started. Ask the host to open a new room.",
              409,
            );
          if (players.size >= 32) return fail("Room is full", 409);
          const id = randomBytes(8).toString("hex");
          const token = randomBytes(24).toString("hex");
          players.set(token, id);
          const name =
            String(body.name ?? "")
              .trim()
              .slice(0, 32) || `Player ${players.size}`;
          await Effect.runPromise(room.join(id, name));
          return json({ id, token });
        }

        if (url.pathname.startsWith("/api/")) {
          if (!isHost) return fail("Host access required", 403);

          if (url.pathname === "/api/host" && req.method === "GET")
            return json({
              tracks: library.all(),
              state: await currentState(),
              joinUrls: addresses().map(
                (a) => `http://${a}:${srv.port}/join?room=${invite}`,
              ),
              localJoinUrl: `http://127.0.0.1:${srv.port}/join?room=${invite}`,
              nativeDialog: Boolean(options.chooseFolder),
            });

          if (url.pathname === "/api/game" && req.method === "POST") {
            const decoded = decodeConfigureGame(await req.json());
            if (Option.isNone(decoded)) return fail("Invalid request");
            const body = decoded.value;
            const tracks = library.all();
            const snapshot = await currentSnapshot();
            if (snapshot._tag !== "Setup" || importing)
              return fail("Finish setting up the current game first", 409);
            if (body.mode !== "solo" && body.mode !== "group")
              return fail("Choose a game mode");
            if (
              typeof body.roundLimit !== "number" ||
              ![5, 10, 20].includes(body.roundLimit)
            )
              return fail("Choose a round count");
            if (new Set(tracks.map((track) => track.artist)).size < 2)
              return fail("Add music from at least two artists");
            const next = await Effect.runPromise(
              room.configure(body.mode, Math.min(body.roundLimit, tracks.length)),
            );
            return json({ state: toRoomState(next) });
          }

          if (url.pathname === "/api/reset" && req.method === "POST") {
            pending = null;
            invite = randomBytes(16).toString("hex");
            players.clear();
            for (const socket of sockets) {
              if (socket.data.playerId) socket.close(4001, "Room closed");
            }
            const next = await Effect.runPromise(room.reset);
            return json({ state: toRoomState(next) });
          }

          if (url.pathname === "/api/folder" && req.method === "POST") {
            if (!options.chooseFolder)
              return fail(
                "Native folder dialog is only available in the desktop app",
                409,
              );
            const decoded = decodeFolderImport(await req.json());
            if (Option.isNone(decoded)) return fail("Invalid request");
            const body = decoded.value;
            const snapshot = await currentSnapshot();
            if (snapshot._tag !== "Setup" || importing)
              return fail("Finish the current game or import first", 409);
            importing = true;
            srv.timeout(req, 0);
            try {
              const paths = await options.chooseFolder();
              const result = await library.import(
                paths,
                body.asOneArtist === true || body.layout === "artists",
              );
              return json({ ...result, cancelled: paths.length === 0 });
            } finally {
              importing = false;
            }
          }

          if (url.pathname === "/api/import" && req.method === "POST") {
            const decoded = decodeImportRequest(await req.json());
            if (Option.isNone(decoded)) return fail("Invalid request");
            const body = decoded.value;
            const snapshot = await currentSnapshot();
            if (snapshot._tag !== "Setup" || importing)
              return fail("Finish the current game or import first", 409);
            if (
              !Array.isArray(body.paths) ||
              body.paths.length > 20 ||
              body.paths.some((path: unknown) => typeof path !== "string")
            )
              return fail("Expected up to 20 source paths");
            importing = true;
            try {
              return json(
                await library.import(
                  body.paths as string[],
                  body.asOneArtist === true || body.layout === "artists",
                ),
              );
            } finally {
              importing = false;
            }
          }

          if (url.pathname === "/api/remove-track" && req.method === "POST") {
            const decoded = decodeRemoveTrack(await req.json());
            if (Option.isNone(decoded)) return fail("Invalid request");
            const snapshot = await currentSnapshot();
            if (snapshot._tag !== "Setup" || importing)
              return fail("Finish the current game or import first", 409);
            library.remove(String(decoded.value.id));
            return json({ ok: true });
          }

          if (url.pathname === "/api/rename" && req.method === "POST") {
            const decoded = decodeRenamePlayer(await req.json());
            if (Option.isNone(decoded)) return fail("Invalid request");
            await Effect.runPromise(
              room.rename(
                String(decoded.value.id),
                String(decoded.value.name).trim().slice(0, 32) || "Player",
              ),
            );
            return json({ ok: true });
          }

          if (url.pathname === "/api/prepare" && req.method === "POST") {
            const decoded = decodePrepareRound(await req.json());
            if (Option.isNone(decoded)) return fail("Invalid request");
            const body = decoded.value;
            const snapshot = await currentSnapshot();
            if (snapshot._tag !== "Lobby" && snapshot._tag !== "Reveal")
              return fail("A round cannot start right now", 409);
            const played = snapshot._tag === "Reveal" ? snapshot.played : [];
            if (played.length >= snapshot.roundLimit)
              return fail("A round cannot start right now", 409);
            if (snapshot.mode === "group" && !connected().size)
              return fail("Wait for at least one player to connect", 409);
            const tracks = library.all();
            const skipped = Array.isArray(body.skip)
              ? new Set(body.skip)
              : new Set();
            const availableByArtist = new Map<string, Track[]>();
            for (const track of tracks) {
              if (played.includes(track.id) || skipped.has(track.id)) continue;
              const artistTracks = availableByArtist.get(track.artist);
              if (artistTracks) artistTracks.push(track);
              else availableByArtist.set(track.artist, [track]);
            }
            const artistPools = [...availableByArtist.values()];
            if (!artistPools.length)
              return fail("No playable tracks remain in this game", 409);
            const artistTracks =
              artistPools[Math.floor(Math.random() * artistPools.length)]!;
            const track =
              artistTracks[Math.floor(Math.random() * artistTracks.length)]!;
            const artists = [...new Set(tracks.map((entry) => entry.artist))];
            const shuffled = <T>(list: T[]) => {
              for (let i = list.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [list[i], list[j]] = [list[j]!, list[i]!];
              }
              return list;
            };
            pending = {
              id: randomBytes(8).toString("hex"),
              trackId: track.id,
              artist: track.artist,
              title: track.title,
              options: shuffled([
                track.artist,
                ...shuffled(artists.filter((a) => a !== track.artist)).slice(
                  0,
                  3,
                ),
              ]),
            };
            return json({ id: pending.id, trackId: track.id });
          }

          if (url.pathname === "/api/start" && req.method === "POST") {
            const decoded = decodeStartRound(await req.json());
            if (Option.isNone(decoded)) return fail("Invalid request");
            const snapshot = await currentSnapshot();
            if (
              !pending ||
              decoded.value.id !== pending.id ||
              snapshot._tag === "Playing"
            )
              return fail("Round was not prepared", 409);
            const roundToStart = pending;
            pending = null;
            await Effect.runPromise(room.start(roundToStart, Date.now()));
            return json({ ok: true });
          }

          if (url.pathname === "/api/end" && req.method === "POST") {
            await Effect.runPromise(room.end);
            return json({ ok: true });
          }

          if (
            url.pathname.startsWith("/api/audio/") &&
            ["GET", "HEAD"].includes(req.method)
          ) {
            const track = library.get(url.pathname.slice("/api/audio/".length));
            if (!track) return fail("Track not found", 404);
            const file = Bun.file(track.path);
            if (!(await file.exists()))
              return fail("Source file has moved or disappeared", 404);
            const size = file.size;
            const mime: Record<string, string> = {
              mp3: "audio/mpeg",
              m4a: "audio/mp4",
              flac: "audio/flac",
              wav: "audio/wav",
              aac: "audio/aac",
              ogg: "audio/ogg",
              aiff: "audio/aiff",
            };
            const headers = {
              "Content-Type": mime[track.format] ?? "application/octet-stream",
              "Accept-Ranges": "bytes",
              "Cache-Control": "no-store",
            };
            const range = req.headers.get("range");
            if (range) {
              const match = /^bytes=(\d*)-(\d*)$/.exec(range);
              if (!match || (!match[1] && !match[2]))
                return new Response(null, {
                  status: 416,
                  headers: { "Content-Range": `bytes */${size}` },
                });
              const start = match[1]
                ? Number(match[1])
                : Math.max(0, size - Number(match[2]));
              const end = match[1]
                ? Math.min(size - 1, match[2] ? Number(match[2]) : size - 1)
                : size - 1;
              if (start >= size || end < start)
                return new Response(null, {
                  status: 416,
                  headers: { "Content-Range": `bytes */${size}` },
                });
              return new Response(
                req.method === "HEAD" ? null : file.slice(start, end + 1),
                {
                  status: 206,
                  headers: {
                    ...headers,
                    "Content-Range": `bytes ${start}-${end}/${size}`,
                    "Content-Length": String(end - start + 1),
                  },
                },
              );
            }
            return new Response(req.method === "HEAD" ? null : file, {
              headers: { ...headers, "Content-Length": String(size) },
            });
          }

          return fail("Unknown operation", 404);
        }

        if (!["GET", "HEAD"].includes(req.method))
          return fail("Method not allowed", 405);
        const path = resolve(
          options.assets,
          "." + decodeURIComponent(url.pathname),
        );
        if (
          !path.startsWith(resolve(options.assets) + sep) &&
          path !== resolve(options.assets)
        )
          return fail("Invalid path", 403);
        let file = Bun.file(path);
        if (!(await file.exists()) || url.pathname === "/")
          file = Bun.file(join(options.assets, "index.html"));
        return new Response(req.method === "HEAD" ? null : file, {
          headers: {
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch (error) {
        if (error instanceof SyntaxError || error instanceof URIError)
          return fail("Invalid request");
        if (options.diagnostics) {
          console.warn("[NTA server]", new Date().toISOString(), {
            method: req.method,
            path: url.pathname,
            errorName: error instanceof Error ? error.name : undefined,
            code: (error as NodeJS.ErrnoException | null)?.code,
          });
        }
        return fail("Request failed", 500);
      }
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
        void broadcastCurrent();
      },
      close(ws) {
        sockets.delete(ws);
        void broadcastCurrent();
      },
      message(ws, raw) {
        if (raw.length > 4096) {
          ws.close(1009);
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(raw));
        } catch {
          ws.send(JSON.stringify({ type: "error", error: "Invalid message" }));
          return;
        }
        const decoded = decodeClientWs(parsed);
        if (Option.isNone(decoded)) {
          return;
        }
        const msg = decoded.value;
        if (msg.type === "ping") {
          ws.send(
            JSON.stringify({
              type: "pong",
              sentAt: msg.sentAt,
              serverNow: Date.now(),
            }),
          );
          return;
        }

        void (async () => {
          const before = await currentSnapshot();
          if (before._tag === "Setup") return;
          const playerId =
            ws.data.host && before.mode === "solo"
              ? SOLO_ID
              : ws.data.playerId;
          if (!playerId || (!ws.data.host && !before.players[playerId]))
            return;
          if (before._tag !== "Playing" || msg.roundId !== before.round.id) {
            ws.send(
              JSON.stringify({ type: "error", error: "This round has ended." }),
            );
            return;
          }
          const after = await Effect.runPromise(
            room.answer(playerId, msg.option, Date.now()),
          );
          const answer =
            after._tag === "Playing" || after._tag === "Reveal"
              ? after.answers[playerId]
              : undefined;
          if (answer) {
            ws.send(JSON.stringify({ type: "locked", option: answer.option }));
          } else {
            ws.send(
              JSON.stringify({
                type: "error",
                error: "Answer was not accepted.",
              }),
            );
          }
        })();
      },
    },
  });

  const hostUrl = `http://127.0.0.1:${server.port}/#host=${hostToken}`;
  return {
    server,
    room,
    library,
    hostToken,
    invite,
    hostUrl,
    stop() {
      for (const ws of sockets) ws.close();
      void Effect.runPromise(Scope.close(scope, Exit.void));
      server.stop(true);
      library.close();
    },
  };
}
