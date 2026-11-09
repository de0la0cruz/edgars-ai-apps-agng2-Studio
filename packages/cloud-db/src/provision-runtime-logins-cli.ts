import { parseCloudDeploymentEnvironment } from "./environment.js";
import {
  CloudRuntimeLoginKinds,
  provisionCloudRuntimeLogins,
  type CloudRuntimePasswords,
} from "./provision-runtime-logins.js";

const adminUrl = process.env.CLOUD_DATABASE_URL_ADMIN;
if (!adminUrl) throw new Error("CLOUD_DATABASE_URL_ADMIN is required");
const supabaseProjectUrl = process.env.CLOUD_SUPABASE_PROJECT_URL;
if (!supabaseProjectUrl) throw new Error("CLOUD_SUPABASE_PROJECT_URL is required");
const environment = parseCloudDeploymentEnvironment(process.env.CLOUD_DEPLOYMENT_ENVIRONMENT);

const passwordVariableByKind = {
  portal: "CLOUD_PORTAL_DATABASE_PASSWORD",
  bridge: "CLOUD_BRIDGE_DATABASE_PASSWORD",
  retention: "CLOUD_RETENTION_DATABASE_PASSWORD",
  deletion: "CLOUD_DELETION_DATABASE_PASSWORD",
  ownerExport: "CLOUD_OWNER_EXPORT_DATABASE_PASSWORD",
} as const;
const passwordEntries = CloudRuntimeLoginKinds.map((kind) => {
  const variable = passwordVariableByKind[kind];
  const value = process.env[variable];
  if (!value) throw new Error(`${variable} is required`);
  return [kind, value] as const;
});
const passwords = Object.fromEntries(passwordEntries) as unknown as CloudRuntimePasswords;

const specs = await provisionCloudRuntimeLogins({
  adminUrl,
  supabaseProjectUrl,
  environment,
  passwords,
});
process.stdout.write(
  `provisioned ${environment} runtime login roles: ${specs.map((spec) => spec.loginRole).join(", ")}\n`,
);
