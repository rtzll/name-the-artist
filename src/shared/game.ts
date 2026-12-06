import {
  Clock,
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  PubSub,
  Ref,
  Scope,
  Stream,
} from "effect";

import type {
  GameMode,
  GamePhase,
  Player,
  PublicState,
  Round,
  RoundAnswer,
} from "./protocol";

export type { GameMode, GamePhase, Player, PublicState, Round, RoundAnswer };

export const ROUND_MS = 20_000;
export const SOLO_ID = "solo";
const CORRECT_ANSWER_POINTS = 800;
const MAX_SPEED_BONUS = 200;

export interface GameContext {
  readonly mode: GameMode | null;
  readonly roundLimit: number;
  readonly played: readonly string[];
  readonly players: Readonly<Record<string, Player>>;
  readonly round: Round | null;
  readonly answers: Readonly<Record<string, RoundAnswer>>;
  readonly startedAt: number;
  readonly endsAt: number;
  readonly timedOut: boolean;
}

export interface GameSnapshot {
  readonly phase: GamePhase;
  readonly context: GameContext;
}

export function emptyGameContext(): GameContext {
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

export function initialGameSnapshot(): GameSnapshot {
  return {
    phase: "lobby",
    context: emptyGameContext(),
  };
}

export function configureGame(
  state: GameSnapshot,
  mode: GameMode,
  roundLimit: number,
): GameSnapshot {
  if (state.phase !== "lobby" || state.context.mode !== null) {
    return state;
  }
  const players: Record<string, Player> =
    mode === "solo" ? { [SOLO_ID]: { id: SOLO_ID, name: "You", score: 0 } } : {};
  return {
    phase: "lobby",
    context: {
      ...state.context,
      mode,
      roundLimit,
      players,
    },
  };
}

export function joinPlayer(
  state: GameSnapshot,
  id: string,
  name: string,
): GameSnapshot {
  return {
    ...state,
    context: {
      ...state.context,
      players: {
        ...state.context.players,
        [id]: state.context.players[id] ?? { id, name, score: 0 },
      },
    },
  };
}

export function renamePlayer(
  state: GameSnapshot,
  id: string,
  name: string,
): GameSnapshot {
  const existing = state.context.players[id];
  if (!existing) {
    return state;
  }
  return {
    ...state,
    context: {
      ...state.context,
      players: {
        ...state.context.players,
        [id]: { ...existing, name },
      },
    },
  };
}

export function startRound(
  state: GameSnapshot,
  round: Round,
  now: number,
): GameSnapshot {
  if (
    state.phase === "playing" ||
    !state.context.mode ||
    state.context.played.length >= state.context.roundLimit ||
    state.context.played.includes(round.trackId)
  ) {
    return state;
  }
  return {
    phase: "playing",
    context: {
      ...state.context,
      round,
      played: [...state.context.played, round.trackId],
      answers: {},
      startedAt: now,
      endsAt: now + ROUND_MS,
      timedOut: false,
    },
  };
}

export function submitAnswer(
  state: GameSnapshot,
  id: string,
  option: string,
  now: number,
): GameSnapshot {
  const { answers, endsAt, mode, players, round, startedAt } = state.context;
  const player = players[id];
  if (
    state.phase !== "playing" ||
    !round ||
    !player ||
    answers[id] ||
    now >= endsAt ||
    !round.options.includes(option)
  ) {
    return state;
  }
  const elapsedMs = Math.max(0, now - startedAt);
  const points =
    option === round.artist
      ? CORRECT_ANSWER_POINTS +
        Math.round(MAX_SPEED_BONUS * (1 - elapsedMs / ROUND_MS))
      : 0;
  return {
    phase: mode === "solo" ? "reveal" : "playing",
    context: {
      ...state.context,
      answers: {
        ...answers,
        [id]: { option, points, elapsedMs },
      },
      players: {
        ...players,
        [id]: { ...player, score: player.score + points },
      },
    },
  };
}

export function endRound(state: GameSnapshot): GameSnapshot {
  if (state.phase !== "playing") {
    return state;
  }
  return {
    phase: "reveal",
    context: state.context,
  };
}

export function timeoutRound(
  state: GameSnapshot,
  roundId: string,
): GameSnapshot {
  if (state.phase !== "playing" || state.context.round?.id !== roundId) {
    return state;
  }
  return {
    phase: "reveal",
    context: {
      ...state.context,
      timedOut: true,
    },
  };
}

export function resetGame(): GameSnapshot {
  return initialGameSnapshot();
}

export function publicState(phase: GamePhase, context: GameContext): PublicState {
  return {
    phase,
    mode: context.mode,
    roundNumber: context.played.length,
    roundLimit: context.roundLimit,
    complete:
      phase === "reveal" && context.played.length === context.roundLimit,
    startedAt: context.startedAt,
    endsAt: context.endsAt,
    players: Object.values(context.players).map((player) => ({
      ...player,
      score:
        player.score -
        (phase === "playing" ? (context.answers[player.id]?.points ?? 0) : 0),
      answered: Boolean(context.answers[player.id]),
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

export interface GameRoomApi {
  readonly snapshot: Effect.Effect<GameSnapshot>;
  readonly changes: Stream.Stream<GameSnapshot>;
  readonly configure: (
    mode: GameMode,
    roundLimit: number,
  ) => Effect.Effect<GameSnapshot>;
  readonly join: (id: string, name: string) => Effect.Effect<GameSnapshot>;
  readonly rename: (id: string, name: string) => Effect.Effect<GameSnapshot>;
  readonly start: (round: Round, now?: number) => Effect.Effect<GameSnapshot>;
  readonly answer: (
    id: string,
    option: string,
    now?: number,
  ) => Effect.Effect<GameSnapshot>;
  readonly end: Effect.Effect<GameSnapshot>;
  readonly reset: Effect.Effect<GameSnapshot>;
}

export function makeGameRoom(): Effect.Effect<GameRoomApi, never, Scope.Scope> {
  return Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const stateRef = yield* Ref.make<GameSnapshot>(initialGameSnapshot());
    const timerRef = yield* Ref.make<Fiber.Fiber<void> | null>(null);
    const changesPubSub = yield* PubSub.unbounded<GameSnapshot>();

    const cancelTimer = Ref.getAndSet(timerRef, null).pipe(
      Effect.flatMap((fiber) => (fiber ? Fiber.interrupt(fiber) : Effect.void)),
    );

    yield* Effect.addFinalizer(() =>
      cancelTimer.pipe(Effect.andThen(PubSub.shutdown(changesPubSub))),
    );

    const publishIfChanged = (
      previous: GameSnapshot,
      next: GameSnapshot,
    ): Effect.Effect<GameSnapshot> =>
      previous === next
        ? Effect.succeed(next)
        : PubSub.publish(changesPubSub, next).pipe(Effect.as(next));

    const update = (
      fn: (state: GameSnapshot) => GameSnapshot,
    ): Effect.Effect<GameSnapshot> =>
      Ref.modify(stateRef, (previous) => {
        const next = fn(previous);
        return [[previous, next] as const, next];
      }).pipe(
        Effect.flatMap(([previous, next]) => publishIfChanged(previous, next)),
      );

    const scheduleTimeout = (roundId: string) =>
      Effect.gen(function* () {
        yield* cancelTimer;
        const fiber = yield* Effect.sleep(Duration.millis(ROUND_MS)).pipe(
          Effect.andThen(update((state) => timeoutRound(state, roundId))),
          Effect.asVoid,
          Effect.forkIn(scope),
        );
        yield* Ref.set(timerRef, fiber);
      });

    const api: GameRoomApi = {
      snapshot: Ref.get(stateRef),
      changes: Stream.fromPubSub(changesPubSub),
      configure: (mode, roundLimit) =>
        update((state) => configureGame(state, mode, roundLimit)),
      join: (id, name) => update((state) => joinPlayer(state, id, name)),
      rename: (id, name) => update((state) => renamePlayer(state, id, name)),
      start: (round, now) =>
        Effect.gen(function* () {
          const timestamp =
            now ?? (yield* Clock.currentTimeMillis);
          const next = yield* update((state) =>
            startRound(state, round, timestamp),
          );
          if (next.phase === "playing" && next.context.round?.id === round.id) {
            yield* scheduleTimeout(round.id);
          }
          return next;
        }),
      answer: (id, option, now) =>
        Effect.gen(function* () {
          const timestamp =
            now ?? (yield* Clock.currentTimeMillis);
          const next = yield* update((state) =>
            submitAnswer(state, id, option, timestamp),
          );
          if (next.phase === "reveal") {
            yield* cancelTimer;
          }
          return next;
        }),
      end: Effect.gen(function* () {
        const next = yield* update(endRound);
        if (next.phase === "reveal") {
          yield* cancelTimer;
        }
        return next;
      }),
      reset: Effect.gen(function* () {
        yield* cancelTimer;
        return yield* update(() => resetGame());
      }),
    };

    return api;
  });
}

export class GameRoom extends Context.Service<GameRoom, GameRoomApi>()(
  "name-the-artist/GameRoom",
) {
  static readonly layer = Layer.effect(GameRoom, makeGameRoom());
}
