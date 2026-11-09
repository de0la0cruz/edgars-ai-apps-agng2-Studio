import { pathToFileURL } from "node:url";

import { bootstrapWorkspace } from "./bootstrap.js";
import { createDatabase, databaseUrlFromEnvironment } from "./client.js";

export async function seedMockWorkspace(): Promise<void> {
  if (process.env.MOCK_EXTERNAL_SERVICES === "false") {
    throw new Error(
      "The deterministic demo seed is available only in mock external-services mode.",
    );
  }
  const handle = createDatabase(databaseUrlFromEnvironment(), {
    applicationName: "agng-db-seed",
    maxConnections: 1,
  });
  try {
    const result = await bootstrapWorkspace(handle.db, {
      email: "demo@agng.local",
      name: "AG:NG Demo User",
      workspaceName: "AG:NG Demo Corpus",
      workspaceSlug: "agng-demo",
    });
    process.stdout.write(
      `Seeded mock workspace ${result.workspaceSlug} (${result.tenantId}) for user ${result.userId}.\n`,
    );
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seedMockWorkspace();
}
