import type { Html } from "effect/ui/html";
import type { Component, Mount } from "effect/ui";

import { SOLO_ID } from "../../src/shared/game";
import type {
  GameMode,
  HostInfo,
  RoomState,
  RoundLimit,
} from "../../src/shared/protocol";
import { InputCopy, RoundPanel, Sleeve, Standings } from "../components/game-ui";
import type { ImportFeedback } from "../host-service";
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

export type HostBusy =
  | "idle"
  | "refresh"
  | "import"
  | "setup"
  | "round"
  | "end"
  | "reset"
  | "remove"
  | "rename";

export interface HostViewActions<M> {
  readonly onConfigure: (mode: GameMode) => M;
  readonly onImport: (args: {
    readonly path?: string | undefined;
    readonly asOneArtist: boolean;
  }) => M;
  readonly onFolderPath: (path: string) => M;
  readonly onOpenTracksModal: M;
  readonly onOpenResetModal: M;
  readonly onCloseModals: M;
  readonly onRoundLimit: (roundLimit: RoundLimit) => M;
  readonly onToggleSound: M;
  readonly onRefresh: M;
  readonly onAddress: (address: string) => M;
  readonly onStartRound: M;
  readonly onEndRound: M;
  readonly onReset: M;
  readonly onAnswer: (option: string) => M;
  readonly onRemoveTrack: (id: string) => M;
  readonly onRenameDraft: (id: string, name: string) => M;
  readonly onRenameSubmit: (id: string, fallbackName: string) => M;
}

export function SetupView<M>(
  h: Html.H<M>,
  args: {
    readonly info: HostInfo;
    readonly busy: HostBusy;
    readonly sound: boolean;
    readonly roundLimit: RoundLimit;
    readonly folderPath: string;
    readonly importFeedback: ImportFeedback | null;
    readonly actions: HostViewActions<M>;
  },
) {
  const { info, busy, sound, roundLimit, folderPath, importFeedback, actions } =
    args;
  const isBusy = busy !== "idle";
  const tracks = info.tracks;
  const artistCount = new Set(tracks.map((track) => track.artist)).size;
  const canPlay = artistCount >= 2;

  return h.div.class("workspace-grid workspace-setup").children(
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
              loading: busy === "round",
              disabled: isBusy,
              onClick: actions.onConfigure("solo"),
              children: "Play solo",
            }),
            Button(h, {
              variant: "tertiary",
              leadingIcon: "users",
              disabled: isBusy,
              onClick: actions.onConfigure("group"),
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
                      h.strong.children(tracks.length.toLocaleString()),
                      h.span.children("Tracks"),
                    ),
                    h.div.children(
                      h.strong.children(artistCount.toLocaleString()),
                      h.span.children("Artists"),
                    ),
                  ),
                info.nativeDialog
                  ? Button(h, {
                      variant: canPlay ? "secondary" : "primary",
                      leadingIcon: "folder-open",
                      className: "w-full",
                      loading: busy === "import",
                      disabled: isBusy,
                      onClick: actions.onImport({ asOneArtist: false }),
                      children: "Choose folders",
                    })
                  : h.form
                      .class("card-stack")
                      .on(
                        "submit",
                        actions.onImport({
                          path: folderPath,
                          asOneArtist: false,
                        }),
                        { preventDefault: true },
                      )
                      .children(
                        Field(h, [
                          FieldLabel(h, "folder-path", "Folder path"),
                          h.input
                            .id("folder-path")
                            .class(inputBaseClass)
                            .attrs({
                              name: "path",
                              required: "true",
                            })
                            .value(folderPath)
                            .on("input", ({ value }) =>
                              actions.onFolderPath(value),
                            ),
                        ]),
                        Button(h, {
                          type: "submit",
                          variant: canPlay ? "secondary" : "primary",
                          loading: busy === "import",
                          disabled: isBusy,
                          children: "Add folder",
                        }),
                      ),
                importFeedback &&
                  Notice(h, {
                    status: importFeedback.status,
                    children: importFeedback.message,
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
                  onClick: actions.onOpenTracksModal,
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
                  value: String(roundLimit),
                  disabled: isBusy,
                  description:
                    canPlay && tracks.length < roundLimit
                      ? `Your library has enough tracks for ${tracks.length} rounds.`
                      : undefined,
                  items: [5, 10, 20].map((count) => ({
                    value: String(count),
                    label: `${count} rounds`,
                  })),
                  onChange: (value) => {
                    const parsed = Number(value);
                    const nextLimit: RoundLimit =
                      parsed === 10 || parsed === 20 ? parsed : 5;
                    return actions.onRoundLimit(nextLimit);
                  },
                }),
                SwitchControl(h, {
                  id: "interface-sounds",
                  label: "Interface sounds",
                  checked: sound,
                  onToggle: actions.onToggleSound,
                }),
              ],
              { className: "card-stack" },
            ),
          ],
        }),
      ),
  );
}

