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

export interface SetupState {
  readonly _tag: "Setup";
}

export interface LobbyState {
  readonly _tag: "Lobby";
  readonly mode: GameMode;
  readonly roundLimit: number;
  readonly players: Readonly<Record<string, Player>>;
}

export interface PlayingState {
  readonly _tag: "Playing";
  readonly mode: GameMode;
  readonly roundLimit: number;
  readonly played: readonly string[];
  readonly players: Readonly<Record<string, Player>>;
  readonly round: Round;
  readonly answers: Readonly<Record<string, RoundAnswer>>;
  readonly startedAt: number;
  readonly endsAt: number;
}

export interface RevealState {
  readonly _tag: "Reveal";
  readonly mode: GameMode;
  readonly roundLimit: number;
  readonly played: readonly string[];
  readonly players: Readonly<Record<string, Player>>;
  readonly round: Round;
  readonly answers: Readonly<Record<string, RoundAnswer>>;
  readonly startedAt: number;
  readonly endsAt: number;
  readonly timedOut: boolean;
}

export type GameState = SetupState | LobbyState | PlayingState | RevealState;

export const initialGameState: GameState = { _tag: "Setup" };

export function configureGame(
  state: GameState,
  mode: GameMode,
  roundLimit: number,
): GameState {
  if (state._tag !== "Setup") {
    return state;
  }
  const players: Record<string, Player> =
    mode === "solo" ? { [SOLO_ID]: { id: SOLO_ID, name: "You", score: 0 } } : {};
  return {
    _tag: "Lobby",
    mode,
    roundLimit,
    players,
  };
}

export function joinPlayer(
  state: GameState,
  id: string,
  name: string,
): GameState {
  if (state._tag === "Setup") {
    return state;
  }
  return {
    ...state,
    players: {
      ...state.players,
      [id]: state.players[id] ?? { id, name, score: 0 },
    },
  };
}

export function renamePlayer(
  state: GameState,
  id: string,
  name: string,
): GameState {
  if (state._tag === "Setup") {
    return state;
  }
  const existing = state.players[id];
  if (!existing) {
    return state;
  }
  return {
    ...state,
    players: {
      ...state.players,
      [id]: { ...existing, name },
    },
  };
}

export function startRound(
  state: GameState,
  round: Round,
  now: number,
): GameState {
  if (state._tag !== "Lobby" && state._tag !== "Reveal") {
    return state;
  }
  const played = state._tag === "Reveal" ? state.played : [];
  if (played.length >= state.roundLimit || played.includes(round.trackId)) {
    return state;
  }
  return {
    _tag: "Playing",
    mode: state.mode,
    roundLimit: state.roundLimit,
    played: [...played, round.trackId],
    players: state.players,
    round,
    answers: {},
    startedAt: now,
    endsAt: now + ROUND_MS,
  };
}

export function submitAnswer(
  state: GameState,
  id: string,
  option: string,
  now: number,
): GameState {
  if (state._tag !== "Playing") {
    return state;
  }
  const player = state.players[id];
  if (
    !player ||
    state.answers[id] ||
    now >= state.endsAt ||
    !state.round.options.includes(option)
  ) {
    return state;
  }
  const elapsedMs = Math.max(0, now - state.startedAt);
  const points =
    option === state.round.artist
      ? CORRECT_ANSWER_POINTS +
        Math.round(MAX_SPEED_BONUS * (1 - elapsedMs / ROUND_MS))
      : 0;

  const answers: Readonly<Record<string, RoundAnswer>> = {
    ...state.answers,
    [id]: { option, points, elapsedMs },
  };
  const players: Readonly<Record<string, Player>> = {
    ...state.players,
    [id]: { ...player, score: player.score + points },
  };

  if (state.mode === "solo") {
    return {
      _tag: "Reveal",
      mode: state.mode,
      roundLimit: state.roundLimit,
      played: state.played,
      players,
      round: state.round,
      answers,
      startedAt: state.startedAt,
      endsAt: state.endsAt,
      timedOut: false,
    };
  }
  return {
    ...state,
    answers,
    players,
  };
}

export function endRound(state: GameState): GameState {
  if (state._tag !== "Playing") {
    return state;
  }
  return {
    _tag: "Reveal",
    mode: state.mode,
    roundLimit: state.roundLimit,
    played: state.played,
    players: state.players,
    round: state.round,
    answers: state.answers,
    startedAt: state.startedAt,
    endsAt: state.endsAt,
    timedOut: false,
  };
}

export function timeoutRound(state: GameState, roundId: string): GameState {
  if (state._tag !== "Playing" || state.round.id !== roundId) {
    return state;
  }
  return {
    _tag: "Reveal",
    mode: state.mode,
    roundLimit: state.roundLimit,
    played: state.played,
    players: state.players,
    round: state.round,
    answers: state.answers,
    startedAt: state.startedAt,
    endsAt: state.endsAt,
    timedOut: true,
  };
}

export function resetGame(): GameState {
  return initialGameState;
}

