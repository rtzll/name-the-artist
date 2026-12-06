import { Effect, Schema, Stream } from "effect";
import { Command, Component, Mount, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { SOLO_ID } from "../../src/shared/game";
import { GameMode, HostInfo, RoomState, RoundLimit } from "../../src/shared/protocol";
import { InputCopy, RoundPanel, Sleeve, Standings } from "../components/game-ui";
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
import { Icon } from "../ui/icons";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  inputBaseClass,
  Modal,
  Notice,
  OptionField,
  SwitchControl,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/primitives";
import { QrCode } from "../ui/qr";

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
  onSuccess: (outcome: HostActionOutcome) => HostMessage.ActionSucceeded(outcome),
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
// Model & component
// ---------------------------------------------------------------------------

const HostModel = Schema.Struct({
  token: Schema.NullOr(Schema.String),
  muted: Schema.Boolean,
  sound: Schema.Boolean,
  info: Schema.NullOr(HostInfo),
  room: Schema.NullOr(RoomState),
  connected: Schema.Boolean,
  roomError: Schema.String,
  offset: Schema.Number,
  locked: Schema.String,
  lastRoundId: Schema.String,
  playingRoundId: Schema.NullOr(Schema.String),
  busy: Schema.String,
  error: Schema.String,
  notice: Schema.String,
  importFeedback: Schema.NullOr(ImportFeedback),
  roundLimit: RoundLimit,
  address: Schema.String,
  folderPath: Schema.String,
  renameDrafts: Schema.Record(Schema.String, Schema.String),
  skippedTrackIds: Schema.Array(Schema.String),
  showTracksModal: Schema.Boolean,
  showResetModal: Schema.Boolean,
});

function buildTrackTitleMap(info: HostInfo | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!info) return out;
  for (const track of info.tracks) {
    out[track.id] = track.title;
  }
  return out;
}

function selectAddress(previous: string, joinUrls: ReadonlyArray<string>): string {
  return joinUrls.includes(previous) ? previous : joinUrls[0] ?? "";
}

