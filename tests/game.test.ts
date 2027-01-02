import { test, expect, spyOn } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { ok } from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  symlink,
  realpath,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameRoom, publicState, SOLO_ID } from "../src/shared/game";
import { Library } from "../src/host/library";
import { startHost } from "../src/host/server";
const round = {
  id: "r1",
  trackId: "secret-file-id",
  artist: "Amber",
  title: "Secret title",
  options: ["Amber", "Moss"],
};
test("authoritative scoring: first answer wins, late answers fail, answers stay private until reveal", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const room = yield* GameRoom;
      yield* room.configure("group", 5);
      for (const id of ["a", "b", "c", "d"]) {
        yield* room.join(id, id);
      }
      yield* room.start(round, 1000);
      yield* room.answer("a", "Amber", 2000);
      yield* room.answer("a", "Moss", 2100);
      yield* room.answer("b", "Moss", 3000);
      yield* room.answer("c", "Amber", 21_000);
      yield* room.answer("d", "Amber", 20_999);

      const playing = yield* room.snapshot;
      expect(playing._tag).toBe("Playing");
      if (playing._tag !== "Playing") return;
      expect(playing.endsAt).toBe(21_000);
      expect(playing.answers.a?.points).toBe(990);
      expect(playing.answers.d?.points).toBe(800);
      expect(playing.answers.a?.option).toBe("Amber");
      expect(playing.answers.b?.points).toBe(0);
      expect(playing.answers.c).toBeUndefined();

      const view = publicState(playing);
      expect(view.reveal).toBeNull();
      expect(view.players.every((p) => p.score === 0)).toBe(true);
      expect(JSON.stringify(view)).not.toContain("Secret title");
      expect(JSON.stringify(view)).not.toContain("secret-file-id");

      yield* TestClock.adjust("19999 millis");
      expect((yield* room.snapshot)._tag).toBe("Playing");
      yield* TestClock.adjust("1 millis");
      const revealedSnap = yield* room.snapshot;
      expect(revealedSnap._tag).toBe("Reveal");
      const revealed = publicState(revealedSnap);
      expect(revealed.players[0]?.score).toBe(990);
      expect(revealed.reveal?.timedOut).toBe(true);
    }).pipe(Effect.provide([GameRoom.layer, TestClock.layer()])),
  );
});

test("solo answers reveal immediately, complete a game and reset the score", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const room = yield* GameRoom;
      yield* room.configure("solo", 1);
      yield* room.start(round, 1000);
      yield* room.answer(SOLO_ID, "Amber", 2000);

      const result = yield* room.snapshot;
      expect(result._tag).toBe("Reveal");
      if (result._tag !== "Reveal") return;
      const revealed = publicState(result);
      expect(revealed.complete).toBe(true);
      expect(revealed.reveal?.timedOut).toBe(false);
      expect(result.players[SOLO_ID]?.score).toBe(990);

      yield* room.start({ ...round, id: "r2", trackId: "t2" }, 3000);
      const afterBlockedStart = yield* room.snapshot;
      expect(afterBlockedStart._tag).toBe("Reveal");
      if (afterBlockedStart._tag === "Reveal") {
        expect(afterBlockedStart.played).toHaveLength(1);
      }

      yield* room.reset;
      const cleared = yield* room.snapshot;
      expect(cleared._tag).toBe("Setup");
    }).pipe(Effect.provide([GameRoom.layer, TestClock.layer()])),
  );
});

