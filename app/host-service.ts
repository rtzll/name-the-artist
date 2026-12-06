import { Context, Effect, Layer, Schema } from "effect";
import { Command } from "effect/ui";
import { play as playCuelume, setEnabled as setCuelumeEnabled, unlock as unlockCuelume } from "cuelume";

import { ROUND_MS } from "../src/shared/game";
import {
  GameMode,
  HostInfo,
  ImportResult,
  JoinResponse,
  PreparedRound,
} from "../src/shared/protocol";
import { reportHostFailure, requestHost } from "./host-api";
import { attachOrbAudio } from "./orb/audio";

// Start with sounds on for installs that carried forward the original off setting.
const interfaceSoundsKey = "nta-interface-sounds";

export const CueName = Schema.Literals(["success", "tap", "error", "warning"]);
export type CueName = typeof CueName.Type;

function toMessage(err: unknown, fallback = "Something went wrong. Try again."): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function decodeWith<A>(
  schema: Schema.Codec<A, unknown, never, never>,
  value: unknown,
): Effect.Effect<A, string> {
  return Schema.decodeUnknownEffect(schema)(value).pipe(
    Effect.mapError(() => "Couldn’t read the local game’s response. Try again."),
  );
}

// ---------------------------------------------------------------------------
// HostApi service
// ---------------------------------------------------------------------------

export interface HostApiService {
  readonly getHostInfo: (token: string) => Effect.Effect<HostInfo, string>;
  readonly importMusic: (
    token: string,
    args: { readonly path?: string | undefined; readonly asOneArtist: boolean },
  ) => Effect.Effect<ImportResult, string>;
  readonly configureGame: (
    token: string,
    args: { readonly mode: GameMode; readonly roundLimit: number },
  ) => Effect.Effect<void, string>;
  readonly resetGame: (token: string) => Effect.Effect<void, string>;
  readonly removeTrack: (token: string, id: string) => Effect.Effect<void, string>;
  readonly renamePlayer: (
    token: string,
    args: { readonly id: string; readonly name: string },
  ) => Effect.Effect<void, string>;
  readonly endRound: (token: string) => Effect.Effect<void, string>;
  readonly prepareRound: (
    token: string,
    skip: ReadonlyArray<string>,
  ) => Effect.Effect<PreparedRound, string>;
  readonly startRound: (token: string, id: string) => Effect.Effect<void, string>;
  readonly joinRoom: (args: {
    readonly invite: string;
    readonly name: string;
    readonly token?: string | undefined;
  }) => Effect.Effect<JoinResponse, string>;
}

function callHost(path: string, token: string, body?: unknown): Effect.Effect<unknown, string> {
  return Effect.tryPromise({
    try: () => requestHost<unknown>(path, token, body),
    catch: (err) => toMessage(err),
  });
}

export class HostApi extends Context.Service<HostApi, HostApiService>()("nta/HostApi") {
  static readonly layer: Layer.Layer<HostApi> = Layer.succeed(HostApi, {
    getHostInfo: (token) =>
      callHost("host", token).pipe(Effect.flatMap((data) => decodeWith(HostInfo, data))),

    importMusic: (token, { path, asOneArtist }) =>
      callHost(path ? "import" : "folder", token, {
        asOneArtist,
        paths: path ? [path] : undefined,
      }).pipe(Effect.flatMap((data) => decodeWith(ImportResult, data))),

    configureGame: (token, { mode, roundLimit }) =>
      callHost("game", token, { mode, roundLimit }).pipe(Effect.asVoid),

    resetGame: (token) => callHost("reset", token, {}).pipe(Effect.asVoid),

    removeTrack: (token, id) => callHost("remove-track", token, { id }).pipe(Effect.asVoid),

    renamePlayer: (token, { id, name }) =>
      callHost("rename", token, { id, name }).pipe(Effect.asVoid),

    endRound: (token) => callHost("end", token, {}).pipe(Effect.asVoid),

    prepareRound: (token, skip) =>
      callHost("prepare", token, { skip: [...skip] }).pipe(
        Effect.flatMap((data) => decodeWith(PreparedRound, data)),
      ),

    startRound: (token, id) => callHost("start", token, { id }).pipe(Effect.asVoid),

    joinRoom: ({ invite, name, token }) =>
      Effect.tryPromise({
        try: async () => {
          const response = await fetch("/api/join", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ invite, name, token }),
          });
          const data = (await response.json()) as { error?: unknown };
          if (!response.ok) {
            throw new Error(
              typeof data.error === "string"
                ? data.error
                : "Could not join. Check your Wi-Fi connection.",
            );
          }
          return data;
        },
        catch: (err) => toMessage(err, "Could not join. Check your Wi-Fi connection."),
      }).pipe(Effect.flatMap((data) => decodeWith(JoinResponse, data))),
  });
}

