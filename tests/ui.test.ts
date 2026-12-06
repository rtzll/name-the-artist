import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import { RoundPanel } from "../app/components/game-ui";
import { ThemeToggle } from "../app/components/theme-toggle";
import {
  ApplyThemeCommand,
  BootstrapHostCommand,
  ConfigureGameCommand,
  JoinRoomCommand,
  LoadHostInfoCommand,
  ReadPlayerTokenCommand,
  ReadThemeCommand,
} from "../app/host-service";
import { HostAudioMount, HostMessage, HostPage } from "../app/pages/host-page";
import { ParticleOrbMount } from "../app/orb/particle-orb";
import { PlayerMessage, PlayerPage } from "../app/pages/player-page";
import { RoomEvent, SendAnswer } from "../app/room-client";
import { SOLO_ID } from "../src/shared/game";
import type { HostInfo, RoomState } from "../src/shared/protocol";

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

describe("Effect UI components", () => {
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

  test("PlayerPage handles invite join, live room updates, answering, and room closure", () => {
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

  test("HostPage bootstraps library, opens/closes tracks modal with Escape, and starts solo game", () => {
    const info: HostInfo = {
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
        .resolve(LoadHostInfoCommand, info)
        .subscription(
          'room:"host=host-tok"',
          HostMessage.RoomReceived({ event: RoomEvent.Connected() }),
        )
        .subscription(
          'room:"host=host-tok"',
          HostMessage.RoomReceived({
            event: RoomEvent.StateReceived({ state: info.state, offset: 0 }),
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

      scene
        .click(HtmlLocator.role("button", { name: "Play solo" }))
        .expectExact(ConfigureGameCommand)
        .check((current) => {
          expect(current.pending[0]?.command.args).toEqual({
            token: "host-tok",
            mode: "solo",
            roundLimit: 5,
            sound: true,
            trackTitles: { t1: "Aerodynamic", t2: "Roads" },
          });
        })
        .resolve(ConfigureGameCommand, { clearSkipped: true });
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