test("library indexes original nested paths, ignores symlinks, deduplicates and survives reopen", async () => {
  const root = await mkdtemp(join(tmpdir(), "nta-library-"));
  let lib: Library | undefined;
  try {
    const collection = join(root, "Collection"),
      album = join(collection, "Artist A", "Album");
    await mkdir(album, { recursive: true });
    await writeFile(join(album, "song.mp3"), "fixture");
    await writeFile(join(album, "notes.txt"), "ignored");
    await symlink(album, join(collection, "linked"));
    lib = new Library(join(root, "db"));
    await lib.import([collection], true);
    const initial = lib.all()[0];
    ok(initial);
    expect(initial.artist).toBe("Collection");
    await lib.import([collection]);
    expect(lib.all()).toHaveLength(1);
    expect(lib.all()[0]).toEqual({ ...initial, artist: "Artist A" });
    expect(initial.path).toBe(await realpath(join(album, "song.mp3")));
    await lib.import([join(collection, "Artist A")], true);
    expect(lib.all()).toHaveLength(1);
    expect(lib.all()[0]?.artist).toBe("Artist A");
    lib.close();
    lib = new Library(join(root, "db"));
    expect(lib.all()).toHaveLength(1);
  } finally {
    lib?.close();
    await rm(root, { recursive: true, force: true });
  }
});
test("HTTP and real WebSocket clients: join, answer, reconnect; audio and library remain host-only", async () => {
  const root = await mkdtemp(join(tmpdir(), "nta-server-"));
  const host = await startHost({
    dataDir: join(root, "data"),
    assets: root,
    port: 0,
  });
  const base = `http://127.0.0.1:${host.server.port}`;
  const auth = {
    Authorization: `Bearer ${host.hostToken}`,
    "Content-Type": "application/json",
  };
  const sockets: WebSocket[] = [];
  const connect = (token: string) =>
    new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(
        `${base.replace("http", "ws")}/ws?player=${token}`,
      );
      sockets.push(ws);
      ws.onopen = () => resolve(ws);
      ws.onerror = reject;
    });
  const waitMessage = (ws: WebSocket, type: string) =>
    new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error(`Timeout: ${type}`)), 2000);
      const listener = (e: MessageEvent) => {
        const m = JSON.parse(e.data);
        if (m.type === type) {
          clearTimeout(timeout);
          ws.removeEventListener("message", listener);
          resolve(m);
        }
      };
      ws.addEventListener("message", listener);
    });
  try {
    for (const artist of ["Amber", "Moss"]) {
      const dir = join(root, "Music", artist);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "song.mp3"), "0123456789");
    }
    await host.library.import([join(root, "Music")]);
    const track = host.library.all()[0];
    ok(track);
    expect((await fetch(base + "/api/host")).status).toBe(403);
    expect((await fetch(base + "/api/audio/" + track.id)).status).toBe(403);
    const range = await fetch(base + "/api/audio/" + track.id, {
      headers: { ...auth, Range: "bytes=2-5" },
    });
    expect(range.status).toBe(206);
    expect(await range.text()).toBe("2345");
    expect(
      (
        await fetch(base + "/api/audio/" + track.id, {
          headers: { ...auth, Range: "bytes=99-" },
        })
      ).status,
    ).toBe(416);
    expect(
      (
        await fetch(base + "/api/host", {
          headers: { ...auth, Origin: "https://untrusted.test" },
        })
      ).status,
    ).toBe(403);
    const post = (path: string, body = {}) =>
      fetch(base + "/api/" + path, {
        method: "POST",
        headers: auth,
        body: JSON.stringify(body),
      });
    const configured = await (
      await post("game", { mode: "group", roundLimit: 5 })
    ).json();
    expect(configured.state.roundLimit).toBe(2);
    expect((await post("prepare")).status).toBe(409);
    const enter = async (name: string, token?: string) =>
      (
        await fetch(base + "/api/join", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ invite: host.invite, name, token }),
        })
      ).json();
    const a = await enter("A"),
      b = await enter("B");
    const wa = await connect(a.token),
      wb = await connect(b.token);
    const prep = await (await post("prepare")).json();
    const pickedArtist = host.library.get(prep.trackId)!.artist;
    const stateA = waitMessage(wa, "state"),
      stateB = waitMessage(wb, "state");
    await fetch(base + "/api/start", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ id: prep.id }),
    });
    const [sa, sb] = await Promise.all([stateA, stateB]);
    expect(sa.state.round.id).toBe(sb.state.round.id);
    expect(sa.state.reveal).toBeNull();
    const lock = waitMessage(wa, "locked");
    wa.send(
      JSON.stringify({
        type: "answer",
        roundId: prep.id,
        option: pickedArtist,
      }),
    );
    expect((await lock).option).toBe(pickedArtist);
    const reconnect = await enter("changed", a.token);
    expect(reconnect.id).toBe(a.id);
    const snapAfterReconnect = await Effect.runPromise(host.room.snapshot);
    expect(snapAfterReconnect._tag).toBe("Playing");
    if (snapAfterReconnect._tag === "Playing") {
      expect(Object.keys(snapAfterReconnect.players)).toHaveLength(2);
    }
    const revealed = waitMessage(wb, "state");
    await fetch(base + "/api/end", {
      method: "POST",
      headers: auth,
      body: "{}",
    });
    expect((await revealed).state.reveal).toMatchObject({
      artist: pickedArtist,
      timedOut: false,
    });
    const second = await (await post("prepare")).json();
    expect(second.trackId).not.toBe(prep.trackId);
    expect((await post("start", { id: second.id })).status).toBe(200);
    await post("end");
    expect((await post("prepare")).status).toBe(409);
    const oldInvite = host.invite;
    await post("reset");
    await post("game", { mode: "group", roundLimit: 5 });
    expect((await enter("Old invite", a.token)).error).toContain("expired");
    const refreshed = await (
      await fetch(base + "/api/host", { headers: auth })
    ).json();
    expect(new URL(refreshed.localJoinUrl).searchParams.get("room")).not.toBe(
      oldInvite,
    );
  } finally {
    for (const ws of sockets) ws.close();
    host.stop();
    await new Promise((r) => setTimeout(r, 30));
    await rm(root, { recursive: true, force: true });
  }
});

