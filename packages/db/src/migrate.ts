import { fileURLToPath, pathToFileURL } from "node:url";

import { migrate } from "drizzle-orm/postgres-js/migrator";

import { createDatabase, databaseUrlFromEnvironment } from "./client.js";

export async function migrateDatabase(): Promise<void> {
  const handle = createDatabase(databaseUrlFromEnvironment(), {
    applicationName: "agng-db-migrate",
    maxConnections: 1,
  });
  let lockHeld = false;
  try {
    await handle.client`select pg_advisory_lock(hashtextextended('agng-local-migrations-v1', 0))`;
    lockHeld = true;
    const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));
    await migrate(handle.db, { migrationsFolder });
    process.stdout.write("Database migrations are current.\n");
  } finally {
    if (lockHeld) {
      await handle.client`
        select pg_advisory_unlock(hashtextextended('agng-local-migrations-v1', 0))
      `.catch(() => undefined);
    }
    await handle.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await migrateDatabase();
}
