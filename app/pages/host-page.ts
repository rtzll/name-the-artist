import { Effect, Schema, Stream } from "effect";
import { Command, Component, Mount, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { SOLO_ID } from "../../src/shared/game";
import {
  GameMode,
  HostInfo,
  RoomState,
  RoundLimit,
} from "../../src/shared/protocol";
import {
  BootstrapHostCommand,
  ConfigureGameCommand,
  EndRoundCommand,
  formatClientError,
  type HostActionOutcome,
  HostAudio,
  type HostCommandError,
  ImportFeedback,
  ImportMusicCommand,
  LoadHostInfoCommand,
  PlayCueCommand,
  RemoveTrackCommand,
  RenamePlayerCommand,
  ResetGameCommand,
  StartRoundCommand,
  StopAudioCommand,
  ToggleSoundCommand,
} from "../host-service";
import { handleNextRoundKey } from "../next-round-shortcut";
import { ParticleOrbMount } from "../orb/particle-orb";
import { RoomEvent, roomSubscription, SendAnswer } from "../room-client";
import { getRoundCue } from "../round-cue";
import {
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  Notice,
} from "../ui/primitives";
import {
  GroupSidebarView,
  type HostViewActions,
  LobbyCardView,
  ResetModalView,
  RoundCardView,
  SetupView,
  TracksModalView,
} from "./host-views";

export const HostBusySchema = Schema.Literals([
  "idle",
  "refresh",
  "import",
  "setup",
  "round",
  "end",
  "reset",
  "remove",
  "rename",
]);

export const HostModalSchema = Schema.Literals(["none", "tracks", "reset"]);

const HostSession = UiSchema.TaggedEnum({
  Bootstrapping: {},
  NoToken: {},
  LoadFailed: {
    error: Schema.String,
  },
  Connecting: {
    token: Schema.String,
    info: Schema.NullOr(HostInfo),
    room: Schema.NullOr(RoomState),
    connected: Schema.Boolean,
    roomError: Schema.String,
    offset: Schema.Number,
  },
  Ready: {
    token: Schema.String,
    info: HostInfo,
    room: RoomState,
    connected: Schema.Boolean,
    roomError: Schema.String,
    offset: Schema.Number,
    locked: Schema.String,
    lastRoundId: Schema.String,
    playingRoundId: Schema.NullOr(Schema.String),
    busy: HostBusySchema,
    error: Schema.String,
    notice: Schema.String,
    importFeedback: Schema.NullOr(ImportFeedback),
    roundLimit: RoundLimit,
    address: Schema.String,
    folderPath: Schema.String,
    renameDrafts: Schema.Record(Schema.String, Schema.String),
    skippedTrackIds: Schema.Array(Schema.String),
    modal: HostModalSchema,
  },
});
type ReadySession = Extract<typeof HostSession.Type, { readonly _tag: "Ready" }>;

const HostModel = Schema.Struct({
  muted: Schema.Boolean,
  sound: Schema.Boolean,
  session: HostSession,
});

export const HostMessage = UiSchema.TaggedEnum({
  Bootstrapped: {
    token: Schema.String,
    muted: Schema.Boolean,
    sound: Schema.Boolean,
  },
  InfoLoaded: { info: HostInfo },
  ActionSucceeded: {
    info: Schema.optional(HostInfo),
    notice: Schema.optional(Schema.String),
    importFeedback: Schema.optional(ImportFeedback),
    clearSkipped: Schema.optional(Schema.Boolean),
    closeResetModal: Schema.optional(Schema.Boolean),
  },
  ActionFailed: {
    error: Schema.String,
    skippedTrackId: Schema.optional(Schema.String),
  },
  RoomReceived: { event: RoomEvent },
  Answered: { option: Schema.String },
  ChangedRoundLimit: { roundLimit: RoundLimit },
  ChangedAddress: { address: Schema.String },
  ChangedFolderPath: { path: Schema.String },
  ChangedRenameDraft: { id: Schema.String, name: Schema.String },
  ToggledSound: {},
  DismissedNotice: {},
  OpenedTracksModal: {},
  OpenedResetModal: {},
  ClosedModals: {},
  RequestedRefresh: {},
  RequestedImport: {
    path: Schema.optional(Schema.String),
    asOneArtist: Schema.Boolean,
  },
  RequestedConfigure: { mode: GameMode },
  RequestedReset: {},
  RequestedStartRound: {},
  RequestedEndRound: {},
  RequestedRemoveTrack: { id: Schema.String },
  RequestedRenamePlayer: { id: Schema.String, fallbackName: Schema.String },
});

const mapActionOutcome = {
  onSuccess: (outcome: HostActionOutcome) =>
    HostMessage.ActionSucceeded(outcome),
  onFailure: (failure: HostCommandError) =>
    HostMessage.ActionFailed({
      error: formatClientError(failure),
      skippedTrackId:
        failure._tag === "AudioPlaybackError" ? failure.trackId : undefined,
    }),
};

// ---------------------------------------------------------------------------
// Mounts (audio element bridge + Enter next-round shortcut)
// ---------------------------------------------------------------------------

export const HostAudioMount = Mount.make(
  "HostAudio",
  { args: { muted: Schema.Boolean } },
  (audioEl: HTMLAudioElement, initialArgs, changes) =>
    Effect.scoped(
      Effect.gen(function* () {
        const audio = yield* HostAudio;
        audioEl.muted = initialArgs.muted;
        yield* audio.registerElement(audioEl);
        yield* Effect.addFinalizer(() => audio.registerElement(null));
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            audioEl.muted = next.muted;
          }),
        );
        return Component.noop;
      }),
    ),
);

