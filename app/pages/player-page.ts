import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { JoinResponse, RoomState } from "../../src/shared/protocol";
import { RoundPanel, Sleeve, Standings } from "../components/game-ui";
import {
  formatClientError,
  JoinRoomCommand,
  ReadPlayerTokenCommand,
} from "../host-service";
import { ParticleOrbMount } from "../orb/particle-orb";
import { RoomEvent, roomSubscription, SendAnswer } from "../room-client";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  inputBaseClass,
  Notice,
} from "../ui/primitives";

export const PlayerMessage = UiSchema.TaggedEnum({
  RestoredToken: { token: Schema.NullOr(Schema.String) },
  ChangedName: { name: Schema.String },
  SubmittedJoin: {},
  JoinSucceeded: { session: JoinResponse },
  JoinFailed: { error: Schema.String },
  RoomReceived: { event: RoomEvent },
  Answered: { option: Schema.String },
});

const PlayerStage = UiSchema.TaggedEnum({
  NoInvite: {},
  Joining: {
    name: Schema.String,
    submitting: Schema.Boolean,
    error: Schema.String,
  },
  InRoom: {
    session: JoinResponse,
    room: Schema.NullOr(RoomState),
    connected: Schema.Boolean,
    roomError: Schema.String,
    locked: Schema.String,
    lastRoundId: Schema.String,
    offset: Schema.Number,
  },
  Closed: {},
});

function issueJoin(args: {
  readonly invite: string;
  readonly name: string;
  readonly token?: string | undefined;
}) {
  return JoinRoomCommand.make(args).pipe(
    Command.match({
      onSuccess: (session) => PlayerMessage.JoinSucceeded({ session }),
      onFailure: (error) =>
        PlayerMessage.JoinFailed({ error: formatClientError(error) }),
    }),
  );
}