export function LobbyCardView<M>(
  h: Html.H<M>,
  args: {
    readonly mode: GameMode;
    readonly info: HostInfo;
    readonly room: RoomState;
    readonly address: string;
    readonly busy: HostBusy;
    readonly connected: boolean;
    readonly error: string;
    readonly actions: HostViewActions<M>;
  },
) {
  const { mode, info, room, address, busy, connected, error, actions } = args;
  const isBusy = busy !== "idle";
  const onlineCount = room.connected.length;

  if (mode === "solo") {
    return Card(h, {
      children:
        busy === "round"
          ? CardContent(h, "Loading excerpt…", { attrs: { role: "status" } })
          : CardContent(
              h,
              Button(h, {
                leadingIcon: "play",
                disabled: isBusy || !connected,
                onClick: actions.onStartRound,
                children: error ? "Try again" : "Start round",
              }),
            ),
    });
  }

  return Card(h, {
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
        address
          ? h.div.class("invite-layout").children(
              h.div
                .class("qr-code")
                .children(
                  QrCode(h, {
                    value: address,
                    size: 152,
                    margin: 2,
                    title: "Scan to join this game",
                  }),
                ),
              h.div.class("card-stack min-w-0").children(
                InputCopy(h, {
                  props: {
                    value: address,
                    label: "Invite link",
                  },
                }),
                info.joinUrls.length > 1 &&
                  OptionField(h, {
                    id: "network",
                    label: "Network address",
                    value: address,
                    items: info.joinUrls.map((url) => ({
                      value: url,
                      label: new URL(url).host,
                    })),
                    onChange: actions.onAddress,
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
                  onClick: actions.onRefresh,
                  children: "Refresh",
                }),
              ],
            }),
      ),
      CardFooter(
        h,
        Button(h, {
          leadingIcon: "play",
          loading: busy === "round",
          disabled: isBusy || !connected || !onlineCount,
          onClick: actions.onStartRound,
          children: busy === "round" ? "Loading excerpt" : "Start round",
        }),
      ),
    ],
  });
}

export function RoundCardView<M>(
  h: Html.H<M>,
  args: {
    readonly mode: GameMode;
    readonly room: RoomState;
    readonly connected: boolean;
    readonly offset: number;
    readonly locked: string;
    readonly busy: HostBusy;
    readonly nextRoundMount: Mount.Issued<Component.Noop, never, HTMLButtonElement>;
    readonly actions: HostViewActions<M>;
  },
) {
  const { mode, room, connected, offset, locked, busy, nextRoundMount, actions } =
    args;
  const active = room.phase === "playing";
  const isBusy = busy !== "idle";
  const onlineCount = room.connected.length;
  const nextRoundDisabled =
    isBusy || !connected || (mode === "group" && !onlineCount);

  return Card(h, {
    children: [
      CardContent(
        h,
        RoundPanel(h, {
          props: {
            room,
            playerId: mode === "solo" ? SOLO_ID : undefined,
            connected,
            offset,
            locked,
          },
          onEmit: {
            Answered: ({ option }) => actions.onAnswer(option),
          },
        }),
        {
          className: mode === "solo" ? "px-5 pt-5 sm:px-7 sm:pt-7" : undefined,
        },
      ),
      room.complete && mode === "solo"
        ? CardFooter(
            h,
            Button(h, {
              disabled: isBusy,
              onClick: actions.onReset,
              children: "New game",
            }),
            "justify-end px-5 pt-5 sm:px-7",
          )
        : (!active && !room.complete) || (active && mode === "group")
          ? CardFooter(
              h,
              active
                ? Button(h, {
                    variant: "tertiary",
                    disabled: isBusy,
                    onClick: actions.onEndRound,
                    children: "Reveal artist",
                  })
                : Button(h, {
                    leadingIcon: "play",
                    loading: busy === "round",
                    disabled: nextRoundDisabled,
                    attrs: { "aria-keyshortcuts": "Enter" },
                    onClick: actions.onStartRound,
                    children: busy === "round" ? "Loading excerpt" : "Next round",
                  }).onMount(nextRoundMount),
              mode === "solo" ? "justify-end px-5 pt-5 sm:px-7" : undefined,
            )
          : null,
    ],
  });
}

