import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import { RoundClock, RoundPanel } from "../app/components/game-ui";
import { ThemeToggle } from "../app/components/theme-toggle";
import {
  ApplyThemeCommand,
  BootstrapHostCommand,
  ConfigureGameCommand,
  JoinRoomCommand,
  LoadHostInfoCommand,
  ReadPlayerTokenCommand,
  ReadThemeCommand,
  StartRoundCommand,
} from "../app/host-service";
import { ParticleOrbMount } from "../app/orb/particle-orb";
import { HostAudioMount, HostMessage, HostPage } from "../app/pages/host-page";
import { PlayerMessage, PlayerPage } from "../app/pages/player-page";
import { RoomEvent, SendAnswer } from "../app/room-client";
import { ROUND_MS, SOLO_ID } from "../src/shared/game";
import {
  AudioPlaybackError,
  HostApiError,
  type HostInfo,
  JoinRoomError,
  type RoomState,
} from "../src/shared/protocol";

function makeRoom(overrides: Partial<RoomState> = {}): RoomState {
  return {
    phase: "playing",
    mode: "solo",
    roundNumber: 1,
    roundLimit: 5,
    complete: false,
    startedAt: 1_000,
    endsAt: 21_000,
    players: [{ id: SOLO_ID, name: "You", score: 0, answered: false }],
    round: {
      id: "round-1",
      options: ["Daft Punk", "Massive Attack", "Portishead", "Air"],
    },
    reveal: null,
    serverNow: 1_000,
    connected: [SOLO_ID],
    ...overrides,
  };
}

const sampleInfo: HostInfo = {
  tracks: [
    {
      id: "t1",
      artist: "Daft Punk",
      title: "Aerodynamic",
      path: "/music/Daft Punk/Aerodynamic.mp3",
      format: "mp3",
    },
    {
      id: "t2",
      artist: "Portishead",
      title: "Roads",
      path: "/music/Portishead/Roads.flac",
      format: "flac",
    },
  ],
  state: makeRoom({
    phase: "lobby",
    mode: null,
    round: null,
    players: [],
    connected: [],
  }),
  joinUrls: ["http://192.168.1.5:4317/join?room=ABC"],
  localJoinUrl: "http://127.0.0.1:4317/join?room=ABC",
  nativeDialog: true,
};

