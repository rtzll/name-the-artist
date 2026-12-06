import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { readdir, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join } from "node:path";
import { Context, Effect, Layer, Schema, type Scope } from "effect";

import {
  LibraryError,
  Track,
  type ImportResult,
} from "../shared/protocol";

export type { Track };

const formats = new Set([
  ".mp3",
  ".m4a",
  ".flac",
  ".wav",
  ".ogg",
  ".aac",
  ".aiff",
]);

const decodeTracks = Schema.decodeUnknownSync(Schema.Array(Track));
const decodeTrack = Schema.decodeUnknownSync(Track);

export class Library {
  readonly db: Database;

  constructor(file: string) {
    this.db = new Database(file);
    this.db.run(
      "CREATE TABLE IF NOT EXISTS tracks (id TEXT PRIMARY KEY, artist TEXT NOT NULL, title TEXT NOT NULL, path TEXT UNIQUE NOT NULL, format TEXT NOT NULL)",
    );
  }

  all(): readonly Track[] {
    return decodeTracks(
      this.db.query("SELECT * FROM tracks ORDER BY artist,title,path").all(),
    );
  }

  get(id: string): Track | undefined {
    const row = this.db.query("SELECT * FROM tracks WHERE id=?").get(id);
    return row ? decodeTrack(row) : undefined;
  }

  async import(
    paths: readonly string[],
    asOneArtist = false,
  ): Promise<ImportResult> {
    let added = 0;
    const errors: string[] = [];
    const add = (path: string, artist: string) => {
      const format = extname(path).toLowerCase();
      if (!formats.has(format)) return;
      const id = createHash("sha256").update(path).digest("hex").slice(0, 24);
      this.db
        .query(
          `INSERT INTO tracks VALUES (?,?,?,?,?)
           ON CONFLICT(path) DO UPDATE SET artist = excluded.artist
           WHERE tracks.artist <> excluded.artist`,
        )
        .run(id, artist, basename(path, extname(path)), path, format.slice(1));
      added++;
    };
    const walk = async (folder: string, artist: string, depth = 0) => {
      if (depth > 20) throw Error("Folder nesting exceeds 20 levels");
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (entry.name.startsWith(".")) continue;
        const path = join(folder, entry.name);
        if (entry.isDirectory()) await walk(path, artist, depth + 1);
        else if (entry.isFile()) add(path, artist);
      }
    };
    for (const input of paths) {
      try {
        if (!isAbsolute(input))
          throw Error("An absolute source path is required");
        const path = await realpath(input);
        const info = await stat(path);
        if (info.isFile()) {
          add(path, basename(join(path, "..")));
          continue;
        }
        if (!info.isDirectory()) continue;
        const entries = (await readdir(path, { withFileTypes: true })).filter(
          (entry) => !entry.name.startsWith("."),
        );
        const directTracks = entries.some(
          (entry) =>
            entry.isFile() && formats.has(extname(entry.name).toLowerCase()),
        );
        if (asOneArtist || directTracks) await walk(path, basename(path));
        else {
          for (const entry of entries) {
            if (entry.isDirectory()) await walk(join(path, entry.name), entry.name);
          }
        }
      } catch (error) {
        errors.push(
          `${input}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return { scanned: added, errors, tracks: this.all() };
  }

  remove(id: string) {
    this.db.query("DELETE FROM tracks WHERE id=?").run(id);
  }

  close() {
    this.db.close();
  }
}

export interface LibraryServiceApi {
  readonly all: Effect.Effect<readonly Track[], LibraryError>;
  readonly get: (id: string) => Effect.Effect<Track | undefined, LibraryError>;
  readonly importPaths: (
    paths: readonly string[],
    asOneArtist?: boolean,
  ) => Effect.Effect<ImportResult, LibraryError>;
  readonly remove: (id: string) => Effect.Effect<void, LibraryError>;
}

function tryLibrary<A>(
  operation: string,
  run: () => A,
): Effect.Effect<A, LibraryError> {
  return Effect.try({
    try: run,
    catch: (cause) =>
      new LibraryError({
        operation,
        reason: cause instanceof Error ? cause.message : String(cause),
      }),
  });
}

export function makeLibraryService(
  file: string,
): Effect.Effect<LibraryServiceApi, LibraryError, Scope.Scope> {
  return Effect.gen(function* () {
    const library = yield* Effect.acquireRelease(
      tryLibrary("open", () => new Library(file)),
      (lib) => Effect.sync(() => lib.close()),
    );

    return {
      all: tryLibrary("all", () => library.all()),
      get: (id) => tryLibrary("get", () => library.get(id)),
      importPaths: (paths, asOneArtist = false) =>
        Effect.tryPromise({
          try: () => library.import(paths, asOneArtist),
          catch: (cause) =>
            new LibraryError({
              operation: "import",
              reason: cause instanceof Error ? cause.message : String(cause),
            }),
        }),
      remove: (id) => tryLibrary("remove", () => library.remove(id)),
    };
  });
}

export class LibraryService extends Context.Service<
  LibraryService,
  LibraryServiceApi
>()("name-the-artist/LibraryService") {
  static readonly layer = (file: string) =>
    Layer.effect(LibraryService, makeLibraryService(file));
}