test("round selection gives artists equal odds and allows consecutive tracks by the same artist", async () => {
  const root = await mkdtemp(join(tmpdir(), "nta-round-selection-"));
  const host = await startHost({
    dataDir: join(root, "data"),
    assets: root,
    hostname: "127.0.0.1",
    port: 0,
  });
  const post = (path: string, body = {}) =>
    fetch(`http://127.0.0.1:${host.server.port}/api/${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${host.hostToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const random = spyOn(Math, "random");
  try {
    const music = join(root, "Music");
    for (const [artist, songs] of [
      ["Amber", ["a", "b", "c"]],
      ["Moss", ["one"]],
    ] as const) {
      const dir = join(music, artist);
      await mkdir(dir, { recursive: true });
      for (const song of songs) await writeFile(join(dir, song + ".mp3"), "");
    }
    await host.library.import([music]);
    const [firstAmber, skippedAmber, lastAmber, moss] = host.library.all();
    ok(firstAmber && skippedAmber && lastAmber && moss);
    expect((await post("game", { mode: "solo", roundLimit: 5 })).status).toBe(
      200,
    );

    random.mockReturnValue(0.5);
    const minority = await (await post("prepare")).json();
    expect(minority.trackId).toBe(moss.id);

    random.mockReturnValue(0);
    const first = await (await post("prepare")).json();
    expect(first.trackId).toBe(firstAmber.id);
    expect((await post("start", { id: first.id })).status).toBe(200);
    await post("end");

    const skip = [skippedAmber.id];
    const second = await (await post("prepare", { skip })).json();
    expect(second.trackId).toBe(lastAmber.id);
    expect((await post("start", { id: second.id })).status).toBe(200);
    await post("end");

    const remaining = await (await post("prepare", { skip })).json();
    expect(remaining.trackId).toBe(moss.id);
    expect((await post("prepare", { skip: [...skip, moss.id] })).status).toBe(
      409,
    );
  } finally {
    random.mockRestore();
    host.stop();
    await rm(root, { recursive: true, force: true });
  }
});