export const HostPage = Html.component({
  name: "HostPage",
  model: HostModel,
  message: HostMessage,
}).make({
  init: ($) =>
    $.set({
      token: null,
      muted: false,
      sound: true,
      info: null,
      room: null,
      connected: false,
      roomError: "",
      offset: 0,
      locked: "",
      lastRoundId: "",
      playingRoundId: null,
      busy: "",
      error: "",
      notice: "",
      importFeedback: null,
      roundLimit: 5 as RoundLimit,
      address: "",
      folderPath: "",
      renameDrafts: {},
      skippedTrackIds: [],
      showTracksModal: false,
      showResetModal: false,
    }).run(
      BootstrapHostCommand.make().pipe(
        Command.map((boot) => HostMessage.Bootstrapped(boot)),
      ),
    ),

  update: {
    Bootstrapped: ($, { token, muted, sound }) => {
      const next = $.evolve({ token, muted, sound });
      return token
        ? next.run(
            LoadHostInfoCommand.make({ token }).pipe(
              Command.match({
                onSuccess: (info) => HostMessage.InfoLoaded({ info }),
                onFailure: (error) =>
                  HostMessage.ActionFailed({ error: formatClientError(error) }),
              }),
            ),
          )
        : next;
    },

    InfoLoaded: ($, { info }) =>
      $.evolve({
        info,
        address: selectAddress($.model.address, info.joinUrls),
      }),

    ActionSucceeded: ($, payload) =>
      $.evolve({
        busy: "",
        info: payload.info ?? $.model.info,
        address: payload.info
          ? selectAddress($.model.address, payload.info.joinUrls)
          : $.model.address,
        notice: payload.notice !== undefined ? payload.notice : $.model.notice,
        importFeedback:
          payload.importFeedback !== undefined
            ? payload.importFeedback
            : $.model.importFeedback,
        skippedTrackIds: payload.clearSkipped ? [] : $.model.skippedTrackIds,
        showResetModal: payload.closeResetModal ? false : $.model.showResetModal,
      }),

    ActionFailed: ($, { error, skippedTrackId }) =>
      $.evolve({
        busy: "",
        error,
        skippedTrackIds:
          skippedTrackId && !$.model.skippedTrackIds.includes(skippedTrackId)
            ? [...$.model.skippedTrackIds, skippedTrackId]
            : $.model.skippedTrackIds,
      }),

    RoomReceived: ($, { event }) => {
      switch (event._tag) {
        case "Connected":
          return $.evolve({ connected: true, roomError: "" });
        case "Disconnected":
        case "Closed":
          return $.evolve({ connected: false });
        case "AnswerLocked":
          return $.evolve({ locked: event.option });
        case "RoomError":
          return $.evolve({ roomError: event.error });
        case "ClockSynced":
          return $.evolve({ offset: event.offset });
        case "StateReceived": {
          const state = event.state;
          const nextRoundId = state.round?.id ?? "";
          const roundChanged = nextRoundId !== $.model.lastRoundId;
          const wasPlayingId = $.model.playingRoundId;

          if (state.phase === "playing") {
            return $.evolve({
              room: state,
              offset: event.offset,
              lastRoundId: nextRoundId,
              locked: roundChanged ? "" : $.model.locked,
              playingRoundId: state.round?.id ?? null,
            });
          }

          const next = $.evolve({
            room: state,
            offset: event.offset,
            lastRoundId: nextRoundId,
            locked: roundChanged ? "" : $.model.locked,
            playingRoundId: null,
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
      const token = $.model.token;
      if (!token) return $.model;
      return $.run(
        SendAnswer.make({
          query: `host=${token}`,
          roundId: $.model.room?.round?.id,
          option,
        }),
      );
    },

    ChangedRoundLimit: ($, { roundLimit }) => $.evolve({ roundLimit }),
    ChangedAddress: ($, { address }) => $.evolve({ address }),
    ChangedFolderPath: ($, { path }) => $.evolve({ folderPath: path }),
    ChangedRenameDraft: ($, { id, name }) =>
      $.evolve({
        renameDrafts: { ...$.model.renameDrafts, [id]: name },
      }),

    ToggledSound: ($) => {
      const enabled = !$.model.sound;
      return $.evolve({ sound: enabled }).run(
        ToggleSoundCommand.make({ enabled, muted: $.model.muted }),
      );
    },

    DismissedNotice: ($) => $.evolve({ notice: "" }),
    OpenedTracksModal: ($) => $.evolve({ showTracksModal: true }),
    OpenedResetModal: ($) => $.evolve({ showResetModal: true }),
    ClosedModals: ($) =>
      $.evolve({ showTracksModal: false, showResetModal: false }),

    RequestedRefresh: ($) => {
      const token = $.model.token;
      if (!token || $.model.busy) return $.model;
      return $.evolve({
        busy: "refresh",
        error: "",
        notice: "",
        importFeedback: null,
      }).run(
        LoadHostInfoCommand.make({ token }).pipe(
          Command.match({
            onSuccess: (info) => HostMessage.ActionSucceeded({ info }),
            onFailure: (error) =>
              HostMessage.ActionFailed({ error: formatClientError(error) }),
          }),
        ),
      );
    },

    RequestedImport: ($, { path, asOneArtist }) => {
      const token = $.model.token;
      if (!token || $.model.busy) return $.model;
      return $.evolve({
        busy: "import",
        error: "",
        notice: "",
        importFeedback: null,
        showTracksModal: false,
      }).run(
        ImportMusicCommand.make({
          token,
          path,
          asOneArtist,
          sound: $.model.sound,
        }).pipe(Command.match(mapActionOutcome)),
      );
    },

    RequestedConfigure: ($, { mode }) => {
      const token = $.model.token;
      if (!token || $.model.busy) return $.model;
      return $.evolve({
        busy: mode === "solo" ? "round" : "setup",
        error: "",
        notice: "",
        importFeedback: null,
      }).run(
        ConfigureGameCommand.make({
          token,
          mode,
          roundLimit: $.model.roundLimit,
          sound: $.model.sound,
          trackTitles: buildTrackTitleMap($.model.info),
        }).pipe(Command.match(mapActionOutcome)),
      );
    },

    RequestedReset: ($) => {
      const token = $.model.token;
      if (!token || $.model.busy) return $.model;
      return $.evolve({
        busy: "reset",
        error: "",
        notice: "",
        importFeedback: null,
      }).run(ResetGameCommand.make({ token }).pipe(Command.match(mapActionOutcome)));
    },

    RequestedStartRound: ($) => {
      const token = $.model.token;
      if (!token || $.model.busy) return $.model;
      return $.evolve({
        busy: "round",
        error: "",
        notice: "",
        importFeedback: null,
      }).run(
        StartRoundCommand.make({
          token,
          sound: $.model.sound,
          skip: $.model.skippedTrackIds,
          trackTitles: buildTrackTitleMap($.model.info),
        }).pipe(Command.match(mapActionOutcome)),
      );
    },

    RequestedEndRound: ($) => {
      const token = $.model.token;
      if (!token || $.model.busy) return $.model;
      return $.evolve({
        busy: "end",
        error: "",
        notice: "",
        importFeedback: null,
      }).run(EndRoundCommand.make({ token }).pipe(Command.match(mapActionOutcome)));
    },

    RequestedRemoveTrack: ($, { id }) => {
      const token = $.model.token;
      if (!token || $.model.busy) return $.model;
      return $.evolve({
        busy: "remove",
        error: "",
        notice: "",
        importFeedback: null,
      }).run(
        RemoveTrackCommand.make({ token, id }).pipe(
          Command.match(mapActionOutcome),
        ),
      );
    },

    RequestedRenamePlayer: ($, { id, fallbackName }) => {
      const token = $.model.token;
      if (!token || $.model.busy) return $.model;
      const name = ($.model.renameDrafts[id] ?? fallbackName).trim();
      if (!name) return $.model;
      return $.evolve({
        busy: "rename",
        error: "",
        notice: "",
        importFeedback: null,
      }).run(
        RenamePlayerCommand.make({ token, id, name }).pipe(
          Command.match(mapActionOutcome),
        ),
      );
    },
  },

  subscriptions: ({ model }) => [
    Boolean(model.token) &&
      roomSubscription(`host=${model.token}`, (event) =>
        HostMessage.RoomReceived({ event }),
      ),
    (model.showTracksModal || model.showResetModal) &&
      HtmlSubscription.shortcuts([
        {
          key: "Escape",
          message: HostMessage.ClosedModals(),
          whileTyping: true,
          whileModal: true,
        },
      ]),
  ],

  view: (h, model) => {
    const info = model.info;
    const room = model.room;
    const active = room?.phase === "playing";
    const mode = room?.mode ?? null;
    const tracks = info?.tracks ?? [];
    const artistCount = new Set(tracks.map((track) => track.artist)).size;
    const canPlay = artistCount >= 2;
    const onlineCount = room?.connected.length ?? 0;
    const gameTitle = room?.complete
      ? "Game complete"
      : mode === "solo"
        ? "Solo practice"
        : "Listening room";
    const soloScore =
      room?.players.find((player) => player.id === SOLO_ID)?.score ?? 0;
    const canUseNextRoundShortcut =
      room?.phase === "reveal" &&
      !room.complete &&
      !model.showResetModal &&
      !model.showTracksModal;

    const newGameButton = Button(h, {
      disabled: Boolean(model.busy),
      onClick: HostMessage.RequestedReset(),
      children: "New game",
    });

    const nextRoundDisabled =
      Boolean(model.busy) ||
      !model.connected ||
      (mode === "group" && !onlineCount);

    const errorMessage = model.error || model.roomError;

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
              endsAt: room?.endsAt ?? 0,
              offset: model.offset,
            }),
          ),
        h.div.class("app-frame workspace").children(
          errorMessage
            ? Notice(h, { status: "error", children: errorMessage })
            : info && room && !model.connected
              ? Notice(h, { children: "Reconnecting to your game…" })
              : null,
          model.notice
            ? Notice(h, {
                onDismiss: HostMessage.DismissedNotice(),
                children: model.notice,
              })
            : null,
          !info || !room
            ? Card(h, {
                attrs: { "aria-live": "polite" },
                children: CardHeader(h, [
                  CardTitle(
                    h,
                    model.error
                      ? "Couldn’t open your library"
                      : model.token === ""
                        ? "Open Name the Artist"
                        : "Opening your library",
                  ),
                  (model.error || model.token === "") &&
                    CardDescription(
                      h,
                      model.error
                        ? "Reopen the app to reconnect to your library."
                        : "Use the desktop app to start a game. To join, scan the host’s QR code.",
                    ),
                ]),
              })
            : !mode
              ? h.div.class("workspace-grid workspace-setup").children(
                  Sleeve(h, {
                    children: [
                      h.h1.class("sleeve-title").children("Name that artist."),
                      h.p
                        .class("sleeve-description")
                        .children(
                          "A short clip. One artist to guess. Play with your music library.",
                        ),
                      canPlay &&
                        h.div.class("stage-actions").children(
                          Button(h, {
                            leadingIcon: "headphones",
                            loading: model.busy === "round",
                            disabled: Boolean(model.busy),
                            onClick: HostMessage.RequestedConfigure({
                              mode: "solo",
                            }),
                            children: "Play solo",
                          }),
                          Button(h, {
                            variant: "tertiary",
                            leadingIcon: "users",
                            disabled: Boolean(model.busy),
                            onClick: HostMessage.RequestedConfigure({
                              mode: "group",
                            }),
                            children: "Host on Wi-Fi",
                          }),
                        ),
                    ],
                  }),
                  h.aside
                    .class("card-stack")
                    .attr("aria-label", "Game setup")
                    .children(
                      Card(h, {
                        children: [
                          CardHeader(h, [
                            h.div.class("card-line").children(
                              CardTitle(h, "Music library"),
                              Icon(h, "disc", {
                                size: 16,
                                className: "text-muted-foreground",
                              }),
                            ),
                            CardDescription(
                              h,
                              `${canPlay ? "Choose folders on your Mac." : "Add music from at least two artists to start."} Your original files stay in place.`,
                            ),
                          ]),
                          CardContent(
                            h,
                            [
                              h.p
                                .class("sr-only")
                                .attr("role", "status")
                                .children(
                                  tracks.length > 0
                                    ? `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"} from ${artistCount} ${artistCount === 1 ? "artist" : "artists"}`
                                    : null,
                                ),
                              tracks.length > 0 &&
                                h.div.class("library-counts").children(
                                  h.div.children(
                                    h.strong.children(
                                      tracks.length.toLocaleString(),
                                    ),
                                    h.span.children("Tracks"),
                                  ),
                                  h.div.children(
                                    h.strong.children(
                                      artistCount.toLocaleString(),
                                    ),
                                    h.span.children("Artists"),
                                  ),
                                ),
                              info.nativeDialog
                                ? Button(h, {
                                    variant: canPlay ? "secondary" : "primary",
                                    leadingIcon: "folder-open",
                                    className: "w-full",
                                    loading: model.busy === "import",
                                    disabled: Boolean(model.busy),
                                    onClick: HostMessage.RequestedImport({
                                      asOneArtist: false,
                                    }),
                                    children: "Choose folders",
                                  })
                                : h.form
                                    .class("card-stack")
                                    .on(
                                      "submit",
                                      HostMessage.RequestedImport({
                                        path: model.folderPath,
                                        asOneArtist: false,
                                      }),
                                      { preventDefault: true },
                                    )
                                    .children(
                                      Field(h, [
                                        FieldLabel(
                                          h,
                                          "folder-path",
                                          "Folder path",
                                        ),
                                        h.input
                                          .id("folder-path")
                                          .class(inputBaseClass)
                                          .attrs({
                                            name: "path",
                                            required: "true",
                                          })
                                          .value(model.folderPath)
                                          .on("input", ({ value }) =>
                                            HostMessage.ChangedFolderPath({
                                              path: value,
                                            }),
                                          ),
                                      ]),
                                      Button(h, {
                                        type: "submit",
                                        variant: canPlay
                                          ? "secondary"
                                          : "primary",
                                        loading: model.busy === "import",
                                        disabled: Boolean(model.busy),
                                        children: "Add folder",
                                      }),
                                    ),
                              model.importFeedback &&
                                Notice(h, {
                                  status: model.importFeedback.status,
                                  children: model.importFeedback.message,
                                }),
                            ],
                            { className: "card-stack" },
                          ),
                          tracks.length > 0 &&
                            CardFooter(
                              h,
                              Button(h, {
                                variant: "ghost",
                                leadingIcon: "list-music",
                                onClick: HostMessage.OpenedTracksModal(),
                                children: "Browse tracks",
                              }),
                            ),
                        ],
                      }),
                      Card(h, {
                        children: [
                          CardHeader(h, CardTitle(h, "Settings")),
                          CardContent(
                            h,
                            [
                              OptionField(h, {
                                id: "rounds",
                                label: "Rounds",
                                value: String(model.roundLimit),
                                disabled: Boolean(model.busy),
                                description:
                                  canPlay && tracks.length < model.roundLimit
                                    ? `Your library has enough tracks for ${tracks.length} rounds.`
                                    : undefined,
                                items: [5, 10, 20].map((count) => ({
                                  value: String(count),
                                  label: `${count} rounds`,
                                })),
                                onChange: (value) => {
                                  const parsed = Number(value);
                                  const roundLimit: RoundLimit =
                                    parsed === 10 || parsed === 20 ? parsed : 5;
                                  return HostMessage.ChangedRoundLimit({
                                    roundLimit,
                                  });
                                },
                              }),
                              SwitchControl(h, {
                                id: "interface-sounds",
                                label: "Interface sounds",
                                checked: model.sound,
                                onToggle: HostMessage.ToggledSound(),
                              }),
                            ],
                            { className: "card-stack" },
                          ),
                        ],
                      }),
                    ),
                )
              : [
                  h.div.class("page-heading").children(
                    h.div.class("grid gap-1.5").children(
                      h.h1
                        .class(
                          mode === "solo" ? "solo-title" : "display-title",
                        )
                        .children(gameTitle),
                      h.p
                        .class("muted-copy")
                        .children(
                          mode === "solo"
                            ? `Total score · ${soloScore.toLocaleString()} pts`
                            : `Wi-Fi game · ${room.roundLimit} rounds`,
                        ),
                    ),
                    room.complete
                      ? mode === "group"
                        ? newGameButton
                        : null
                      : Button(h, {
                          variant: "ghost",
                          disabled: Boolean(model.busy),
                          onClick: HostMessage.OpenedResetModal(),
                          children: "End game",
                        }),
                  ),
                  h.div
                    .class(mode === "group" ? "workspace-grid" : undefined)
                    .children(
                      h.div.class("card-stack").children(
                        room.phase === "lobby" && mode === "solo"
                          ? Card(h, {
                              children:
                                model.busy === "round"
                                  ? CardContent(h, "Loading excerpt…", {
                                      attrs: { role: "status" },
                                    })
                                  : CardContent(
                                      h,
                                      Button(h, {
                                        leadingIcon: "play",
                                        disabled:
                                          Boolean(model.busy) ||
                                          !model.connected,
                                        onClick:
                                          HostMessage.RequestedStartRound(),
                                        children: model.error
                                          ? "Try again"
                                          : "Start round",
                                      }),
                                    ),
                            })
                          : room.phase === "lobby"
                            ? Card(h, {
                                children: [
                                  CardHeader(h, [
                                    h.div.class("card-line").children(
                                      CardTitle(h, "Invite players"),
                                      Badge(h, {
                                        variant: "dot",
                                        color: onlineCount ? "emerald" : "gray",
                                        children: `${onlineCount} connected`,
                                      }),
                                    ),
                                    CardDescription(
                                      h,
                                      "Have everyone join the same Wi-Fi and scan this code.",
                                    ),
                                  ]),
                                  CardContent(
                                    h,
                                    model.address
                                      ? h.div.class("invite-layout").children(
                                          h.div
                                            .class("qr-code")
                                            .children(
                                              QrCode(h, {
                                                value: model.address,
                                                size: 152,
                                                margin: 2,
                                                title: "Scan to join this game",
                                              }),
                                            ),
                                          h.div
                                            .class("card-stack min-w-0")
                                            .children(
                                              InputCopy(h, {
                                                props: {
                                                  value: model.address,
                                                  label: "Invite link",
                                                },
                                              }),
                                              info.joinUrls.length > 1 &&
                                                OptionField(h, {
                                                  id: "network",
                                                  label: "Network address",
                                                  value: model.address,
                                                  items: info.joinUrls.map(
                                                    (url) => ({
                                                      value: url,
                                                      label: new URL(url).host,
                                                    }),
                                                  ),
                                                  onChange: (address) =>
                                                    HostMessage.ChangedAddress({
                                                      address,
                                                    }),
                                                }),
                                              h.p
                                                .class("muted-copy")
                                                .children(
                                                  "Wait until everyone is connected, then start the first round.",
                                                ),
                                            ),
                                        )
                                      : Notice(h, {
                                          children: [
                                            "Connect the Mac to Wi-Fi to get an invite link. ",
                                            Button(h, {
                                              variant: "ghost",
                                              size: "compact",
                                              onClick:
                                                HostMessage.RequestedRefresh(),
                                              children: "Refresh",
                                            }),
                                          ],
                                        }),
                                  ),
                                  CardFooter(
                                    h,
                                    Button(h, {
                                      leadingIcon: "play",
                                      loading: model.busy === "round",
                                      disabled:
                                        Boolean(model.busy) ||
                                        !model.connected ||
                                        !onlineCount,
                                      onClick:
                                        HostMessage.RequestedStartRound(),
                                      children:
                                        model.busy === "round"
                                          ? "Loading excerpt"
                                          : "Start round",
                                    }),
                                  ),
                                ],
                              })
                            : Card(h, {
                                children: [
                                  CardContent(
                                    h,
                                    RoundPanel(h, {
                                      props: {
                                        room,
                                        playerId:
                                          mode === "solo" ? SOLO_ID : undefined,
                                        connected: model.connected,
                                        offset: model.offset,
                                        locked: model.locked,
                                      },
                                      onEmit: {
                                        Answered: ({ option }) =>
                                          HostMessage.Answered({ option }),
                                      },
                                    }),
                                    {
                                      className:
                                        mode === "solo"
                                          ? "px-5 pt-5 sm:px-7 sm:pt-7"
                                          : undefined,
                                    },
                                  ),
                                  room.complete && mode === "solo"
                                    ? CardFooter(
                                        h,
                                        newGameButton,
                                        "justify-end px-5 pt-5 sm:px-7",
                                      )
                                    : (!active && !room.complete) ||
                                        (active && mode === "group")
                                      ? CardFooter(
                                          h,
                                          active
                                            ? Button(h, {
                                                variant: "tertiary",
                                                disabled: Boolean(model.busy),
                                                onClick:
                                                  HostMessage.RequestedEndRound(),
                                                children: "Reveal artist",
                                              })
                                            : Button(h, {
                                                leadingIcon: "play",
                                                loading: model.busy === "round",
                                                disabled: nextRoundDisabled,
                                                attrs: {
                                                  "aria-keyshortcuts": "Enter",
                                                },
                                                onClick:
                                                  HostMessage.RequestedStartRound(),
                                                children:
                                                  model.busy === "round"
                                                    ? "Loading excerpt"
                                                    : "Next round",
                                              }).onMount(
                                                NextRoundShortcutMount({
                                                  active:
                                                    canUseNextRoundShortcut,
                                                }),
                                              ),
                                          mode === "solo"
                                            ? "justify-end px-5 pt-5 sm:px-7"
                                            : undefined,
                                        )
                                      : null,
                                ],
                              }),
                      ),
                      mode === "group" &&
                        Card(h, {
                          children: [
                            CardHeader(h, [
                              h.div.class("card-line").children(
                                CardTitle(
                                  h,
                                  room.complete ? "Final scores" : "Players",
                                ),
                                Badge(h, {
                                  color: "gray",
                                  children: String(room.players.length),
                                }),
                              ),
                              room.players.length === 0 &&
                                CardDescription(
                                  h,
                                  "Players appear here as they join.",
                                ),
                            ]),
                            room.players.length > 0 &&
                              CardContent(
                                h,
                                room.phase === "lobby"
                                  ? h.ul.class("card-stack").children(
                                      room.players.map((player) => {
                                        const draft =
                                          model.renameDrafts[player.id] ??
                                          player.name;
                                        return h.li.key(player.id).children(
                                          h.form
                                            .class("inline-form")
                                            .on(
                                              "submit",
                                              HostMessage.RequestedRenamePlayer(
                                                {
                                                  id: player.id,
                                                  fallbackName: player.name,
                                                },
                                              ),
                                              { preventDefault: true },
                                            )
                                            .children(
                                              h.input
                                                .class(inputBaseClass)
                                                .attrs({
                                                  "aria-label": `Name for ${player.name}`,
                                                  name: "name",
                                                  maxlength: "32",
                                                  required: "true",
                                                })
                                                .value(draft)
                                                .on("input", ({ value }) =>
                                                  HostMessage.ChangedRenameDraft(
                                                    {
                                                      id: player.id,
                                                      name: value,
                                                    },
                                                  ),
                                                ),
                                              Button(h, {
                                                variant: "ghost",
                                                type: "submit",
                                                disabled: Boolean(model.busy),
                                                children: "Save",
                                              }),
                                            ),
                                        );
                                      }),
                                    )
                                  : Standings(h, { room }),
                              ),
                          ],
                        }),
                    ),
                ],
        ),
        model.showTracksModal && info
          ? Modal(h, {
              title: "Music library",
              description: `${tracks.length} tracks from ${artistCount} artists`,
              size: "lg",
              onClose: HostMessage.ClosedModals(),
              children: [
                info.nativeDialog &&
                  h.div.children(
                    Button(h, {
                      variant: "secondary",
                      leadingIcon: "folder-open",
                      disabled: Boolean(model.busy),
                      onClick: HostMessage.RequestedImport({
                        asOneArtist: true,
                      }),
                      children: "Import as one artist",
                    }),
                  ),
                Table(h, {
                  ariaLabel: "Library tracks",
                  children: [
                    TableHeader(
                      h,
                      TableRow(h, {
                        header: true,
                        children: [
                          TableHead(h, "Track"),
                          TableHead(h, "Format"),
                          TableHead(
                            h,
                            h.span.class("sr-only").children("Actions"),
                          ),
                        ],
                      }),
                    ),
                    TableBody(
                      h,
                      tracks.map((track) =>
                        TableRow(h, {
                          key: track.id,
                          children: [
                            TableCell(
                              h,
                              [
                                h.div
                                  .class("text-foreground")
                                  .children(track.title),
                                h.div
                                  .class("text-muted-foreground")
                                  .children(track.artist),
                              ],
                              "wrap-anywhere",
                            ),
                            TableCell(
                              h,
                              Badge(h, {
                                color: "gray",
                                size: "compact",
                                children: track.format.toUpperCase(),
                              }),
                            ),
                            TableCell(
                              h,
                              Button(h, {
                                variant: "ghost",
                                size: "compact",
                                disabled: Boolean(model.busy),
                                attrs: {
                                  "aria-label": `Remove ${track.title}, ${track.artist}, ${track.format}`,
                                },
                                onClick: HostMessage.RequestedRemoveTrack({
                                  id: track.id,
                                }),
                                children: "Remove",
                              }),
                              "text-right",
                            ),
                          ],
                        }),
                      ),
                    ),
                  ],
                }),
              ],
            })
          : null,
        model.showResetModal
          ? Modal(h, {
              title: "End this game?",
              description:
                "The room will close and the current scores will be cleared.",
              onClose: HostMessage.ClosedModals(),
              children: null,
              footer: [
                Button(h, {
                  variant: "secondary",
                  onClick: HostMessage.ClosedModals(),
                  children: "Keep playing",
                }),
                Button(h, {
                  variant: "destructive",
                  loading: model.busy === "reset",
                  onClick: HostMessage.RequestedReset(),
                  children: "End game",
                }),
              ],
            })
          : null,
      );
  },
});