// ---------------------------------------------------------------------------
// HostAudio service (HTMLAudioElement playback + cuelume interface sounds)
// ---------------------------------------------------------------------------

function waitForMedia(audio: HTMLAudioElement, event: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    function cleanup() {
      clearTimeout(timer);
      audio.removeEventListener(event, ready);
      audio.removeEventListener("error", failed);
    }
    function ready() {
      cleanup();
      resolve();
    }
    function failed() {
      cleanup();
      reject(new Error("This audio file could not be played."));
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("The audio file took too long to load."));
    }, 8000);
    audio.addEventListener(event, ready, { once: true });
    audio.addEventListener("error", failed, { once: true });
  });
}

export interface HostAudioService {
  readonly registerElement: (element: HTMLAudioElement | null) => Effect.Effect<void>;
  readonly setSoundEnabled: (enabled: boolean) => Effect.Effect<void>;
  readonly unlockAudio: () => Effect.Effect<void>;
  readonly attachOrb: () => Effect.Effect<void>;
  readonly playCue: (cue: CueName) => Effect.Effect<void>;
  readonly loadAndPlayTrack: (args: {
    readonly token: string;
    readonly trackId: string;
    readonly trackTitle?: string | undefined;
  }) => Effect.Effect<void, string>;
  readonly scheduleStop: (ms?: number) => Effect.Effect<void>;
  readonly stop: () => Effect.Effect<void>;
}

export class HostAudio extends Context.Service<HostAudio, HostAudioService>()("nta/HostAudio") {
  static readonly layer: Layer.Layer<HostAudio> = Layer.sync(HostAudio, () => {
    let element: HTMLAudioElement | null = null;
    let stopTimer: ReturnType<typeof setTimeout> | null = null;

    const clearStop = () => {
      if (stopTimer !== null) {
        clearTimeout(stopTimer);
        stopTimer = null;
      }
    };

    return {
      registerElement: (el) =>
        Effect.sync(() => {
          if (el === null) {
            clearStop();
            element?.pause();
          }
          element = el;
        }),

      setSoundEnabled: (enabled) =>
        Effect.sync(() => {
          setCuelumeEnabled(enabled);
        }),

      unlockAudio: () =>
        Effect.sync(() => {
          void unlockCuelume();
        }),

      attachOrb: () =>
        Effect.sync(() => {
          if (element) attachOrbAudio(element);
        }),

      playCue: (cue) =>
        Effect.sync(() => {
          playCuelume(cue, { volume: 0.25 });
        }),

      loadAndPlayTrack: ({ token, trackId, trackTitle }) =>
        Effect.tryPromise({
          try: async () => {
            if (!element) return;
            let stage = "load";
            try {
              const loaded = waitForMedia(element, "loadeddata");
              element.src = `/api/audio/${trackId}?host=${token}`;
              element.load();
              await loaded;
              const latestStart = Math.max(0, element.duration - ROUND_MS / 1000 - 0.5);
              if (Number.isFinite(latestStart) && latestStart > 0.1) {
                stage = "seek";
                const seek = waitForMedia(element, "seeked");
                element.currentTime = 0.1 + Math.random() * (latestStart - 0.1);
                await seek;
              }
              stage = "play";
              await element.play();
            } catch (err) {
              element.pause();
              reportHostFailure("audio", stage, {
                trackId,
                errorName: err instanceof Error ? err.name : undefined,
                mediaError: element.error?.code,
                readyState: element.readyState,
                networkState: element.networkState,
              });
              throw new Error(
                `Could not play ${trackTitle ? `“${trackTitle}”` : "this track"}. Start the round again to try another track.`,
                { cause: err },
              );
            }
          },
          catch: (err) => toMessage(err),
        }),

      scheduleStop: (ms = ROUND_MS) =>
        Effect.sync(() => {
          clearStop();
          stopTimer = setTimeout(() => {
            element?.pause();
          }, ms);
        }),

      stop: () =>
        Effect.sync(() => {
          clearStop();
          element?.pause();
        }),
    };
  });

  static readonly noop: Layer.Layer<HostAudio> = Layer.succeed(HostAudio, {
    registerElement: () => Effect.void,
    setSoundEnabled: () => Effect.void,
    unlockAudio: () => Effect.void,
    attachOrb: () => Effect.void,
    playCue: () => Effect.void,
    loadAndPlayTrack: () => Effect.void,
    scheduleStop: () => Effect.void,
    stop: () => Effect.void,
  });
}

