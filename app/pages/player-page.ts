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

const PlayerModel = Schema.Struct({
  name: Schema.String,
  session: Schema.NullOr(JoinResponse),
  joining: Schema.Boolean,
  error: Schema.String,
  room: Schema.NullOr(RoomState),
  connected: Schema.Boolean,
  closed: Schema.Boolean,
  roomError: Schema.String,
  locked: Schema.String,
  lastRoundId: Schema.String,
  offset: Schema.Number,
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
  model: PlayerModel,
  message: PlayerMessage,
}).make({
  init: ($) => {
    const initial = {
      name: "",
      session: null,
      joining: false,
      error: "",
      room: null,
      connected: false,
      closed: false,
      roomError: "",
      locked: "",
      lastRoundId: "",
      offset: 0,
    };
    return $.props.invite
      ? $.set(initial).run(
          ReadPlayerTokenCommand.make({ invite: $.props.invite }).pipe(
            Command.map((token) => PlayerMessage.RestoredToken({ token })),
          ),
        )
      : initial;
  },
  update: {
    RestoredToken: ($, { token }) => {
      if (!token || !$.props.invite) return $.model;
      return $.evolve({ joining: true, error: "" }).run(
        issueJoin({ invite: $.props.invite, name: "", token }),
      );
    },
    ChangedName: ($, { name }) => $.evolve({ name }),
    SubmittedJoin: ($) => {
      if (!$.props.invite || $.model.joining) return $.model;
      const trimmed = $.model.name.trim();
      if (!trimmed) return $.model;
      return $.evolve({ joining: true, error: "" }).run(
        issueJoin({ invite: $.props.invite, name: trimmed }),
      );
    },
    JoinSucceeded: ($, { session }) =>
      $.evolve({
        session,
        joining: false,
        error: "",
        closed: false,
        room: null,
        locked: "",
        lastRoundId: "",
      }),
    JoinFailed: ($, { error }) => $.evolve({ joining: false, error }),
    RoomReceived: ($, { event }) => {
      switch (event._tag) {
        case "Connected":
          return $.evolve({ connected: true, roomError: "" });
        case "Disconnected":
          return $.evolve({ connected: false });
        case "Closed":
          return $.evolve({ connected: false, closed: true });
        case "StateReceived": {
          const nextRoundId = event.state.round?.id ?? "";
          const roundChanged = nextRoundId !== $.model.lastRoundId;
          return $.evolve({
            room: event.state,
            offset: event.offset,
            lastRoundId: nextRoundId,
            locked: roundChanged ? "" : $.model.locked,
          });
        }
        case "AnswerLocked":
          return $.evolve({ locked: event.option });
        case "RoomError":
          return $.evolve({ roomError: event.error });
        case "ClockSynced":
          return $.evolve({ offset: event.offset });
      }
    },
    Answered: ($, { option }) => {
      const session = $.model.session;
      if (!session) return $.model;
      return $.run(
        SendAnswer.make({
          query: `player=${session.token}`,
          roundId: $.model.room?.round?.id,
          option,
        }),
      );
    },
  },
  subscriptions: ({ model }) =>
    model.session
      ? [
          roomSubscription(`player=${model.session.token}`, (event) =>
            PlayerMessage.RoomReceived({ event }),
          ),
        ]
      : [],
  view: (h, model) => {
    const invite = h.props.invite;
    const me = model.room?.players.find((player) => player.id === model.session?.id);
    const playing = model.room?.phase === "playing";
    const errorMessage = model.error || model.roomError;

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
            endsAt: model.room?.endsAt ?? 0,
            offset: model.offset,
          }),
        ),
      h.div.class("player-frame card-stack").children(
        errorMessage ? Notice(h, { status: "error", children: errorMessage }) : null,
        model.closed
          ? Card(h, {
              children: CardHeader(h, [
                CardTitle(h, "The room has closed"),
                CardDescription(
                  h,
                  "Scan the host’s new QR code to join another game.",
                ),
              ]),
            })
          : !model.session
            ? [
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
                  children: invite
                    ? CardContent(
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
                                .value(model.name)
                                .disabled(model.joining)
                                .on("input", ({ value }) =>
                                  PlayerMessage.ChangedName({ name: value }),
                                ),
                            ]),
                            Button(h, {
                              type: "submit",
                              trailingIcon: "arrow-right",
                              loading: model.joining,
                              className: "min-h-11",
                              children: "Join game",
                            }),
                          ),
                      )
                    : CardHeader(
                        h,
                        CardDescription(
                          h,
                          "Scan the QR code on the host’s screen to join.",
                        ),
                      ),
                }),
              ]
            : [
                !model.connected &&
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
                !model.room || model.room.phase === "lobby"
                  ? Sleeve(h, {
                      compact: true,
                      children: [
                        h.h1
                          .class("sleeve-title")
                          .children(model.connected ? "You’re in." : "Joining…"),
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
                            room: model.room,
                            playerId: model.session.id,
                            connected: model.connected,
                            offset: model.offset,
                            locked: model.locked,
                          },
                          onEmit: {
                            Answered: ({ option }) =>
                              PlayerMessage.Answered({ option }),
                          },
                        }),
                      ),
                    }),
                model.room &&
                  Card(h, {
                    children: [
                      CardHeader(
                        h,
                        CardTitle(
                          h,
                          model.room.complete ? "Final scores" : "Scoreboard",
                        ),
                      ),
                      CardContent(
                        h,
                        Standings(h, {
                          room: model.room,
                          playerId: model.session.id,
                        }),
                      ),
                    ],
                  }),
              ],
      ),
    );
  },
});
