import { Schema } from "effect";

export const GameMode = Schema.Literals(["solo", "group"]);
export type GameMode = typeof GameMode.Type;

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
// Request payloads decoded on the host server
// ---------------------------------------------------------------------------

export const JoinRequest = Schema.Struct({
  invite: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  token: Schema.optional(Schema.String),
});

export const ConfigureGameRequest = Schema.Struct({
  mode: Schema.optional(Schema.Unknown),
  roundLimit: Schema.optional(Schema.Unknown),
});

export const FolderImportRequest = Schema.Struct({
  asOneArtist: Schema.optional(Schema.Boolean),
  layout: Schema.optional(Schema.String),
});

export const ImportRequest = Schema.Struct({
  paths: Schema.optional(Schema.Unknown),
  asOneArtist: Schema.optional(Schema.Boolean),
  layout: Schema.optional(Schema.String),
});

export const RemoveTrackRequest = Schema.Struct({
  id: Schema.Unknown,
});

export const RenamePlayerRequest = Schema.Struct({
  id: Schema.Unknown,
  name: Schema.Unknown,
});

export const PrepareRoundRequest = Schema.Struct({
  skip: Schema.optional(Schema.Unknown),
});

export const StartRoundRequest = Schema.Struct({
  id: Schema.optional(Schema.String),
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

export class HostApiError extends Schema.TaggedError<HostApiError>()(
  "HostApiError",
  {
    operation: Schema.String,
    stage: Schema.Literals(["request", "response", "http"]),
    status: Schema.optional(Schema.Number),
    message: Schema.String,
  },
) {}

export class LibraryError extends Schema.TaggedError<LibraryError>()(
  "LibraryError",
  {
    operation: Schema.String,
    reason: Schema.String,
  },
) {}
