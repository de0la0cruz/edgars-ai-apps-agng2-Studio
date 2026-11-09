import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

import { hashPassword } from "better-auth/crypto";

import { bootstrapWorkspace } from "./bootstrap.js";
import { createDatabase, databaseUrlFromEnvironment } from "./client.js";
import { accounts } from "./schema.js";

export async function createUserFromCommandLine(argv: readonly string[] = process.argv.slice(2)) {
  const parsed = parseArgs({
    args: [...argv],
    options: {
      email: { type: "string" },
      name: { type: "string" },
      workspace: { type: "string" },
      slug: { type: "string" },
      "password-env": { type: "string", default: "AGNG_INITIAL_PASSWORD" },
    },
    strict: true,
    allowPositionals: false,
  });
  const { email, name, workspace, slug, "password-env": passwordEnvironmentName } = parsed.values;
  if (!email || !name || !workspace) {
    throw new Error(
      'Usage: pnpm db:create-user -- --email user@example.com --name "User Name" --workspace "Private Corpus" [--slug private-corpus] [--password-env AGNG_INITIAL_PASSWORD]',
    );
  }
  if (!passwordEnvironmentName || !/^[A-Z][A-Z0-9_]{2,63}$/u.test(passwordEnvironmentName)) {
    throw new Error("--password-env must name an uppercase environment variable.");
  }
  const password = process.env[passwordEnvironmentName];
  if (!password || password.length < 12 || password.length > 128) {
    throw new Error(`${passwordEnvironmentName} must contain a 12–128 character initial password.`);
  }

  const handle = createDatabase(databaseUrlFromEnvironment(), {
    applicationName: "agng-create-user",
    maxConnections: 1,
  });
  try {
    const result = await bootstrapWorkspace(handle.db, {
      email,
      name,
      workspaceName: workspace,
      ...(slug ? { workspaceSlug: slug } : {}),
    });
    const passwordHash = await hashPassword(password);
    await handle.db
      .insert(accounts)
      .values({
        accountId: result.userId,
        providerId: "credential",
        userId: result.userId,
        password: passwordHash,
      })
      .onConflictDoUpdate({
        target: [accounts.providerId, accounts.accountId],
        set: { password: passwordHash, updatedAt: new Date() },
      });
    process.stdout.write(
      `Created workspace ${result.workspaceSlug} (${result.tenantId}) and credential account for user ${result.userId}.\n`,
    );
    return result;
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await createUserFromCommandLine();
}
