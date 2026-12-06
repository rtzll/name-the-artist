import { Clock, Effect, Schema, Stream } from "effect";
import { Command, Subscription, UiSchema, type View } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { ROUND_MS } from "../../src/shared/game";
import { RoomState } from "../../src/shared/protocol";
import { CopyTextCommand } from "../host-service";
import { Icon } from "../ui/icons";
import {
  Badge,
  Button,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/primitives";

export function Sleeve<M, C extends View.Input<M, any>>(
  h: Html.H<M>,
  options: {
    readonly compact?: boolean;
    readonly children: C;
  },
) {
  return Card(h, {
    className: options.compact
      ? "sleeve sleeve-compact grid p-0 min-h-[204px]"
      : "sleeve grid p-0 min-h-[330px] md:min-h-[416px]",
    children: [
      h.div
        .class("sleeve-art")
        .attr("aria-hidden", "true")
        .children(
          h.div.class("orb-seat").attr("data-orb-anchor", ""),
          h.div.class("record").children(h.div.class("record-label")),
        ),
      CardContent(h, options.children, {
        className: "sleeve-copy p-[clamp(20px,4vw,34px)]",
      }),
    ],
  });
}

// ---------------------------------------------------------------------------
// RoundClock (Effect Clock + Stream.tick driven)
// ---------------------------------------------------------------------------

const ClockMessage = UiSchema.TaggedEnum({
  Ticked: { now: Schema.Number },
});

function computeRemaining(endsAt: number, offset: number, now: number): number {
  return Math.max(0, Math.min(ROUND_MS, endsAt - now - offset));
}

export const RoundClock = Html.component({
  name: "RoundClock",
  props: Schema.Struct({
    endsAt: Schema.Number,
    offset: Schema.Number,
  }),
  model: Schema.Struct({
    remaining: Schema.Number,
  }),
  message: ClockMessage,
}).make({
  init: ($) => ({
    remaining: computeRemaining($.props.endsAt, $.props.offset, Date.now()),
  }),
  update: {
    Ticked: ($, { now }) =>
      $.evolve({
        remaining: computeRemaining($.props.endsAt, $.props.offset, now),
      }),
  },
  subscriptions: ({ props }) => [
    Subscription.make("round-clock", [props.endsAt, props.offset], () =>
      Stream.concat(
        Stream.fromEffect(Clock.currentTimeMillis),
        Stream.tick("100 millis").pipe(Stream.mapEffect(() => Clock.currentTimeMillis)),
      ).pipe(Stream.map((now) => ClockMessage.Ticked({ now }))),
    ),
  ],
  view: (h, model) =>
    h.div.class("round-clock").children(
      Icon(h, "headphones", { size: 16 }),
      h.progress.attrs({
        "aria-label": "Time remaining",
        max: String(ROUND_MS),
        value: String(model.remaining),
      }),
      h.span.class("tabular-nums").children(`${Math.ceil(model.remaining / 1000)}s`),
    ),
});

// ---------------------------------------------------------------------------
// RoundPanel (listening options + 1–4 keyboard shortcuts + reveal verdict)
// ---------------------------------------------------------------------------

const RoundPanelMessage = UiSchema.TaggedEnum({
  ChoseOption: { option: Schema.String },
});

const RoundPanelEvents = UiSchema.TaggedEnum({
  Answered: { option: Schema.String },
});

export const RoundPanel = Html.component({
  name: "RoundPanel",
  props: Schema.Struct({
    room: RoomState,
    playerId: Schema.optional(Schema.String),
    connected: Schema.Boolean,
    offset: Schema.Number,
    locked: Schema.String,
  }),
  model: Schema.Struct({}),
  message: RoundPanelMessage,
  events: RoundPanelEvents,
}).make({
  init: () => ({}),
  update: {
    ChoseOption: ($, { option }) => $.emit(RoundPanelEvents.Answered({ option })),
  },
  subscriptions: ({ props }) => {
    const player = props.room.players.find((entry) => entry.id === props.playerId);
    const options = props.room.round?.options;
    const canAnswer =
      props.room.phase === "playing" &&
      props.connected &&
      player !== undefined &&
      !player.answered &&
      !props.locked;

    if (!canAnswer || !options || options.length === 0) return [];

    return [
      HtmlSubscription.shortcuts(
        options.slice(0, 4).map((option, index) => ({
          key: String(index + 1),
          shift: false,
          message: RoundPanelMessage.ChoseOption({ option }),
        })),
      ),
    ];
  },
  view: (h) => {
    const { room, playerId, connected, offset, locked } = h.props;
    const player = room.players.find((entry) => entry.id === playerId);
    const options = room.round?.options ?? [];
    const canAnswer =
      room.phase === "playing" &&
      connected &&
      player !== undefined &&
      !player.answered &&
      !locked;
    const roundLabel = `Round ${room.roundNumber} of ${room.roundLimit}`;

    if (room.phase === "playing") {
      return h.div
        .key(room.round?.id ?? "playing")
        .class("round-panel")
        .children(
          h.div.class("card-line").children(
            Badge(h, { color: "gray", children: roundLabel }),
            Badge(h, { color: "accent", variant: "dot", children: "Listening" }),
          ),
          h.h2.class("display-title").children("Who’s playing?"),
          RoundClock(h, {
            props: { endsAt: room.endsAt, offset },
          }),
          player
            ? [
                h.p
                  .class("muted-copy")
                  .attr("role", "status")
                  .children(
                    player.answered ? "Answer locked" : "Choose the artist you hear.",
                  ),
                h.div.class("answer-grid").children(
                  options.map((option, index) => {
                    const chosen = locked === option;
                    return Button(h, {
                      key: option,
                      variant: chosen ? "secondary" : "tertiary",
                      className:
                        "answer h-auto min-h-12 w-full py-2.5 text-start whitespace-normal",
                      active: chosen,
                      disabled: !canAnswer,
                      attrs: {
                        "data-chosen": chosen ? "true" : undefined,
                        "aria-keyshortcuts": String(index + 1),
                      },
                      onClick: RoundPanelMessage.ChoseOption({ option }),
                      children: h.span.class("answer-label").children(
                        h.kbd
                          .class("answer-number")
                          .attr("aria-hidden", "true")
                          .children(String(index + 1)),
                        h.span.class("min-w-0 wrap-anywhere").children(option),
                        chosen ? Icon(h, "check", { size: 16 }) : null,
                      ),
                    });
                  }),
                ),
              ]
            : h.p
                .class("muted-copy")
                .attr("role", "status")
                .children(
                  `${room.players.filter((entry) => entry.answered).length} of ${room.players.length} players answered`,
                ),
        );
    }

    if (!room.reveal) {
      return h.div.class("reveal-panel");
    }

    const result = playerId ? room.reveal.answers[playerId] : undefined;
    const points = result?.points ?? 0;
    const verdict = points
      ? "Correct"
      : result
        ? "Incorrect"
        : room.mode === "solo"
          ? "Time’s up"
          : "No answer";

    return h.div.class("reveal-panel").children(
      h.p.class("text-caption text-muted-foreground").children(roundLabel),
      h.div.class("grid gap-1").children(
        h.h2.class("reveal-artist wrap-anywhere").children(room.reveal.artist),
        h.p.class("muted-copy wrap-anywhere").children(room.reveal.title),
      ),
      player &&
        h.div.class("result-line").children(
          h.div.class("grid min-w-0 gap-0.5").children(
            h.p.class("result-verdict").children(verdict),
            result &&
              h.p
                .class("muted-copy wrap-anywhere")
                .children(
                  points
                    ? `Answered in ${(result.elapsedMs / 1000).toFixed(1)}s`
                    : `You chose ${result.option}`,
                ),
          ),
          h.p
            .class("text-muted-foreground tabular-nums")
            .children(`${points > 0 ? "+" : ""}${points.toLocaleString()} pts`),
        ),
    );
  },
});

// ---------------------------------------------------------------------------
// Standings table
// ---------------------------------------------------------------------------

export function Standings<M>(
  h: Html.H<M>,
  options: {
    readonly room: RoomState;
    readonly playerId?: string | undefined;
  },
) {
  const players = [...options.room.players].sort((a, b) => b.score - a.score);
  return Table(h, {
    ariaLabel: "Scoreboard",
    children: [
      TableHeader(
        h,
        TableRow(h, {
          header: true,
          children: [
            TableHead(h, "Rank"),
            TableHead(h, "Player"),
            TableHead(h, "Points"),
          ],
        }),
        "sr-only",
      ),
      TableBody(
        h,
        players.map((player, index) =>
          TableRow(h, {
            key: player.id,
            children: [
              TableCell(
                h,
                index > 0 && players[index - 1].score === player.score
                  ? "–"
                  : String(index + 1),
                "w-8 text-muted-foreground tabular-nums",
              ),
              TableCell(
                h,
                [
                  player.name,
                  options.playerId === player.id && player.name !== "You"
                    ? h.span.class("text-muted-foreground").children(" (you)")
                    : null,
                ],
                "wrap-anywhere text-foreground",
              ),
              TableCell(
                h,
                `${player.score.toLocaleString()} pts`,
                "text-right tabular-nums whitespace-nowrap",
              ),
            ],
          }),
        ),
      ),
    ],
  });
}

// ---------------------------------------------------------------------------
// InputCopy (one-click invite link copy with 2s switchable reset timer)
// ---------------------------------------------------------------------------

const InputCopyStatus = Schema.Literals(["idle", "copied", "error"]);

const InputCopyMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  FinishedCopy: { ok: Schema.Boolean },
  ResetStatus: {},
});