export const PlayerPage = Html.component({
  name: "PlayerPage",
  props: Schema.Struct({
    invite: Schema.String,
  }),
  model: PlayerStage,
  message: PlayerMessage,
}).make({
  init: ($) => {
    if (!$.props.invite) {
      return PlayerStage.NoInvite();
    }
    return $.set(
      PlayerStage.Joining({ name: "", submitting: false, error: "" }),
    ).run(
      ReadPlayerTokenCommand.make({ invite: $.props.invite }).pipe(
        Command.map((token) => PlayerMessage.RestoredToken({ token })),
      ),
    );
  },
  update: {
    RestoredToken: ($, { token }) => {
      if ($.model._tag !== "Joining" || !token || !$.props.invite) {
        return $.model;
      }
      return $.set(
        PlayerStage.Joining({
          name: $.model.name,
          submitting: true,
          error: "",
        }),
      ).run(issueJoin({ invite: $.props.invite, name: "", token }));
    },

    ChangedName: ($, { name }) => {
      if ($.model._tag !== "Joining") return $.model;
      return PlayerStage.Joining({ ...$.model, name });
    },

    SubmittedJoin: ($) => {
      if ($.model._tag !== "Joining" || $.model.submitting || !$.props.invite) {
        return $.model;
      }
      const trimmed = $.model.name.trim();
      if (!trimmed) return $.model;
      return $.set(
        PlayerStage.Joining({
          name: $.model.name,
          submitting: true,
          error: "",
        }),
      ).run(issueJoin({ invite: $.props.invite, name: trimmed }));
    },

    JoinSucceeded: (_, { session }) =>
      PlayerStage.InRoom({
        session,
        room: null,
        connected: false,
        roomError: "",
        locked: "",
        lastRoundId: "",
        offset: 0,
      }),

    JoinFailed: ($, { error }) => {
      if ($.model._tag !== "Joining") return $.model;
      return PlayerStage.Joining({
        name: $.model.name,
        submitting: false,
        error,
      });
    },

    RoomReceived: ($, { event }) => {
      if ($.model._tag !== "InRoom") return $.model;
      switch (event._tag) {
        case "Connected":
          return PlayerStage.InRoom({
            ...$.model,
            connected: true,
            roomError: "",
          });
        case "Disconnected":
          return PlayerStage.InRoom({ ...$.model, connected: false });
        case "Closed":
          return PlayerStage.Closed();
        case "StateReceived": {
          const nextRoundId = event.state.round?.id ?? "";
          const roundChanged = nextRoundId !== $.model.lastRoundId;
          return PlayerStage.InRoom({
            ...$.model,
            room: event.state,
            offset: event.offset,
            lastRoundId: nextRoundId,
            locked: roundChanged ? "" : $.model.locked,
          });
        }
        case "AnswerLocked":
          return PlayerStage.InRoom({ ...$.model, locked: event.option });
        case "RoomError":
          return PlayerStage.InRoom({ ...$.model, roomError: event.error });
        case "ClockSynced":
          return PlayerStage.InRoom({ ...$.model, offset: event.offset });
      }
    },

    Answered: ($, { option }) => {
      if ($.model._tag !== "InRoom") return $.model;
      return $.run(
        SendAnswer.make({
          query: `player=${$.model.session.token}`,
          roundId: $.model.room?.round?.id,
          option,
        }),
      );
    },
  },
  subscriptions: ({ model }) =>
    model._tag === "InRoom"
      ? [
          roomSubscription(`player=${model.session.token}`, (event) =>
            PlayerMessage.RoomReceived({ event }),
          ),
        ]
      : [],
  view: (h, model) => {
    const playing =
      model._tag === "InRoom" && model.room?.phase === "playing";
    const endsAt = model._tag === "InRoom" ? (model.room?.endsAt ?? 0) : 0;
    const offset = model._tag === "InRoom" ? model.offset : 0;

    return h.main.class("player-app").children(
      // No music plays here, so the orb follows only the round's clock.
      h.div
        .class("round-orb")
        .attrs({
          "aria-hidden": "true",
          "data-playing": playing ? "" : undefined,
        })
        .onMount(
          ParticleOrbMount({
            playing,
            endsAt,
            offset,
          }),
        ),
      h.div.class("player-frame card-stack").children(
        PlayerStage.match(model, {
          NoInvite: () => [
            Sleeve(h, {
              compact: true,
              children: [
                h.h1.class("sleeve-title").children("Join the room."),
                h.p
                  .class("sleeve-description")
                  .children("Listen on the host’s speakers. Guess here."),
              ],
            }),
            Card(h, {
              children: CardHeader(
                h,
                CardDescription(
                  h,
                  "Scan the QR code on the host’s screen to join.",
                ),
              ),
            }),
          ],

          Joining: ({ name, submitting, error }) => [
            error ? Notice(h, { status: "error", children: error }) : null,
            Sleeve(h, {
              compact: true,
              children: [
                h.h1.class("sleeve-title").children("Join the room."),
                h.p
                  .class("sleeve-description")
                  .children("Listen on the host’s speakers. Guess here."),
              ],
            }),
            Card(h, {
              children: CardContent(
                h,
                h.form
                  .class("card-stack")
                  .on("submit", PlayerMessage.SubmittedJoin(), {
                    preventDefault: true,
                  })
                  .children(
                    Field(h, [
                      FieldLabel(h, "name", "Your name"),
                      h.input
                        .id("name")
                        .class(`${inputBaseClass} min-h-11 text-[16px]`)
                        .attrs({
                          name: "name",
                          autocomplete: "nickname",
                          maxlength: "32",
                          required: "true",
                        })
                        .value(name)
                        .disabled(submitting)
                        .on("input", ({ value }) =>
                          PlayerMessage.ChangedName({ name: value }),
                        ),
                    ]),
                    Button(h, {
                      type: "submit",
                      trailingIcon: "arrow-right",
                      loading: submitting,
                      className: "min-h-11",
                      children: "Join game",
                    }),
                  ),
              ),
            }),
          ],

          InRoom: ({ session, room, connected, roomError, locked, offset }) => {
            const me = room?.players.find((player) => player.id === session.id);
            return [
              roomError
                ? Notice(h, { status: "error", children: roomError })
                : null,
              !connected &&
                Notice(h, {
                  children:
                    "Reconnecting. If the host started a new game, scan the new QR code.",
                }),
              me &&
                h.div.class("player-score").children(
                  h.span.class("min-w-0 wrap-anywhere").children(me.name),
                  Badge(h, {
                    color: "accent",
                    className: "shrink-0 tabular-nums",
                    children: `${me.score.toLocaleString()} pts`,
                  }),
                ),
              !room || room.phase === "lobby"
                ? Sleeve(h, {
                    compact: true,
                    children: [
                      h.h1
                        .class("sleeve-title")
                        .children(connected ? "You’re in." : "Joining…"),
                      h.p
                        .class("sleeve-description")
                        .children(
                          "Your choices will appear when the host starts the music.",
                        ),
                    ],
                  })
                : Card(h, {
                    children: CardContent(
                      h,
                      RoundPanel(h, {
                        props: {
                          room,
                          playerId: session.id,
                          connected,
                          offset,
                          locked,
                        },
                        onEmit: {
                          Answered: ({ option }) =>
                            PlayerMessage.Answered({ option }),
                        },
                      }),
                    ),
                  }),
              room &&
                Card(h, {
                  children: [
                    CardHeader(
                      h,
                      CardTitle(
                        h,
                        room.complete ? "Final scores" : "Scoreboard",
                      ),
                    ),
                    CardContent(
                      h,
                      Standings(h, {
                        room,
                        playerId: session.id,
                      }),
                    ),
                  ],
                }),
            ];
          },

          Closed: () =>
            Card(h, {
              children: CardHeader(h, [
                CardTitle(h, "The room has closed"),
                CardDescription(
                  h,
                  "Scan the host’s new QR code to join another game.",
                ),
              ]),
            }),
        }),
      ),
    );
  },
});
