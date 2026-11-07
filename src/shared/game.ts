import { createMachine, types } from "xstate";
export const ROUND_MS = 20_000;
export const SOLO_ID = "solo";
const CORRECT_ANSWER_POINTS = 800;
const MAX_SPEED_BONUS = 200;
export type GameMode = "solo" | "group";
export type Player = { id: string; name: string; score: number };
export type Round = {
  id: string;
  trackId: string;
  artist: string;
  title: string;
  options: string[];
};
export type Context = {
  mode: GameMode | null;
  roundLimit: number;
  played: string[];
  players: Record<string, Player>;
  round: Round | null;
  answers: Record<
    string,
    { option: string; points: number; elapsedMs: number }
  >;
  startedAt: number;
  endsAt: number;
  timedOut: boolean;
};
function emptyGame(): Context {
  return {
    mode: null,
    roundLimit: 0,
    played: [],
    players: {},
    round: null,
    answers: {},
    startedAt: 0,
    endsAt: 0,
    timedOut: false,
  };
}

export function makeGameMachine() {
  return createMachine({
    id: "room",
    initial: "lobby",
    schemas: {
      context: types<Context>(),
      events: {
        CONFIGURE: types<{ mode: GameMode; roundLimit: number }>(),
        JOIN: types<{ id: string; name: string }>(),
        RENAME: types<{ id: string; name: string }>(),
        START: types<{ round: Round; now: number }>(),
        ANSWER: types<{ id: string; option: string; now: number }>(),
        END: types<{}>(),
        RESET: types<{}>(),
      },
    },
    context: emptyGame(),
    on: {
      JOIN: ({ context, event }) => ({
        context: {
          players: {
            ...context.players,
            [event.id]: context.players[event.id] ?? {
              id: event.id,
              name: event.name,
              score: 0,
            },
          },
        },
      }),
      RENAME: ({ context, event }) =>
        context.players[event.id]
          ? {
              context: {
                players: {
                  ...context.players,
                  [event.id]: {
                    ...context.players[event.id],
                    name: event.name,
                  },
                },
              },
            }
          : undefined,
      RESET: () => ({ target: ".lobby", context: emptyGame() }),
      START: ({ context, event }) => {
        if (
          !context.mode ||
          context.played.length >= context.roundLimit ||
          context.played.includes(event.round.trackId)
        )
          return;
        return {
          target: ".playing",
          context: {
            round: event.round,
            played: [...context.played, event.round.trackId],
            answers: {},
            startedAt: event.now,
            endsAt: event.now + ROUND_MS,
            timedOut: false,
          },
        };
      },
    },
    states: {
      lobby: {
        on: {
          CONFIGURE: ({ context, event }) => {
            if (context.mode) return;
            const players: Record<string, Player> = {};
            if (event.mode === "solo")
              players[SOLO_ID] = { id: SOLO_ID, name: "You", score: 0 };
            return {
              context: {
                mode: event.mode,
                roundLimit: event.roundLimit,
                players,
              },
            };
          },
        },
      },
      playing: {
        after: {
          [ROUND_MS]: { target: "reveal", context: { timedOut: true } },
        },
        on: {
          START: () => undefined,
          ANSWER: ({ context, event }) => {
            if (
              !context.round ||
              !context.players[event.id] ||
              context.answers[event.id] ||
              event.now >= context.endsAt ||
              !context.round.options.includes(event.option)
            )
              return;
            const elapsedMs = Math.max(0, event.now - context.startedAt);
            const points =
              event.option === context.round.artist
                ? CORRECT_ANSWER_POINTS +
                  Math.round(MAX_SPEED_BONUS * (1 - elapsedMs / ROUND_MS))
                : 0;
            return {
              target: context.mode === "solo" ? "reveal" : undefined,
              context: {
                answers: {
                  ...context.answers,
                  [event.id]: { option: event.option, points, elapsedMs },
                },
                players: {
                  ...context.players,
                  [event.id]: {
                    ...context.players[event.id],
                    score: context.players[event.id].score + points,
                  },
                },
              },
            };
          },
          END: { target: "reveal" },
        },
      },
      reveal: {},
    },
  });
}
export function publicState(phase: string, context: Context) {
  return {
    phase,
    mode: context.mode,
    roundNumber: context.played.length,
    roundLimit: context.roundLimit,
    complete:
      phase === "reveal" && context.played.length === context.roundLimit,
    startedAt: context.startedAt,
    endsAt: context.endsAt,
    players: Object.values(context.players).map((p) => ({
      ...p,
      score:
        p.score -
        (phase === "playing" ? context.answers[p.id]?.points ?? 0 : 0),
      answered: !!context.answers[p.id],
    })),
    round: context.round
      ? { id: context.round.id, options: context.round.options }
      : null,
    reveal:
      phase === "reveal" && context.round
        ? {
            artist: context.round.artist,
            title: context.round.title,
            answers: context.answers,
            timedOut: context.timedOut,
          }
        : null,
  };
}
export type PublicState = ReturnType<typeof publicState>;
