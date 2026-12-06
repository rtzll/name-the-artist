import { Schema } from "effect";

export const GameMode = Schema.Literals(["solo", "group"]);
export type GameMode = typeof GameMode.Type;

export const RoundLimit = Schema.Literals([5, 10, 20]);
export type RoundLimit = typeof RoundLimit.Type;

export const GamePhase = Schema.Literals(["lobby", "playing", "reveal"]);
export type GamePhase = typeof GamePhase.Type;

export const Track = Schema.Struct({
  id: Schema.String,
  artist: Schema.String,
  title: Schema.String,
  path: Schema.String,
  format: Schema.String,
});
export type Track = typeof Track.Type;

export const Player = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  score: Schema.Number,
});
export type Player = typeof Player.Type;

export const PublicPlayer = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  score: Schema.Number,
  answered: Schema.Boolean,
});
export type PublicPlayer = typeof PublicPlayer.Type;

export const Round = Schema.Struct({
  id: Schema.String,
  trackId: Schema.String,
  artist: Schema.String,
  title: Schema.String,
  options: Schema.Array(Schema.String),
});
export type Round = typeof Round.Type;

export const PublicRound = Schema.Struct({
  id: Schema.String,
  options: Schema.Array(Schema.String),
});
export type PublicRound = typeof PublicRound.Type;

export const RoundAnswer = Schema.Struct({
  option: Schema.String,
  points: Schema.Number,
  elapsedMs: Schema.Number,
});
export type RoundAnswer = typeof RoundAnswer.Type;

export const Reveal = Schema.Struct({
  artist: Schema.String,
  title: Schema.String,
  answers: Schema.Record(Schema.String, RoundAnswer),
  timedOut: Schema.Boolean,
});
export type Reveal = typeof Reveal.Type;

export const PublicState = Schema.Struct({
  phase: GamePhase,
  mode: Schema.NullOr(GameMode),
  roundNumber: Schema.Number,
  roundLimit: Schema.Number,
  complete: Schema.Boolean,
  startedAt: Schema.Number,
  endsAt: Schema.Number,
  players: Schema.Array(PublicPlayer),
  round: Schema.NullOr(PublicRound),
  reveal: Schema.NullOr(Reveal),
});
export type PublicState = typeof PublicState.Type;

export const RoomState = Schema.Struct({
  ...PublicState.fields,
  serverNow: Schema.Number,
  connected: Schema.Array(Schema.String),
});
export type RoomState = typeof RoomState.Type;

export const HostInfo = Schema.Struct({
  tracks: Schema.Array(Track),
  state: RoomState,
  joinUrls: Schema.Array(Schema.String),
  localJoinUrl: Schema.String,
  nativeDialog: Schema.Boolean,
});
export type HostInfo = typeof HostInfo.Type;

export const ImportResult = Schema.Struct({
  scanned: Schema.Number,
  errors: Schema.Array(Schema.String),
  tracks: Schema.Array(Track),
  cancelled: Schema.optional(Schema.Boolean),
});
export type ImportResult = typeof ImportResult.Type;

export const PreparedRound = Schema.Struct({
  id: Schema.String,
  trackId: Schema.String,
});
export type PreparedRound = typeof PreparedRound.Type;

export const JoinResponse = Schema.Struct({
  id: Schema.String,
  token: Schema.String,
});
export type JoinResponse = typeof JoinResponse.Type;

// ---------------------------------------------------------------------------
// Strict request payloads decoded on the host server
// ---------------------------------------------------------------------------

export const JoinRequest = Schema.Struct({
  invite: Schema.String,
  name: Schema.optional(Schema.String),
  token: Schema.optional(Schema.String),
});

export const ConfigureGameRequest = Schema.Struct({
  mode: GameMode,
  roundLimit: RoundLimit,
});

export const FolderImportRequest = Schema.Struct({
  asOneArtist: Schema.optional(Schema.Boolean),
  layout: Schema.optional(Schema.String),
});

export const ImportRequest = Schema.Struct({
  paths: Schema.Array(Schema.String).check(Schema.isMaxLength(20)),
  asOneArtist: Schema.optional(Schema.Boolean),
  layout: Schema.optional(Schema.String),
});

export const RemoveTrackRequest = Schema.Struct({
  id: Schema.String,
});

export const RenamePlayerRequest = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
});

export const PrepareRoundRequest = Schema.Struct({
  skip: Schema.optional(Schema.Array(Schema.String)),
});

export const StartRoundRequest = Schema.Struct({
  id: Schema.String,
});

// ---------------------------------------------------------------------------
// WebSocket protocol (client <-> server)
// ---------------------------------------------------------------------------

export const ClientWsMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("ping"),
    sentAt: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("answer"),
    roundId: Schema.optional(Schema.String),
    option: Schema.String,
  }),
]);
export type ClientWsMessage = typeof ClientWsMessage.Type;

export const ServerWsMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("state"),
    state: RoomState,
  }),
  Schema.Struct({
    type: Schema.Literal("locked"),
    option: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("error"),
    error: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("pong"),
    sentAt: Schema.Number,
    serverNow: Schema.Number,
  }),
]);
export type ServerWsMessage = typeof ServerWsMessage.Type;

// ---------------------------------------------------------------------------
// Typed domain errors
// ---------------------------------------------------------------------------

export class HttpError extends Schema.TaggedError<HttpError>()("HttpError", {
  status: Schema.Number,
  message: Schema.String,
}) {}

export class HostApiError extends Schema.TaggedError<HostApiError>()(
  "HostApiError",
  {
    operation: Schema.String,
    stage: Schema.Literals(["request", "response", "http"]),
    status: Schema.optional(Schema.Number),
    message: Schema.String,
  },
) {}

export class AudioPlaybackError extends Schema.TaggedError<AudioPlaybackError>()(
  "AudioPlaybackError",
  {
    trackId: Schema.String,
    stage: Schema.Literals(["load", "seek", "play"]),
    message: Schema.String,
  },
) {}

export class JoinRoomError extends Schema.TaggedError<JoinRoomError>()(
  "JoinRoomError",
  {
    message: Schema.String,
  },
) {}

export const ClientError = Schema.Union([
  HostApiError,
  AudioPlaybackError,
  JoinRoomError,
]);
export type ClientError = typeof ClientError.Type;

export class LibraryError extends Schema.TaggedError<LibraryError>()(
  "LibraryError",
  {
    operation: Schema.String,
    reason: Schema.String,
  },
) {}