// ---------------------------------------------------------------------------
// HostStorage service (session/localStorage + hash bootstrap + clipboard)
// ---------------------------------------------------------------------------

export const HostBootstrap = Schema.Struct({
  token: Schema.String,
  muted: Schema.Boolean,
  sound: Schema.Boolean,
});
export type HostBootstrap = typeof HostBootstrap.Type;

export interface HostStorageService {
  readonly bootstrapHost: () => Effect.Effect<HostBootstrap>;
  readonly saveSound: (enabled: boolean) => Effect.Effect<void>;
  readonly getPlayerToken: (invite: string) => Effect.Effect<string | null>;
  readonly savePlayerToken: (invite: string, token: string) => Effect.Effect<void>;
  readonly copyText: (text: string) => Effect.Effect<boolean>;
}

function copyViaExecCommand(text: string): boolean {
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.fontSize = "16px";
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

export class HostStorage extends Context.Service<HostStorage, HostStorageService>()(
  "nta/HostStorage",
) {
  static readonly layer: Layer.Layer<HostStorage> = Layer.succeed(HostStorage, {
    bootstrapHost: () =>
      Effect.sync(() => {
        if (typeof window === "undefined") {
          return { token: "", muted: false, sound: true };
        }
        const params = new URLSearchParams(location.hash.slice(1));
        const token = params.get("host") || sessionStorage.getItem("nta-host") || "";
        if (params.get("mute") === "1") {
          sessionStorage.setItem("nta-mute", "1");
        }
        const muted = sessionStorage.getItem("nta-mute") === "1";
        if (token) {
          sessionStorage.setItem("nta-host", token);
          history.replaceState(null, "", location.pathname);
        }
        let sound = true;
        try {
          sound = localStorage.getItem(interfaceSoundsKey) !== "off";
        } catch {
          sound = true;
        }
        return { token, muted, sound };
      }),

    saveSound: (enabled) =>
      Effect.sync(() => {
        try {
          localStorage.setItem(interfaceSoundsKey, enabled ? "on" : "off");
        } catch {
          // Ignore storage unavailability.
        }
      }),

    getPlayerToken: (invite) =>
      Effect.sync(() => {
        try {
          return localStorage.getItem(`nta-player-${invite}`);
        } catch {
          return null;
        }
      }),

    savePlayerToken: (invite, token) =>
      Effect.sync(() => {
        try {
          localStorage.setItem(`nta-player-${invite}`, token);
        } catch {
          // Ignore storage unavailability.
        }
      }),

    copyText: (text) =>
      Effect.tryPromise({
        try: async () => {
          await navigator.clipboard.writeText(text);
          return true;
        },
        catch: () => false,
      }).pipe(Effect.orElseSucceed(() => copyViaExecCommand(text))),
  });
}

// ---------------------------------------------------------------------------
// Command.Service definitions (testable & composable Effect UI commands)
// ---------------------------------------------------------------------------

export class CopyTextCommand extends Command.Service<CopyTextCommand>()("nta/CopyText", {
  args: { value: Schema.String },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const storage = yield* HostStorage;
      return ({ value }) => storage.copyText(value);
    }),
  );
}

export class ReadPlayerTokenCommand extends Command.Service<ReadPlayerTokenCommand>()(
  "nta/ReadPlayerToken",
  {
    args: { invite: Schema.String },
    success: Schema.NullOr(Schema.String),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const storage = yield* HostStorage;
      return ({ invite }) => storage.getPlayerToken(invite);
    }),
  );
}

export class JoinRoomCommand extends Command.Service<JoinRoomCommand>()("nta/JoinRoom", {
  args: {
    invite: Schema.String,
    name: Schema.String,
    token: Schema.optional(Schema.String),
  },
  success: JoinResponse,
  error: Schema.String,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* HostApi;
      const storage = yield* HostStorage;
      return ({ invite, name, token }) =>
        Effect.gen(function* () {
          const session = yield* api.joinRoom({ invite, name, token });
          yield* storage.savePlayerToken(invite, session.token);
          return session;
        });
    }),
  );
}

export class BootstrapHostCommand extends Command.Service<BootstrapHostCommand>()(
  "nta/BootstrapHost",
  {
    success: HostBootstrap,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const storage = yield* HostStorage;
      const audio = yield* HostAudio;
      return () =>
        Effect.gen(function* () {
          const boot = yield* storage.bootstrapHost();
          yield* audio.setSoundEnabled(boot.sound && !boot.muted);
          return boot;
        });
    }),
  );
}

