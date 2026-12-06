import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join, resolve, sep } from "node:path";
import type { ServerWebSocket } from "bun";
import { Effect, Exit, Option, Ref, Schema, Scope, Stream } from "effect";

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
  HttpError,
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

interface ServerSessionState {
  readonly invite: string;
  readonly importing: boolean;
  readonly pending: Round | null;
  readonly players: ReadonlyMap<string, string>;
}

const decodeClientWs = Schema.decodeUnknownOption(ClientWsMessage);

const audioMime: Readonly<Record<string, string>> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  flac: "audio/flac",
  wav: "audio/wav",
  aac: "audio/aac",
  ogg: "audio/ogg",
  aiff: "audio/aiff",
};

function json(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function failResponse(message: string, status = 400): Response {
  return json({ error: message }, status);
}

function httpFail(message: string, status = 400): Effect.Effect<never, HttpError> {
  return Effect.fail(new HttpError({ status, message }));
}

function decodeBody<A>(
  req: Request,
  schema: Schema.Codec<A, unknown, never, never>,
  invalidMessage = "Invalid request",
): Effect.Effect<A, HttpError> {
  return Effect.tryPromise({
    try: () => req.json(),
    catch: () => new HttpError({ status: 400, message: "Invalid request" }),
  }).pipe(
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(schema)(raw).pipe(
        Effect.mapError(
          () => new HttpError({ status: 400, message: invalidMessage }),
        ),
      ),
    ),
  );
}