describe("Effect UI components", () => {
  test("RoundClock counts down deterministically via Effect TestClock", async () => {
    await Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RoundClock, {
        endsAt: ROUND_MS,
        offset: 0,
      });

      yield* play.expect(Locator.text("20s")).toExist();
      yield* TestClock.adjust("5 seconds");
      yield* play.expect(Locator.text("15s")).toExist();
      yield* TestClock.adjust("15 seconds");
      yield* play.expect(Locator.text("0s")).toExist();
    }).pipe(
      Effect.scoped,
      Effect.provide(TestHost.layer()),
      Effect.provide(TestClock.layer()),
      Effect.runPromise,
    );
  });

  test("RoundPanel emits Answered on click and 1-4 keyboard shortcuts, and displays reveal verdicts", () => {
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(RoundPanel, {
        room: makeRoom(),
        playerId: SOLO_ID,
        connected: true,
        offset: 0,
        locked: "",
      });

      scene
        .expect(Locator.text("Who’s playing?")).toExist()
        .expect(Locator.text("Choose the artist you hear.")).toExist()
        .fireDocument("keydown", { key: "2", editable: true })
        .expectIgnored()
        .fireDocument("keydown", { key: "2" })
        .expectDefaultPrevented()
        .emitted({ _tag: "Answered", option: "Massive Attack" });

      scene
        .click(HtmlLocator.role("button", { name: /Daft Punk/ }))
        .emitted({ _tag: "Answered", option: "Daft Punk" });
    }).pipe(Effect.scoped, Effect.runSync);

    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(RoundPanel, {
        room: makeRoom({
          phase: "reveal",
          reveal: {
            artist: "Portishead",
            title: "Glory Box",
            answers: {
              [SOLO_ID]: { option: "Portishead", points: 950, elapsedMs: 5000 },
            },
            timedOut: false,
          },
        }),
        playerId: SOLO_ID,
        connected: true,
        offset: 0,
        locked: "Portishead",
      });

      scene
        .expect(Locator.text("Portishead")).toExist()
        .expect(Locator.text("Glory Box")).toExist()
        .expect(Locator.text("Correct")).toExist()
        .expect(Locator.text("+950 pts")).toExist();
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("PlayerPage handles NoInvite, join failure recovery, live updates, answering, and closure", () => {
    Effect.gen(function* () {
      const noInvite = yield* HtmlScene.make(PlayerPage, { invite: "" });
      noInvite
        .expectMount(ParticleOrbMount({ playing: false, endsAt: 0, offset: 0 }))
        .expectNone()
        .expect(Locator.text("Join the room.")).toExist()
        .expect(
          Locator.text("Scan the QR code on the host’s screen to join."),
        ).toExist();
    }).pipe(Effect.scoped, Effect.runSync);

    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(PlayerPage, { invite: "INVITE1" });

      scene
        .expectMount(ParticleOrbMount({ playing: false, endsAt: 0, offset: 0 }))
        .expectExact(ReadPlayerTokenCommand.make({ invite: "INVITE1" }))
        .resolve(ReadPlayerTokenCommand, null)
        .expect(Locator.text("Join the room.")).toExist()
        .type(HtmlLocator.label("Your name"), "Ada")
        .click(HtmlLocator.role("button", { name: "Join game" }))
        .expectExact(JoinRoomCommand)
        .fail(
          JoinRoomCommand,
          new JoinRoomError({ message: "Room is full" }),
        )
        .expect(HtmlLocator.role("alert")).toHaveText("Room is full")
        .click(HtmlLocator.role("button", { name: "Join game" }))
        .expectExact(JoinRoomCommand)
        .check((current) => {
          expect(current.pending[0]?.command.args).toEqual({
            invite: "INVITE1",
            name: "Ada",
          });
        })
        .resolve(JoinRoomCommand, { id: "p1", token: "tok-p1" })
        .expect(Locator.text("Joining…")).toExist();

      scene
        .subscription(
          'room:"player=tok-p1"',
          PlayerMessage.RoomReceived({ event: RoomEvent.Connected() }),
        )
        .expect(Locator.text("You’re in.")).toExist();

      const playingRoom = makeRoom({
        mode: "group",
        players: [{ id: "p1", name: "Ada", score: 1200, answered: false }],
        connected: ["p1"],
      });

      scene
        .subscription(
          'room:"player=tok-p1"',
          PlayerMessage.RoomReceived({
            event: RoomEvent.StateReceived({ state: playingRoom, offset: 0 }),
          }),
        )
        .expect(Locator.text("Ada")).toExist()
        .expect(Locator.text("1,200 pts")).toExist()
        .childEmit(RoundPanel, { _tag: "Answered", option: "Portishead" })
        .expectExact(
          SendAnswer.make({
            query: "player=tok-p1",
            roundId: "round-1",
            option: "Portishead",
          }),
        )
        .resolve(SendAnswer, undefined as never)
        .subscription(
          'room:"player=tok-p1"',
          PlayerMessage.RoomReceived({ event: RoomEvent.Closed() }),
        )
        .expect(Locator.text("The room has closed")).toExist();
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("HostPage handles NoToken, LoadFailed, tracks modal Escape, and AudioPlaybackError track skipping", () => {
    // NoToken lifecycle stage
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(HostPage, {});
      scene
        .expectMount(HostAudioMount({ muted: false }))
        .expectMount(ParticleOrbMount({ playing: false, endsAt: 0, offset: 0 }))
        .expectExact(BootstrapHostCommand.make())
        .resolve(BootstrapHostCommand, { token: "", muted: false, sound: true })
        .expect(Locator.text("Open Name the Artist")).toExist();
    }).pipe(Effect.scoped, Effect.runSync);

    // LoadFailed lifecycle stage
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(HostPage, {});
      scene
        .expectMount(HostAudioMount({ muted: false }))
        .expectMount(ParticleOrbMount({ playing: false, endsAt: 0, offset: 0 }))
        .expectExact(BootstrapHostCommand.make())
        .resolve(BootstrapHostCommand, {
          token: "host-tok",
          muted: false,
          sound: true,
        })
        .expectExact(LoadHostInfoCommand)
        .fail(
          LoadHostInfoCommand,
          new HostApiError({
            operation: "host",
            stage: "request",
            message: "Couldn’t reach the local game. Try again.",
          }),
        )
        .expect(Locator.text("Couldn’t open your library")).toExist()
        .expect(HtmlLocator.role("alert")).toHaveText(
          "Couldn’t reach the local game. Try again.",
        );
    }).pipe(Effect.scoped, Effect.runSync);

    // Ready stage: tracks modal, Escape, and AudioPlaybackError skipping the failing track on retry
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(HostPage, {});

      scene
        .expectMount(HostAudioMount({ muted: false }))
        .expectMount(ParticleOrbMount({ playing: false, endsAt: 0, offset: 0 }))
        .expectExact(BootstrapHostCommand.make())
        .resolve(BootstrapHostCommand, {
          token: "host-tok",
          muted: true,
          sound: true,
        })
        .expectMount(HostAudioMount({ muted: true }))
        .expectExact(LoadHostInfoCommand)
        .resolve(LoadHostInfoCommand, sampleInfo)
        .subscription(
          'room:"host=host-tok"',
          HostMessage.RoomReceived({ event: RoomEvent.Connected() }),
        )
        .subscription(
          'room:"host=host-tok"',
          HostMessage.RoomReceived({
            event: RoomEvent.StateReceived({
              state: sampleInfo.state,
              offset: 0,
            }),
          }),
        )
        .expect(Locator.text("Name that artist.")).toExist()
        .expect(Locator.text("Play solo")).toExist()
        .expect(Locator.text("Host on Wi-Fi")).toExist();

      scene
        .click(HtmlLocator.role("button", { name: "Browse tracks" }))
        .expect(HtmlLocator.role("dialog", { name: "Music library" })).toExist()
        .expect(Locator.text("Aerodynamic")).toExist()
        .fireDocument("keydown", { key: "Escape", modal: true })
        .expect(HtmlLocator.role("dialog", { name: "Music library" })).toBeAbsent();

      // Solo configure fails during audio playback of track t1; server already moved to solo lobby.
      const soloLobby = makeRoom({
        phase: "lobby",
        mode: "solo",
        round: null,
        roundNumber: 0,
      });

      scene
        .click(HtmlLocator.role("button", { name: "Play solo" }))
        .expectExact(ConfigureGameCommand)
        .fail(
          ConfigureGameCommand,
          new AudioPlaybackError({
            trackId: "t1",
            stage: "load",
            message:
              "Could not play “Aerodynamic”. Start the round again to try another track.",
          }),
        )
        .subscription(
          'room:"host=host-tok"',
          HostMessage.RoomReceived({
            event: RoomEvent.StateReceived({ state: soloLobby, offset: 0 }),
          }),
        )
        .expect(HtmlLocator.role("alert")).toHaveText(
          "Could not play “Aerodynamic”. Start the round again to try another track.",
        )
        .click(HtmlLocator.role("button", { name: "Try again" }))
        .expectExact(StartRoundCommand)
        .check((current) => {
          expect(current.pending[0]?.command.args).toEqual({
            token: "host-tok",
            sound: true,
            skip: ["t1"],
            trackTitles: { t1: "Aerodynamic", t2: "Roads" },
          });
        })
        .resolve(StartRoundCommand, {});
    }).pipe(Effect.scoped, Effect.runSync);
  });

  test("ThemeToggle flips dark mode aria-pressed and tooltip title", () => {
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(ThemeToggle, {});
      const toggle = HtmlLocator.role("button", { name: "Dark mode" });

      scene
        .expectExact(ReadThemeCommand.make())
        .resolve(ReadThemeCommand, true)
        .expect(toggle).toHaveAttribute("aria-pressed", "true")
        .expect(toggle).toHaveAttribute("title", "Switch to light mode")
        .click(toggle)
        .expectExact(ApplyThemeCommand.make({ dark: false }))
        .resolve(ApplyThemeCommand, undefined as never)
        .expect(toggle).toHaveAttribute("aria-pressed", "false")
        .expect(toggle).toHaveAttribute("title", "Switch to dark mode");
    }).pipe(Effect.scoped, Effect.runSync);
  });
});