const NextRoundShortcutMount = Mount.make(
  "NextRoundShortcut",
  { args: { active: Schema.Boolean } },
  (button: HTMLButtonElement, initialArgs, changes) =>
    Effect.scoped(
      Effect.gen(function* () {
        if (typeof window === "undefined") {
          yield* Stream.runDrain(changes);
          return Component.noop;
        }
        let enabled = initialArgs.active;
        const onKeyDown = (event: KeyboardEvent) => {
          if (enabled) handleNextRoundKey(event, button);
        };
        window.addEventListener("keydown", onKeyDown);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            window.removeEventListener("keydown", onKeyDown);
          }),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            enabled = next.active;
          }),
        );
        return Component.noop;
      }),
    ),
);

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function buildTrackTitleMap(info: HostInfo): Record<string, string> {
  const out: Record<string, string> = {};
  for (const track of info.tracks) {
    out[track.id] = track.title;
  }
  return out;
}

function selectAddress(
  previous: string,
  joinUrls: ReadonlyArray<string>,
): string {
  return joinUrls.includes(previous) ? previous : (joinUrls[0] ?? "");
}

function makeReadySession(args: {
  readonly token: string;
  readonly info: HostInfo;
  readonly room: RoomState;
  readonly connected: boolean;
  readonly roomError: string;
  readonly offset: number;
}): ReadySession {
  return HostSession.Ready({
    token: args.token,
    info: args.info,
    room: args.room,
    connected: args.connected,
    roomError: args.roomError,
    offset: args.offset,
    locked: "",
    lastRoundId: args.room.round?.id ?? "",
    playingRoundId:
      args.room.phase === "playing" ? (args.room.round?.id ?? null) : null,
    busy: "idle",
    error: "",
    notice: "",
    importFeedback: null,
    roundLimit: 5,
    address: args.info.joinUrls[0] ?? "",
    folderPath: "",
    renameDrafts: {},
    skippedTrackIds: [],
    modal: "none",
  });
}

function startBusy(
  session: ReadySession,
  busy: Exclude<typeof HostBusySchema.Type, "idle">,
  modal: typeof HostModalSchema.Type = session.modal,
): ReadySession {
  return HostSession.Ready({
    ...session,
    busy,
    error: "",
    notice: "",
    importFeedback: null,
    modal,
  });
}