const ResetCopyLater = Command.make("InputCopy/ResetLater", { mode: "switch" }, () =>
  Effect.sleep("2 seconds").pipe(Effect.as(InputCopyMessage.ResetStatus())),
);

export const InputCopy = Html.component({
  name: "InputCopy",
  props: Schema.Struct({
    value: Schema.String,
    label: Schema.optional(Schema.String),
  }),
  model: Schema.Struct({
    status: InputCopyStatus,
  }),
  message: InputCopyMessage,
}).make({
  init: () => ({ status: "idle" as const }),
  update: {
    ClickedCopy: ($) =>
      $.run(
        CopyTextCommand.make({ value: $.props.value }).pipe(
          Command.map((ok) => InputCopyMessage.FinishedCopy({ ok })),
        ),
      ),
    FinishedCopy: ($, { ok }) =>
      $.evolve({ status: ok ? "copied" : "error" }).run(ResetCopyLater.make()),
    ResetStatus: ($) => $.evolve({ status: "idle" }),
  },
  view: (h, model) => {
    const label = h.props.label;
    const statusLabel =
      model.status === "copied"
        ? "Copied"
        : model.status === "error"
          ? "Failed"
          : "Copy";

    return h.div.class("flex flex-col gap-0.5").children(
      label &&
        h.span
          .class(
            "text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] text-muted-foreground",
          )
          .children(label),
      h.button
        .attrs({
          type: "button",
          "aria-label":
            model.status === "copied"
              ? "Copied"
              : model.status === "error"
                ? "Copy failed"
                : label
                  ? `Copy ${label}`
                  : "Copy to clipboard",
        })
        .class(
          "group flex w-full cursor-pointer items-center rounded-lg outline-none transition-colors duration-80 focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]",
        )
        .on("click", InputCopyMessage.ClickedCopy())
        .children(
          h.span
            .class(
              "flex-1 min-w-0 py-2 text-left font-mono text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] text-foreground select-none truncate",
            )
            .children(
              h.mark
                .class(
                  "bg-transparent text-foreground transition-colors duration-80 group-hover:bg-[color-mix(in_oklab,var(--fluid-accent,#6B97FF)_20%,transparent)]",
                )
                .children(h.props.value),
            ),
          h.span
            .class(
              "shrink-0 flex items-center gap-1.5 px-1.5 py-2 text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] transition-colors duration-80",
              model.status === "error"
                ? "text-destructive"
                : "text-muted-foreground group-hover:text-foreground",
            )
            .children(
              Icon(
                h,
                model.status === "copied"
                  ? "check"
                  : model.status === "error"
                    ? "x"
                    : "copy",
                { size: 14 },
              ),
              h.span.class("select-none inline-grid text-left").children(
                h.span
                  .class("col-start-1 row-start-1 invisible")
                  .attr("aria-hidden", "true")
                  .children("Copied"),
                h.span.class("col-start-1 row-start-1").children(statusLabel),
              ),
            ),
        ),
    );
  },
});
