import { Database } from "bun:sqlite";
import { link, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

export async function migrateLibrary(from: string, to: string) {
  const source = join(from, "library.sqlite");
  const destination = join(to, "library.sqlite");
  if (
    (await Bun.file(destination).exists()) ||
    !(await Bun.file(source).exists())
  )
    return;

  await mkdir(to, { recursive: true });
  const temporary = await mkdtemp(join(to, ".library-migration-"));
  try {
    const snapshot = join(temporary, "library.sqlite");
    // Take a consistent SQLite snapshot, including any committed WAL writes.
    const database = new Database(source, { readonly: true });
    try {
      database.run("VACUUM INTO ?", [snapshot]);
    } finally {
      database.close();
    }

    // Publish the complete snapshot without overwriting a newer library.
    try {
      await link(snapshot, destination);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