export class LoadHostInfoCommand extends Command.Service<LoadHostInfoCommand>()(
  "nta/LoadHostInfo",
  {
    args: { token: Schema.String },
    success: HostInfo,
    error: Schema.String,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* HostApi;
      return ({ token }) => api.getHostInfo(token);
    }),
  );
}

export class StopAudioCommand extends Command.Service<StopAudioCommand>()("nta/StopAudio", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const audio = yield* HostAudio;
      return () => audio.stop();
    }),
  );
}

export class PlayCueCommand extends Command.Service<PlayCueCommand>()("nta/PlayCue", {
  args: { cue: CueName },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const audio = yield* HostAudio;
      return ({ cue }) => audio.playCue(cue);
    }),
  );
}

export class ToggleSoundCommand extends Command.Service<ToggleSoundCommand>()("nta/ToggleSound", {
  args: { enabled: Schema.Boolean, muted: Schema.Boolean },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const storage = yield* HostStorage;
      const audio = yield* HostAudio;
      return ({ enabled, muted }) =>
        Effect.gen(function* () {
          yield* audio.setSoundEnabled(enabled && !muted);
          yield* storage.saveSound(enabled);
          if (enabled) yield* audio.playCue("tap");
        });
    }),
  );
}

export const ImportFeedback = Schema.Struct({
  message: Schema.String,
  status: Schema.Literals(["error", "info"]),
});
export type ImportFeedback = typeof ImportFeedback.Type;

export const HostActionOutcome = Schema.Struct({
  info: Schema.optional(HostInfo),
  notice: Schema.optional(Schema.String),
  importFeedback: Schema.optional(ImportFeedback),
  clearSkipped: Schema.optional(Schema.Boolean),
  closeResetModal: Schema.optional(Schema.Boolean),
});
export type HostActionOutcome = typeof HostActionOutcome.Type;

export const HostActionFailure = Schema.Struct({
  error: Schema.String,
  skippedTrackId: Schema.optional(Schema.String),
});
export type HostActionFailure = typeof HostActionFailure.Type;

function playPreparedRound(
  api: HostApiService,
  audio: HostAudioService,
  args: {
    readonly token: string;
    readonly skip: ReadonlyArray<string>;
    readonly trackTitles: Readonly<Record<string, string>>;
  },
): Effect.Effect<void, HostActionFailure> {
  return Effect.gen(function* () {
    const round = yield* api
      .prepareRound(args.token, args.skip)
      .pipe(Effect.mapError((error): HostActionFailure => ({ error })));

    yield* audio
      .loadAndPlayTrack({
        token: args.token,
        trackId: round.trackId,
        trackTitle: args.trackTitles[round.trackId],
      })
      .pipe(
        Effect.mapError(
          (error): HostActionFailure => ({ error, skippedTrackId: round.trackId }),
        ),
      );

    yield* api.startRound(args.token, round.id).pipe(
      Effect.tapError(() => audio.stop()),
      Effect.mapError((error): HostActionFailure => ({ error })),
    );

    yield* audio.scheduleStop(ROUND_MS);
  });
}

export class ImportMusicCommand extends Command.Service<ImportMusicCommand>()("nta/ImportMusic", {
  args: {
    token: Schema.String,
    path: Schema.optional(Schema.String),
    asOneArtist: Schema.Boolean,
    sound: Schema.Boolean,
  },
  success: HostActionOutcome,
  error: HostActionFailure,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* HostApi;
      const audio = yield* HostAudio;
      return ({ token, path, asOneArtist, sound }) =>
        Effect.gen(function* () {
          if (sound) yield* audio.unlockAudio();
          const result = yield* api.importMusic(token, { path, asOneArtist });
          if (result.cancelled) return {};
          const info = yield* api.getHostInfo(token);
          if (result.errors.length > 0) {
            return {
              info,
              importFeedback: {
                message: result.errors.join("\n"),
                status: "error" as const,
              },
            };
          }
          if (!result.scanned) {
            return {
              info,
              importFeedback: {
                message: "No supported audio files were found in those folders.",
                status: "info" as const,
              },
            };
          }
          if (sound) yield* audio.playCue("success");
          return { info };
        }).pipe(Effect.mapError((error): HostActionFailure => ({ error })));
    }),
  );
}