export function GroupSidebarView<M>(
  h: Html.H<M>,
  args: {
    readonly room: RoomState;
    readonly busy: HostBusy;
    readonly renameDrafts: Readonly<Record<string, string>>;
    readonly actions: HostViewActions<M>;
  },
) {
  const { room, busy, renameDrafts, actions } = args;
  const isBusy = busy !== "idle";

  return Card(h, {
    children: [
      CardHeader(h, [
        h.div.class("card-line").children(
          CardTitle(h, room.complete ? "Final scores" : "Players"),
          Badge(h, { color: "gray", children: String(room.players.length) }),
        ),
        room.players.length === 0 &&
          CardDescription(h, "Players appear here as they join."),
      ]),
      room.players.length > 0 &&
        CardContent(
          h,
          room.phase === "lobby"
            ? h.ul.class("card-stack").children(
                room.players.map((player) => {
                  const draft = renameDrafts[player.id] ?? player.name;
                  return h.li.key(player.id).children(
                    h.form
                      .class("inline-form")
                      .on(
                        "submit",
                        actions.onRenameSubmit(player.id, player.name),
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
                            actions.onRenameDraft(player.id, value),
                          ),
                        Button(h, {
                          variant: "ghost",
                          type: "submit",
                          disabled: isBusy,
                          children: "Save",
                        }),
                      ),
                  );
                }),
              )
            : Standings(h, { room }),
        ),
    ],
  });
}

export function TracksModalView<M>(
  h: Html.H<M>,
  args: {
    readonly info: HostInfo;
    readonly busy: HostBusy;
    readonly actions: HostViewActions<M>;
  },
) {
  const { info, busy, actions } = args;
  const isBusy = busy !== "idle";
  const tracks = info.tracks;
  const artistCount = new Set(tracks.map((track) => track.artist)).size;

  return Modal(h, {
    title: "Music library",
    description: `${tracks.length} tracks from ${artistCount} artists`,
    size: "lg",
    onClose: actions.onCloseModals,
    children: [
      info.nativeDialog &&
        h.div.children(
          Button(h, {
            variant: "secondary",
            leadingIcon: "folder-open",
            disabled: isBusy,
            onClick: actions.onImport({ asOneArtist: true }),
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
                TableHead(h, h.span.class("sr-only").children("Actions")),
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
                      h.div.class("text-foreground").children(track.title),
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
                      disabled: isBusy,
                      attrs: {
                        "aria-label": `Remove ${track.title}, ${track.artist}, ${track.format}`,
                      },
                      onClick: actions.onRemoveTrack(track.id),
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
  });
}

export function ResetModalView<M>(
  h: Html.H<M>,
  args: {
    readonly busy: HostBusy;
    readonly actions: HostViewActions<M>;
  },
) {
  const { busy, actions } = args;
  return Modal(h, {
    title: "End this game?",
    description: "The room will close and the current scores will be cleared.",
    onClose: actions.onCloseModals,
    children: null,
    footer: [
      Button(h, {
        variant: "secondary",
        onClick: actions.onCloseModals,
        children: "Keep playing",
      }),
      Button(h, {
        variant: "destructive",
        loading: busy === "reset",
        onClick: actions.onReset,
        children: "End game",
      }),
    ],
  });
}