const hostActions: HostViewActions<typeof HostMessage.Type> = {
  onConfigure: (mode) => HostMessage.RequestedConfigure({ mode }),
  onImport: ({ path, asOneArtist }) =>
    HostMessage.RequestedImport({ path, asOneArtist }),
  onFolderPath: (path) => HostMessage.ChangedFolderPath({ path }),
  onOpenTracksModal: HostMessage.OpenedTracksModal(),
  onOpenResetModal: HostMessage.OpenedResetModal(),
  onCloseModals: HostMessage.ClosedModals(),
  onRoundLimit: (roundLimit) => HostMessage.ChangedRoundLimit({ roundLimit }),
  onToggleSound: HostMessage.ToggledSound(),
  onRefresh: HostMessage.RequestedRefresh(),
  onAddress: (address) => HostMessage.ChangedAddress({ address }),
  onStartRound: HostMessage.RequestedStartRound(),
  onEndRound: HostMessage.RequestedEndRound(),
  onReset: HostMessage.RequestedReset(),
  onAnswer: (option) => HostMessage.Answered({ option }),
  onRemoveTrack: (id) => HostMessage.RequestedRemoveTrack({ id }),
  onRenameDraft: (id, name) => HostMessage.ChangedRenameDraft({ id, name }),
  onRenameSubmit: (id, fallbackName) =>
    HostMessage.RequestedRenamePlayer({ id, fallbackName }),
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const HostPage = Html.component({
  name: "HostPage",
  model: HostModel,
  message: HostMessage,
}).make({
  init: ($) =>
    $.set({
      muted: false,
      sound: true,
      session: HostSession.Bootstrapping(),
    }).run(
      BootstrapHostCommand.make().pipe(
        Command.map((boot) => HostMessage.Bootstrapped(boot)),
      ),
    ),

  update: {
    Bootstrapped: ($, { token, muted, sound }) => {
      if (!token) {
        return $.evolve({ muted, sound, session: HostSession.NoToken() });
      }
      return $.evolve({
        muted,
        sound,
        session: HostSession.Connecting({
          token,
          info: null,
          room: null,
          connected: false,
          roomError: "",
          offset: 0,
        }),
      }).run(
        LoadHostInfoCommand.make({ token }).pipe(
          Command.match({
            onSuccess: (info) => HostMessage.InfoLoaded({ info }),
            onFailure: (error) =>
              HostMessage.ActionFailed({ error: formatClientError(error) }),
          }),
        ),
      );
    },

    InfoLoaded: ($, { info }) => {
      const session = $.model.session;
      if (session._tag === "Connecting") {
        const nextSession = session.room
          ? makeReadySession({
              token: session.token,
              info,
              room: session.room,
              connected: session.connected,
              roomError: session.roomError,
              offset: session.offset,
            })
          : HostSession.Connecting({ ...session, info });
        return $.evolve({ session: nextSession });
      }
      if (session._tag === "Ready") {
        return $.evolve({
          session: HostSession.Ready({
            ...session,
            info,
            address: selectAddress(session.address, info.joinUrls),
          }),
        });
      }
      return $.model;
    },

    ActionSucceeded: ($, payload) => {
      if ($.model.session._tag !== "Ready") return $.model;
      const session = $.model.session;
      return $.evolve({
        session: HostSession.Ready({
          ...session,
          busy: "idle",
          info: payload.info ?? session.info,
          address: payload.info
            ? selectAddress(session.address, payload.info.joinUrls)
            : session.address,
          notice: payload.notice !== undefined ? payload.notice : session.notice,
          importFeedback:
            payload.importFeedback !== undefined
              ? payload.importFeedback
              : session.importFeedback,
          skippedTrackIds: payload.clearSkipped ? [] : session.skippedTrackIds,
          modal: payload.closeResetModal ? "none" : session.modal,
        }),
      });
    },

    ActionFailed: ($, { error, skippedTrackId }) => {
      const session = $.model.session;
      if (session._tag === "Connecting") {
        return $.evolve({ session: HostSession.LoadFailed({ error }) });
      }
      if (session._tag !== "Ready") return $.model;
      return $.evolve({
        session: HostSession.Ready({
          ...session,
          busy: "idle",
          error,
          skippedTrackIds:
            skippedTrackId && !session.skippedTrackIds.includes(skippedTrackId)
              ? [...session.skippedTrackIds, skippedTrackId]
              : session.skippedTrackIds,
        }),
      });
    },

    RoomReceived: ($, { event }) => {
      const session = $.model.session;
      if (session._tag === "Connecting") {
        switch (event._tag) {
          case "Connected":
            return $.evolve({
              session: HostSession.Connecting({
                ...session,
                connected: true,
                roomError: "",
              }),
            });
          case "Disconnected":
          case "Closed":
            return $.evolve({
              session: HostSession.Connecting({ ...session, connected: false }),
            });
          case "RoomError":
            return $.evolve({
              session: HostSession.Connecting({
                ...session,
                roomError: event.error,
              }),
            });
          case "ClockSynced":
            return $.evolve({
              session: HostSession.Connecting({
                ...session,
                offset: event.offset,
              }),
            });
          case "AnswerLocked":
            return $.model;
          case "StateReceived": {
            const nextSession = session.info
              ? makeReadySession({
                  token: session.token,
                  info: session.info,
                  room: event.state,
                  connected: session.connected,
                  roomError: session.roomError,
                  offset: event.offset,
                })
              : HostSession.Connecting({
                  ...session,
                  room: event.state,
                  offset: event.offset,
                });
            return $.evolve({ session: nextSession });
          }
        }
      }

      if (session._tag !== "Ready") return $.model;

      switch (event._tag) {
        case "Connected":
          return $.evolve({
            session: HostSession.Ready({
              ...session,
              connected: true,
              roomError: "",
            }),
          });
        case "Disconnected":
        case "Closed":
          return $.evolve({
            session: HostSession.Ready({ ...session, connected: false }),
          });
        case "AnswerLocked":
          return $.evolve({
            session: HostSession.Ready({ ...session, locked: event.option }),
          });
        case "RoomError":
          return $.evolve({
            session: HostSession.Ready({ ...session, roomError: event.error }),
          });
        case "ClockSynced":
          return $.evolve({
            session: HostSession.Ready({ ...session, offset: event.offset }),
          });
        case "StateReceived": {
          const state = event.state;
          const nextRoundId = state.round?.id ?? "";
          const roundChanged = nextRoundId !== session.lastRoundId;
          const wasPlayingId = session.playingRoundId;

          if (state.phase === "playing") {
            return $.evolve({
              session: HostSession.Ready({
                ...session,
                room: state,
                offset: event.offset,
                lastRoundId: nextRoundId,
                locked: roundChanged ? "" : session.locked,
                playingRoundId: state.round?.id ?? null,
              }),
            });
          }

          const next = $.evolve({
            session: HostSession.Ready({
              ...session,
              room: state,
              offset: event.offset,
              lastRoundId: nextRoundId,
              locked: roundChanged ? "" : session.locked,
              playingRoundId: null,
            }),
          });

          if (wasPlayingId !== null) {
            const cue =
              state.round?.id === wasPlayingId
                ? getRoundCue(state.reveal, $.model.sound)
                : undefined;
            return cue
              ? next.run(StopAudioCommand.make(), PlayCueCommand.make({ cue }))
              : next.run(StopAudioCommand.make());
          }
          return next;
        }
      }
    },

    Answered: ($, { option }) => {
      if ($.model.session._tag !== "Ready") return $.model;
      const session = $.model.session;
      return $.run(
        SendAnswer.make({
          query: `host=${session.token}`,
          roundId: session.room.round?.id,
          option,
        }),
      );
    },

    ChangedRoundLimit: ($, { roundLimit }) => {
      if ($.model.session._tag !== "Ready") return $.model;
      return $.evolve({
        session: HostSession.Ready({ ...$.model.session, roundLimit }),
      });
    },

    ChangedAddress: ($, { address }) => {
      if ($.model.session._tag !== "Ready") return $.model;
      return $.evolve({
        session: HostSession.Ready({ ...$.model.session, address }),
      });
    },

    ChangedFolderPath: ($, { path }) => {
      if ($.model.session._tag !== "Ready") return $.model;
      return $.evolve({
        session: HostSession.Ready({ ...$.model.session, folderPath: path }),
      });
    },

    ChangedRenameDraft: ($, { id, name }) => {
      if ($.model.session._tag !== "Ready") return $.model;
      return $.evolve({
        session: HostSession.Ready({
          ...$.model.session,
          renameDrafts: { ...$.model.session.renameDrafts, [id]: name },
        }),
      });
    },

    ToggledSound: ($) => {
      const enabled = !$.model.sound;
      return $.evolve({ sound: enabled }).run(
        ToggleSoundCommand.make({ enabled, muted: $.model.muted }),
      );
    },

    DismissedNotice: ($) => {
      if ($.model.session._tag !== "Ready") return $.model;
      return $.evolve({
        session: HostSession.Ready({ ...$.model.session, notice: "" }),
      });
    },

    OpenedTracksModal: ($) => {
      if ($.model.session._tag !== "Ready") return $.model;
      return $.evolve({
        session: HostSession.Ready({ ...$.model.session, modal: "tracks" }),
      });
    },

    OpenedResetModal: ($) => {
      if ($.model.session._tag !== "Ready") return $.model;
      return $.evolve({
        session: HostSession.Ready({ ...$.model.session, modal: "reset" }),
      });
    },

    ClosedModals: ($) => {
      if ($.model.session._tag !== "Ready") return $.model;
      return $.evolve({
        session: HostSession.Ready({ ...$.model.session, modal: "none" }),
      });
    },

    RequestedRefresh: ($) => {
      if (
        $.model.session._tag !== "Ready" ||
        $.model.session.busy !== "idle"
      ) {
        return $.model;
      }
      const session = $.model.session;
      return $.evolve({ session: startBusy(session, "refresh") }).run(
        LoadHostInfoCommand.make({ token: session.token }).pipe(
          Command.match({
            onSuccess: (info) => HostMessage.ActionSucceeded({ info }),
            onFailure: (error) =>
              HostMessage.ActionFailed({ error: formatClientError(error) }),
          }),
        ),
      );
    },

    RequestedImport: ($, { path, asOneArtist }) => {
      if (
        $.model.session._tag !== "Ready" ||
        $.model.session.busy !== "idle"
      ) {
        return $.model;
      }
      const session = $.model.session;
      return $.evolve({ session: startBusy(session, "import", "none") }).run(
        ImportMusicCommand.make({
          token: session.token,
          path,
          asOneArtist,
          sound: $.model.sound,
        }).pipe(Command.match(mapActionOutcome)),
      );
    },

    RequestedConfigure: ($, { mode }) => {
      if (
        $.model.session._tag !== "Ready" ||
        $.model.session.busy !== "idle"
      ) {
        return $.model;
      }
      const session = $.model.session;
      return $.evolve({
        session: startBusy(session, mode === "solo" ? "round" : "setup"),
      }).run(
        ConfigureGameCommand.make({
          token: session.token,
          mode,
          roundLimit: session.roundLimit,
          sound: $.model.sound,
          trackTitles: buildTrackTitleMap(session.info),
        }).pipe(Command.match(mapActionOutcome)),
      );
    },

    RequestedReset: ($) => {
      if (
        $.model.session._tag !== "Ready" ||
        $.model.session.busy !== "idle"
      ) {
        return $.model;
      }
      const session = $.model.session;
      return $.evolve({ session: startBusy(session, "reset") }).run(
        ResetGameCommand.make({ token: session.token }).pipe(
          Command.match(mapActionOutcome),
        ),
      );
    },

    RequestedStartRound: ($) => {
      if (
        $.model.session._tag !== "Ready" ||
        $.model.session.busy !== "idle"
      ) {
        return $.model;
      }
      const session = $.model.session;
      return $.evolve({ session: startBusy(session, "round") }).run(
        StartRoundCommand.make({
          token: session.token,
          sound: $.model.sound,
          skip: session.skippedTrackIds,
          trackTitles: buildTrackTitleMap(session.info),
        }).pipe(Command.match(mapActionOutcome)),
      );
    },

    RequestedEndRound: ($) => {
      if (
        $.model.session._tag !== "Ready" ||
        $.model.session.busy !== "idle"
      ) {
        return $.model;
      }
      const session = $.model.session;
      return $.evolve({ session: startBusy(session, "end") }).run(
        EndRoundCommand.make({ token: session.token }).pipe(
          Command.match(mapActionOutcome),
        ),
      );
    },

    RequestedRemoveTrack: ($, { id }) => {
      if (
        $.model.session._tag !== "Ready" ||
        $.model.session.busy !== "idle"
      ) {
        return $.model;
      }
      const session = $.model.session;
      return $.evolve({ session: startBusy(session, "remove") }).run(
        RemoveTrackCommand.make({ token: session.token, id }).pipe(
          Command.match(mapActionOutcome),
        ),
      );
    },

    RequestedRenamePlayer: ($, { id, fallbackName }) => {
      if (
        $.model.session._tag !== "Ready" ||
        $.model.session.busy !== "idle"
      ) {
        return $.model;
      }
      const session = $.model.session;
      const name = (session.renameDrafts[id] ?? fallbackName).trim();
      if (!name) return $.model;
      return $.evolve({ session: startBusy(session, "rename") }).run(
        RenamePlayerCommand.make({ token: session.token, id, name }).pipe(
          Command.match(mapActionOutcome),
        ),
      );
    },
  },

  subscriptions: ({ model }) => {
    const session = model.session;
    const token =
      session._tag === "Connecting" || session._tag === "Ready"
        ? session.token
        : null;
    const modalOpen = session._tag === "Ready" && session.modal !== "none";

    return [
      token !== null &&
        roomSubscription(`host=${token}`, (event) =>
          HostMessage.RoomReceived({ event }),
        ),
      modalOpen &&
        HtmlSubscription.shortcuts([
          {
            key: "Escape",
            message: HostMessage.ClosedModals(),
            whileTyping: true,
            whileModal: true,
          },
        ]),
    ];
  },

  view: (h, model) => {
    const session = model.session;
    const mode = session._tag === "Ready" ? session.room.mode : null;
    const active =
      session._tag === "Ready" && session.room.phase === "playing";
    const endsAt = session._tag === "Ready" ? session.room.endsAt : 0;
    const offset =
      session._tag === "Ready" || session._tag === "Connecting"
        ? session.offset
        : 0;

    return h.main
      .class("host-app")
      .attr("data-game-mode", mode ?? undefined)
      .children(
        h.audio
          .attrs({ preload: "auto" })
          .onMount(HostAudioMount({ muted: model.muted })),
        h.div
          .class("round-orb")
          .attrs({
            "aria-hidden": "true",
            "data-playing": active ? "" : undefined,
          })
          .onMount(
            ParticleOrbMount({
              playing: active,
              endsAt,
              offset,
            }),
          ),
        h.div.class("app-frame workspace").children(
          HostSession.match(session, {
            Bootstrapping: () =>
              Card(h, {
                attrs: { "aria-live": "polite" },
                children: CardHeader(h, CardTitle(h, "Opening your library")),
              }),

            NoToken: () =>
              Card(h, {
                attrs: { "aria-live": "polite" },
                children: CardHeader(h, [
                  CardTitle(h, "Open Name the Artist"),
                  CardDescription(
                    h,
                    "Use the desktop app to start a game. To join, scan the host’s QR code.",
                  ),
                ]),
              }),

            LoadFailed: ({ error }) => [
              Notice(h, { status: "error", children: error }),
              Card(h, {
                attrs: { "aria-live": "polite" },
                children: CardHeader(h, [
                  CardTitle(h, "Couldn’t open your library"),
                  CardDescription(
                    h,
                    "Reopen the app to reconnect to your library.",
                  ),
                ]),
              }),
            ],

            Connecting: ({ roomError }) => [
              roomError
                ? Notice(h, { status: "error", children: roomError })
                : null,
              Card(h, {
                attrs: { "aria-live": "polite" },
                children: CardHeader(h, CardTitle(h, "Opening your library")),
              }),
            ],

            Ready: (ready) => {
              const errorMessage = ready.error || ready.roomError;
              const roomMode = ready.room.mode;
              const soloScore =
                ready.room.players.find((p) => p.id === SOLO_ID)?.score ?? 0;
              const gameTitle = ready.room.complete
                ? "Game complete"
                : roomMode === "solo"
                  ? "Solo practice"
                  : "Listening room";
              const canUseNextRoundShortcut =
                ready.room.phase === "reveal" &&
                !ready.room.complete &&
                ready.modal === "none";

              return [
                errorMessage
                  ? Notice(h, { status: "error", children: errorMessage })
                  : !ready.connected
                    ? Notice(h, { children: "Reconnecting to your game…" })
                    : null,
                ready.notice
                  ? Notice(h, {
                      onDismiss: HostMessage.DismissedNotice(),
                      children: ready.notice,
                    })
                  : null,
                ...(roomMode === null
                  ? [
                      SetupView(h, {
                        info: ready.info,
                        busy: ready.busy,
                        sound: model.sound,
                        roundLimit: ready.roundLimit,
                        folderPath: ready.folderPath,
                        importFeedback: ready.importFeedback,
                        actions: hostActions,
                      }),
                    ]
                  : [
                      h.div.class("page-heading").children(
                        h.div.class("grid gap-1.5").children(
                          h.h1
                            .class(
                              roomMode === "solo"
                                ? "solo-title"
                                : "display-title",
                            )
                            .children(gameTitle),
                          h.p
                            .class("muted-copy")
                            .children(
                              roomMode === "solo"
                                ? `Total score · ${soloScore.toLocaleString()} pts`
                                : `Wi-Fi game · ${ready.room.roundLimit} rounds`,
                            ),
                        ),
                        ready.room.complete
                          ? roomMode === "group"
                            ? Button(h, {
                                disabled: ready.busy !== "idle",
                                onClick: HostMessage.RequestedReset(),
                                children: "New game",
                              })
                            : null
                          : Button(h, {
                              variant: "ghost",
                              disabled: ready.busy !== "idle",
                              onClick: HostMessage.OpenedResetModal(),
                              children: "End game",
                            }),
                      ),
                      h.div
                        .class(
                          roomMode === "group" ? "workspace-grid" : undefined,
                        )
                        .children(
                          h.div.class("card-stack").children(
                            ready.room.phase === "lobby"
                              ? LobbyCardView(h, {
                                  mode: roomMode,
                                  info: ready.info,
                                  room: ready.room,
                                  address: ready.address,
                                  busy: ready.busy,
                                  connected: ready.connected,
                                  error: ready.error,
                                  actions: hostActions,
                                })
                              : RoundCardView(h, {
                                  mode: roomMode,
                                  room: ready.room,
                                  connected: ready.connected,
                                  offset: ready.offset,
                                  locked: ready.locked,
                                  busy: ready.busy,
                                  nextRoundMount: NextRoundShortcutMount({
                                    active: canUseNextRoundShortcut,
                                  }),
                                  actions: hostActions,
                                }),
                          ),
                          roomMode === "group" &&
                            GroupSidebarView(h, {
                              room: ready.room,
                              busy: ready.busy,
                              renameDrafts: ready.renameDrafts,
                              actions: hostActions,
                            }),
                        ),
                    ]),
              ];
            },
          }),
        ),
        session._tag === "Ready" && session.modal === "tracks"
          ? TracksModalView(h, {
              info: session.info,
              busy: session.busy,
              actions: hostActions,
            })
          : null,
        session._tag === "Ready" && session.modal === "reset"
          ? ResetModalView(h, {
              busy: session.busy,
              actions: hostActions,
            })
          : null,
      );
  },
});