export class ConfigureGameCommand extends Command.Service<ConfigureGameCommand>()(
  "nta/ConfigureGame",
  {
    args: {
      token: Schema.String,
      mode: GameMode,
      roundLimit: Schema.Number,
      sound: Schema.Boolean,
      trackTitles: Schema.Record(Schema.String, Schema.String),
    },
    success: HostActionOutcome,
    error: HostActionFailure,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* HostApi;
      const audio = yield* HostAudio;
      return ({ token, mode, roundLimit, sound, trackTitles }) =>
        Effect.gen(function* () {
          // Keep user activation synchronous inside the click handler.
          if (sound && mode === "solo") yield* audio.unlockAudio();
          if (mode === "solo") yield* audio.attachOrb();

          yield* api
            .configureGame(token, { mode, roundLimit })
            .pipe(Effect.mapError((error): HostActionFailure => ({ error })));

          if (mode === "solo") {
            yield* playPreparedRound(api, audio, { token, skip: [], trackTitles });
            return { clearSkipped: true };
          }
          const info = yield* api
            .getHostInfo(token)
            .pipe(Effect.mapError((error): HostActionFailure => ({ error })));
          return { info, clearSkipped: true };
        });
    }),
  );
}

export class StartRoundCommand extends Command.Service<StartRoundCommand>()("nta/StartRound", {
  args: {
    token: Schema.String,
    sound: Schema.Boolean,
    skip: Schema.Array(Schema.String),
    trackTitles: Schema.Record(Schema.String, Schema.String),
  },
  success: HostActionOutcome,
  error: HostActionFailure,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* HostApi;
      const audio = yield* HostAudio;
      return ({ token, sound, skip, trackTitles }) =>
        Effect.gen(function* () {
          // Keep user activation synchronous inside the click handler.
          if (sound) yield* audio.unlockAudio();
          yield* audio.attachOrb();
          yield* playPreparedRound(api, audio, { token, skip, trackTitles });
          return {};
        });
    }),
  );
}

export class ResetGameCommand extends Command.Service<ResetGameCommand>()("nta/ResetGame", {
  args: { token: Schema.String },
  success: HostActionOutcome,
  error: HostActionFailure,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* HostApi;
      const audio = yield* HostAudio;
      return ({ token }) =>
        Effect.gen(function* () {
          yield* api.resetGame(token);
          yield* audio.stop();
          const info = yield* api.getHostInfo(token);
          return { info, clearSkipped: true, closeResetModal: true };
        }).pipe(Effect.mapError((error): HostActionFailure => ({ error })));
    }),
  );
}

export class EndRoundCommand extends Command.Service<EndRoundCommand>()("nta/EndRound", {
  args: { token: Schema.String },
  success: HostActionOutcome,
  error: HostActionFailure,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* HostApi;
      return ({ token }) =>
        api.endRound(token).pipe(
          Effect.as({}),
          Effect.mapError((error): HostActionFailure => ({ error })),
        );
    }),
  );
}

export class RemoveTrackCommand extends Command.Service<RemoveTrackCommand>()("nta/RemoveTrack", {
  args: { token: Schema.String, id: Schema.String },
  success: HostActionOutcome,
  error: HostActionFailure,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* HostApi;
      return ({ token, id }) =>
        Effect.gen(function* () {
          yield* api.removeTrack(token, id);
          const info = yield* api.getHostInfo(token);
          return {
            info,
            notice: "Removed from the library. The original file stays on your Mac.",
          };
        }).pipe(Effect.mapError((error): HostActionFailure => ({ error })));
    }),
  );
}

export class RenamePlayerCommand extends Command.Service<RenamePlayerCommand>()(
  "nta/RenamePlayer",
  {
    args: { token: Schema.String, id: Schema.String, name: Schema.String },
    success: HostActionOutcome,
    error: HostActionFailure,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* HostApi;
      return ({ token, id, name }) =>
        api.renamePlayer(token, { id, name }).pipe(
          Effect.as({}),
          Effect.mapError((error): HostActionFailure => ({ error })),
        );
    }),
  );
}

export const HostCommandsLayer = Layer.mergeAll(
  CopyTextCommand.layer,
  ReadPlayerTokenCommand.layer,
  JoinRoomCommand.layer,
  BootstrapHostCommand.layer,
  LoadHostInfoCommand.layer,
  StopAudioCommand.layer,
  PlayCueCommand.layer,
  ToggleSoundCommand.layer,
  ImportMusicCommand.layer,
  ConfigureGameCommand.layer,
  StartRoundCommand.layer,
  ResetGameCommand.layer,
  EndRoundCommand.layer,
  RemoveTrackCommand.layer,
  RenamePlayerCommand.layer,
);
