import { Database } from "bun:sqlite";
import { readdir, realpath, stat } from "node:fs/promises";
import { basename, extname, join, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
export type Track = {
  id: string;
  artist: string;
  title: string;
  path: string;
  format: string;
};
const formats = new Set([
  ".mp3",
  ".m4a",
  ".flac",
  ".wav",
  ".ogg",
  ".aac",
  ".aiff",
]);
export class Library {
  db: Database;
  constructor(file: string) {
    this.db = new Database(file);
    this.db.run(
      "CREATE TABLE IF NOT EXISTS tracks (id TEXT PRIMARY KEY, artist TEXT NOT NULL, title TEXT NOT NULL, path TEXT UNIQUE NOT NULL, format TEXT NOT NULL)",
    );
  }
  all(): Track[] {
    return this.db
      .query("SELECT * FROM tracks ORDER BY artist,title,path")
      .all() as Track[];
  }
  get(id: string): Track | undefined {
    return this.db.query("SELECT * FROM tracks WHERE id=?").get(id) as
      | Track
      | undefined;
  }
  async import(paths: string[], asOneArtist = false) {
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
      for (const e of await readdir(folder, { withFileTypes: true })) {
        if (e.name.startsWith(".")) continue;
        const path = join(folder, e.name);
        if (e.isDirectory()) await walk(path, artist, depth + 1);
        else if (e.isFile()) add(path, artist);
      }
    };
    for (const input of paths) {
      try {
        if (!isAbsolute(input))
          throw Error("An absolute source path is required");
        const path = await realpath(input);
        const s = await stat(path);
        if (s.isFile()) {
          add(path, basename(join(path, "..")));
          continue;
        }
        if (!s.isDirectory()) continue;
        const entries = (await readdir(path, { withFileTypes: true })).filter(
          (entry) => !entry.name.startsWith("."),
        );
        const directTracks = entries.some(
          (e) => e.isFile() && formats.has(extname(e.name).toLowerCase()),
        );
        if (asOneArtist || directTracks) await walk(path, basename(path));
        else
          for (const e of entries)
            if (e.isDirectory()) await walk(join(path, e.name), e.name);
      } catch (error) {
        errors.push(
          `${input}: ${error instanceof Error ? error.message : error}`,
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