function shuffle<T>(list: readonly T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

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
  const initialInvite = randomBytes(16).toString("hex");
  const sessionRef = Effect.runSync(
    Ref.make<ServerSessionState>({
      invite: initialInvite,
      importing: false,
      pending: null,
      players: new Map(),
    }),
  );
  const sockets = new Set<ServerWebSocket<SocketData>>();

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

  const broadcastSnapshot = (snap: GameState) => {
    const payload = JSON.stringify({ type: "state", state: toRoomState(snap) });
    for (const ws of sockets) {
      ws.send(payload);
    }
  };

  const broadcastCurrent = () =>
    Effect.runPromise(
      room.snapshot.pipe(Effect.map((snap) => broadcastSnapshot(snap))),
    );

  // Stream every state transition from GameRoom's PubSub to connected sockets.
  Effect.runFork(
    Stream.runForEach(room.changes, (snap) =>
      Effect.sync(() => broadcastSnapshot(snap)),
    ).pipe(Scope.provide(scope)),
  );

  const acquireImportLock = Ref.modify(sessionRef, (session) =>
    session.importing
      ? ([false, session] as const)
      : ([true, { ...session, importing: true }] as const),
  );

  const releaseImportLock = Ref.update(sessionRef, (session) => ({
    ...session,
    importing: false,
  }));

  const withImportLock = <A>(
    work: Effect.Effect<A, HttpError>,
  ): Effect.Effect<A, HttpError> =>
    Effect.acquireUseRelease(
      Effect.gen(function* () {
        const snapshot = yield* room.snapshot;
        if (snapshot._tag !== "Setup") {
          return yield* httpFail("Finish the current game or import first", 409);
        }
        const acquired = yield* acquireImportLock;
        if (!acquired) {
          return yield* httpFail("Finish the current game or import first", 409);
        }
      }),
      () => work,
      () => releaseImportLock,
    );

  const handleApiRequest = (
    req: Request,
    url: URL,
    port: number,
    isHost: boolean,
    extendTimeout: () => void,
  ): Effect.Effect<Response, HttpError> =>
    Effect.gen(function* () {
      if (url.pathname === "/api/join" && req.method === "POST") {
        const body = yield* decodeBody(req, JoinRequest);
        const [session, snapshot] = yield* Effect.all([
          Ref.get(sessionRef),
          room.snapshot,
        ]);
        if (
          body.invite !== session.invite ||
          snapshot._tag === "Setup" ||
          snapshot.mode !== "group"
        ) {
          return yield* httpFail(
            "This invitation has expired. Scan the current QR code.",
            403,
          );
        }
        const existing =
          typeof body.token === "string"
            ? session.players.get(body.token)
            : undefined;
        if (existing) {
          return json({ id: existing, token: body.token });
        }
        if (snapshot._tag !== "Lobby") {
          return yield* httpFail(
            "This game has started. Ask the host to open a new room.",
            409,
          );
        }
        if (session.players.size >= 32) {
          return yield* httpFail("Room is full", 409);
        }
        const id = randomBytes(8).toString("hex");
        const token = randomBytes(24).toString("hex");
        const playerCount = yield* Ref.modify(sessionRef, (current) => {
          const nextPlayers = new Map(current.players);
          nextPlayers.set(token, id);
          return [nextPlayers.size, { ...current, players: nextPlayers }] as const;
        });
        const name =
          String(body.name ?? "")
            .trim()
            .slice(0, 32) || `Player ${playerCount}`;
        yield* room.join(id, name);
        return json({ id, token });
      }

      if (!isHost) {
        return yield* httpFail("Host access required", 403);
      }

      if (url.pathname === "/api/host" && req.method === "GET") {
        const [session, snap] = yield* Effect.all([
          Ref.get(sessionRef),
          room.snapshot,
        ]);
        return json({
          tracks: library.all(),
          state: toRoomState(snap),
          joinUrls: addresses().map(
            (a) => `http://${a}:${port}/join?room=${session.invite}`,
          ),
          localJoinUrl: `http://127.0.0.1:${port}/join?room=${session.invite}`,
          nativeDialog: Boolean(options.chooseFolder),
        });
      }

      if (url.pathname === "/api/game" && req.method === "POST") {
        const body = yield* decodeBody(
          req,
          ConfigureGameRequest,
          "Choose a valid game mode and round count",
        );
        const [session, snapshot] = yield* Effect.all([
          Ref.get(sessionRef),
          room.snapshot,
        ]);
        if (snapshot._tag !== "Setup" || session.importing) {
          return yield* httpFail("Finish setting up the current game first", 409);
        }
        const tracks = library.all();
        if (new Set(tracks.map((track) => track.artist)).size < 2) {
          return yield* httpFail("Add music from at least two artists");
        }
        const next = yield* room.configure(
          body.mode,
          Math.min(body.roundLimit, tracks.length),
        );
        return json({ state: toRoomState(next) });
      }

      if (url.pathname === "/api/reset" && req.method === "POST") {
        yield* Ref.update(sessionRef, (current) => ({
          ...current,
          pending: null,
          invite: randomBytes(16).toString("hex"),
          players: new Map(),
        }));
        for (const socket of sockets) {
          if (socket.data.playerId) socket.close(4001, "Room closed");
        }
        const next = yield* room.reset;
        return json({ state: toRoomState(next) });
      }

      if (url.pathname === "/api/folder" && req.method === "POST") {
        const chooseFolder = options.chooseFolder;
        if (!chooseFolder) {
          return yield* httpFail(
            "Native folder dialog is only available in the desktop app",
            409,
          );
        }
        const body = yield* decodeBody(req, FolderImportRequest);
        return yield* withImportLock(
          Effect.gen(function* () {
            extendTimeout();
            const paths = yield* Effect.tryPromise({
              try: () => chooseFolder(),
              catch: () => new HttpError({ status: 500, message: "Request failed" }),
            });
            const result = yield* Effect.tryPromise({
              try: () =>
                library.import(
                  paths,
                  body.asOneArtist === true || body.layout === "artists",
                ),
              catch: () => new HttpError({ status: 500, message: "Request failed" }),
            });
            return json({ ...result, cancelled: paths.length === 0 });
          }),
        );
      }

      if (url.pathname === "/api/import" && req.method === "POST") {
        const body = yield* decodeBody(
          req,
          ImportRequest,
          "Expected up to 20 source paths",
        );
        return yield* withImportLock(
          Effect.tryPromise({
            try: () =>
              library.import(
                [...body.paths],
                body.asOneArtist === true || body.layout === "artists",
              ),
            catch: () => new HttpError({ status: 500, message: "Request failed" }),
          }).pipe(Effect.map((result) => json(result))),
        );
      }

      if (url.pathname === "/api/remove-track" && req.method === "POST") {
        const body = yield* decodeBody(req, RemoveTrackRequest);
        const [session, snapshot] = yield* Effect.all([
          Ref.get(sessionRef),
          room.snapshot,
        ]);
        if (snapshot._tag !== "Setup" || session.importing) {
          return yield* httpFail("Finish the current game or import first", 409);
        }
        library.remove(body.id);
        return json({ ok: true });
      }

      if (url.pathname === "/api/rename" && req.method === "POST") {
        const body = yield* decodeBody(req, RenamePlayerRequest);
        yield* room.rename(body.id, body.name.trim().slice(0, 32) || "Player");
        return json({ ok: true });
      }

      if (url.pathname === "/api/prepare" && req.method === "POST") {
        const body = yield* decodeBody(req, PrepareRoundRequest);
        const snapshot = yield* room.snapshot;
        if (snapshot._tag !== "Lobby" && snapshot._tag !== "Reveal") {
          return yield* httpFail("A round cannot start right now", 409);
        }
        const played = snapshot._tag === "Reveal" ? snapshot.played : [];
        if (played.length >= snapshot.roundLimit) {
          return yield* httpFail("A round cannot start right now", 409);
        }
        if (snapshot.mode === "group" && !connected().size) {
          return yield* httpFail("Wait for at least one player to connect", 409);
        }
        const tracks = library.all();
        const skipped = new Set(body.skip ?? []);
        const availableByArtist = new Map<string, Track[]>();
        for (const track of tracks) {
          if (played.includes(track.id) || skipped.has(track.id)) continue;
          const artistTracks = availableByArtist.get(track.artist);
          if (artistTracks) artistTracks.push(track);
          else availableByArtist.set(track.artist, [track]);
        }
        const artistPools = [...availableByArtist.values()];
        if (artistPools.length === 0) {
          return yield* httpFail("No playable tracks remain in this game", 409);
        }
        const artistTracks =
          artistPools[Math.floor(Math.random() * artistPools.length)]!;
        const track =
          artistTracks[Math.floor(Math.random() * artistTracks.length)]!;
        const artists = [...new Set(tracks.map((entry) => entry.artist))];
        const prepared: Round = {
          id: randomBytes(8).toString("hex"),
          trackId: track.id,
          artist: track.artist,
          title: track.title,
          options: shuffle([
            track.artist,
            ...shuffle(artists.filter((a) => a !== track.artist)).slice(0, 3),
          ]),
        };
        yield* Ref.update(sessionRef, (current) => ({
          ...current,
          pending: prepared,
        }));
        return json({ id: prepared.id, trackId: track.id });
      }

      if (url.pathname === "/api/start" && req.method === "POST") {
        const body = yield* decodeBody(req, StartRoundRequest);
        const [session, snapshot] = yield* Effect.all([
          Ref.get(sessionRef),
          room.snapshot,
        ]);
        if (
          !session.pending ||
          body.id !== session.pending.id ||
          snapshot._tag === "Playing"
        ) {
          return yield* httpFail("Round was not prepared", 409);
        }
        const roundToStart = session.pending;
        yield* Ref.update(sessionRef, (current) => ({
          ...current,
          pending: null,
        }));
        yield* room.start(roundToStart);
        return json({ ok: true });
      }

      if (url.pathname === "/api/end" && req.method === "POST") {
        yield* room.end;
        return json({ ok: true });
      }

      if (
        url.pathname.startsWith("/api/audio/") &&
        ["GET", "HEAD"].includes(req.method)
      ) {
        const track = library.get(url.pathname.slice("/api/audio/".length));
        if (!track) return yield* httpFail("Track not found", 404);
        const file = Bun.file(track.path);
        const exists = yield* Effect.promise(() => file.exists());
        if (!exists) {
          return yield* httpFail("Source file has moved or disappeared", 404);
        }
        const size = file.size;
        const headers = {
          "Content-Type": audioMime[track.format] ?? "application/octet-stream",
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-store",
        };
        const range = req.headers.get("range");
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (!match || (!match[1] && !match[2])) {
            return new Response(null, {
              status: 416,
              headers: { "Content-Range": `bytes */${size}` },
            });
          }
          const start = match[1]
            ? Number(match[1])
            : Math.max(0, size - Number(match[2]));
          const end = match[1]
            ? Math.min(size - 1, match[2] ? Number(match[2]) : size - 1)
            : size - 1;
          if (start >= size || end < start) {
            return new Response(null, {
              status: 416,
              headers: { "Content-Range": `bytes */${size}` },
            });
          }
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

      return yield* httpFail("Unknown operation", 404);
    });

  const server = Bun.serve<SocketData>({
    hostname: options.hostname ?? "0.0.0.0",
    port: options.port ?? 4317,
    maxRequestBodySize: 128 * 1024,
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (!["localhost", "127.0.0.1", ...addresses()].includes(url.hostname))
        return failResponse("Unexpected host", 403);
      const origin = req.headers.get("origin");
      if (origin && origin !== url.origin)
        return failResponse("Unexpected origin", 403);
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
          const session = Effect.runSync(Ref.get(sessionRef));
          const playerId =
            session.players.get(url.searchParams.get("player") ?? "") ?? null;
          if (!isHost && !playerId) return failResponse("Invalid session", 401);
          if (srv.upgrade(req, { data: { playerId, host: isHost } })) return;
          return failResponse("WebSocket upgrade failed");
        }

        if (url.pathname.startsWith("/api/")) {
          return await Effect.runPromise(
            handleApiRequest(req, url, srv.port ?? 4317, isHost, () =>
              srv.timeout(req, 0),
            ).pipe(
              Effect.catchTag("HttpError", (err) =>
                Effect.succeed(failResponse(err.message, err.status)),
              ),
            ),
          );
        }

        if (!["GET", "HEAD"].includes(req.method))
          return failResponse("Method not allowed", 405);
        const path = resolve(
          options.assets,
          "." + decodeURIComponent(url.pathname),
        );
        if (
          !path.startsWith(resolve(options.assets) + sep) &&
          path !== resolve(options.assets)
        )
          return failResponse("Invalid path", 403);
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
          return failResponse("Invalid request");
        if (options.diagnostics) {
          console.warn("[NTA server]", new Date().toISOString(), {
            method: req.method,
            path: url.pathname,
            errorName: error instanceof Error ? error.name : undefined,
            code: (error as NodeJS.ErrnoException | null)?.code,
          });
        }
        return failResponse("Request failed", 500);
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

        void Effect.runPromise(
          Effect.gen(function* () {
            const before = yield* room.snapshot;
            if (before._tag === "Setup") return;
            const playerId =
              ws.data.host && before.mode === "solo"
                ? SOLO_ID
                : ws.data.playerId;
            if (!playerId || (!ws.data.host && !before.players[playerId])) {
              return;
            }
            if (before._tag !== "Playing" || msg.roundId !== before.round.id) {
              ws.send(
                JSON.stringify({
                  type: "error",
                  error: "This round has ended.",
                }),
              );
              return;
            }
            const after = yield* room.answer(playerId, msg.option);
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
          }),
        );
      },
    },
  });

  const hostUrl = `http://127.0.0.1:${server.port}/#host=${hostToken}`;
  return {
    server,
    room,
    library,
    hostToken,
    invite: initialInvite,
    hostUrl,
    stop() {
      for (const ws of sockets) ws.close();
      void Effect.runPromise(Scope.close(scope, Exit.void));
      server.stop(true);
      library.close();
    },
  };
}
