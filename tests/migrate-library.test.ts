import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateLibrary } from "../src/host/migrate-library";

test("migrates a live library once without modifying or overwriting either index", async () => {
  const root = await mkdtemp(join(tmpdir(), "nta-library-migration-"));
  const oldDir = join(root, "old");
  const newDir = join(root, "new");
  await mkdir(oldDir);
  const old = new Database(join(oldDir, "library.sqlite"));
  try {
    old.run("PRAGMA journal_mode=WAL");
    old.run("CREATE TABLE tracks (title TEXT)");
    old.run("INSERT INTO tracks VALUES (?)", ["Original track"]);

    await migrateLibrary(oldDir, newDir);
    const current = new Database(join(newDir, "library.sqlite"));
    try {
      const tracks = (db: Database) =>
        db.query("SELECT title FROM tracks").all();
      expect(tracks(current)).toEqual([{ title: "Original track" }]);

      current.run("INSERT INTO tracks VALUES (?)", ["New track"]);
      await migrateLibrary(oldDir, newDir);

      expect(tracks(current)).toEqual([
        { title: "Original track" },
        { title: "New track" },
      ]);
      expect(tracks(old)).toEqual([{ title: "Original track" }]);
    } finally {
      current.close();
    }
  } finally {
    old.close();
    await rm(root, { recursive: true, force: true });
  }
});