export function publicState(state: GameState): PublicState {
  switch (state._tag) {
    case "Setup":
      return {
        phase: "lobby",
        mode: null,
        roundNumber: 0,
        roundLimit: 0,
        complete: false,
        startedAt: 0,
        endsAt: 0,
        players: [],
        round: null,
        reveal: null,
      };
    case "Lobby":
      return {
        phase: "lobby",
        mode: state.mode,
        roundNumber: 0,
        roundLimit: state.roundLimit,
        complete: false,
        startedAt: 0,
        endsAt: 0,
        players: Object.values(state.players).map((player) => ({
          ...player,
          answered: false,
        })),
        round: null,
        reveal: null,
      };
    case "Playing":
      return {
        phase: "playing",
        mode: state.mode,
        roundNumber: state.played.length,
        roundLimit: state.roundLimit,
        complete: false,
        startedAt: state.startedAt,
        endsAt: state.endsAt,
        players: Object.values(state.players).map((player) => ({
          ...player,
          score: player.score - (state.answers[player.id]?.points ?? 0),
          answered: Boolean(state.answers[player.id]),
        })),
        round: { id: state.round.id, options: state.round.options },
        reveal: null,
      };
    case "Reveal":
      return {
        phase: "reveal",
        mode: state.mode,
        roundNumber: state.played.length,
        roundLimit: state.roundLimit,
        complete: state.played.length === state.roundLimit,
        startedAt: state.startedAt,
        endsAt: state.endsAt,
        players: Object.values(state.players).map((player) => ({
          ...player,
          answered: Boolean(state.answers[player.id]),
        })),
        round: { id: state.round.id, options: state.round.options },
        reveal: {
          artist: state.round.artist,
          title: state.round.title,
          answers: state.answers,
          timedOut: state.timedOut,
        },
      };
  }
}

export interface GameRoomApi {
  readonly snapshot: Effect.Effect<GameState>;
  readonly changes: Stream.Stream<GameState>;
  readonly configure: (
    mode: GameMode,
    roundLimit: number,
  ) => Effect.Effect<GameState>;
  readonly join: (id: string, name: string) => Effect.Effect<GameState>;
  readonly rename: (id: string, name: string) => Effect.Effect<GameState>;
  readonly start: (round: Round, now?: number) => Effect.Effect<GameState>;
  readonly answer: (
    id: string,
    option: string,
    now?: number,
  ) => Effect.Effect<GameState>;
  readonly end: Effect.Effect<GameState>;
  readonly reset: Effect.Effect<GameState>;
}

export function makeGameRoom(): Effect.Effect<GameRoomApi, never, Scope.Scope> {
  return Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const stateRef = yield* Ref.make<GameState>(initialGameState);
    const timerRef = yield* Ref.make<Fiber.Fiber<void> | null>(null);
    const changesPubSub = yield* PubSub.unbounded<GameState>();

    const cancelTimer = Ref.getAndSet(timerRef, null).pipe(
      Effect.flatMap((fiber) => (fiber ? Fiber.interrupt(fiber) : Effect.void)),
    );

    yield* Effect.addFinalizer(() =>
      cancelTimer.pipe(Effect.andThen(PubSub.shutdown(changesPubSub))),
    );

    const publishIfChanged = (
      previous: GameState,
      next: GameState,
    ): Effect.Effect<GameState> =>
      previous === next
        ? Effect.succeed(next)
        : PubSub.publish(changesPubSub, next).pipe(Effect.as(next));

    const update = (
      fn: (state: GameState) => GameState,
    ): Effect.Effect<GameState> =>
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

    return {
      snapshot: Ref.get(stateRef),
      changes: Stream.fromPubSub(changesPubSub),
      configure: (mode, roundLimit) =>
        update((state) => configureGame(state, mode, roundLimit)),
      join: (id, name) => update((state) => joinPlayer(state, id, name)),
      rename: (id, name) => update((state) => renamePlayer(state, id, name)),
      start: (round, now) =>
        Effect.gen(function* () {
          const timestamp = now ?? (yield* Clock.currentTimeMillis);
          const next = yield* update((state) =>
            startRound(state, round, timestamp),
          );
          if (next._tag === "Playing" && next.round.id === round.id) {
            yield* scheduleTimeout(round.id);
          }
          return next;
        }),
      answer: (id, option, now) =>
        Effect.gen(function* () {
          const timestamp = now ?? (yield* Clock.currentTimeMillis);
          const next = yield* update((state) =>
            submitAnswer(state, id, option, timestamp),
          );
          if (next._tag === "Reveal") {
            yield* cancelTimer;
          }
          return next;
        }),
      end: Effect.gen(function* () {
        const next = yield* update(endRound);
        if (next._tag === "Reveal") {
          yield* cancelTimer;
        }
        return next;
      }),
      reset: Effect.gen(function* () {
        yield* cancelTimer;
        return yield* update(resetGame);
      }),
    };
  });
}

export class GameRoom extends Context.Service<GameRoom, GameRoomApi>()(
  "name-the-artist/GameRoom",
) {
  static readonly layer = Layer.effect(GameRoom, makeGameRoom());
}
