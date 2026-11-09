export const CloudDeploymentEnvironments = ["preview", "production"] as const;
export type CloudDeploymentEnvironment = (typeof CloudDeploymentEnvironments)[number];

export interface CloudEnvironmentNames {
  readonly environment: CloudDeploymentEnvironment;
  readonly controlSchema: string;
  readonly privateSchema: string;
  readonly schemaOwnerRole: string;
  readonly migrationRole: string;
  readonly portalRole: string;
  readonly bridgeRole: string;
  readonly retentionRole: string;
  readonly deletionMaintenanceRole: string;
  readonly ownerExportRole: string;
  readonly advisoryLock: string;
}

export function parseCloudDeploymentEnvironment(
  value: string | undefined,
): CloudDeploymentEnvironment {
  if (value !== "preview" && value !== "production") {
    throw new Error("CLOUD_DEPLOYMENT_ENVIRONMENT must be exactly preview or production");
  }
  return value;
}

export function cloudEnvironmentNames(
  environment: CloudDeploymentEnvironment,
): CloudEnvironmentNames {
  const prefix = environment === "preview" ? "agng_preview" : "agng_production";
  return {
    environment,
    controlSchema: `${prefix}_control`,
    privateSchema: `${prefix}_private`,
    schemaOwnerRole: `${prefix}_owner`,
    migrationRole: `${prefix}_migrator`,
    portalRole: `${prefix}_portal`,
    bridgeRole: `${prefix}_bridge`,
    retentionRole: `${prefix}_retention`,
    deletionMaintenanceRole: `${prefix}_deletion`,
    ownerExportRole: `${prefix}_owner_export`,
    advisoryLock: `${prefix}_migrations`,
  };
}

/** Materializes one checksummed canonical history; no environment-specific copy exists. */
export function materializeCloudSql(
  source: string,
  environment: CloudDeploymentEnvironment,
): string {
  const names = cloudEnvironmentNames(environment);
  const replacements = [
    ["cloud_owner_export_runtime", names.ownerExportRole],
    ["cloud_deletion_maintenance_runtime", names.deletionMaintenanceRole],
    ["cloud_bridge_gateway_runtime", names.bridgeRole],
    ["cloud_retention_runtime", names.retentionRole],
    ["cloud_portal_runtime", names.portalRole],
    ["cloud_schema_owner", names.schemaOwnerRole],
    ["cloud_migration", names.migrationRole],
    ["cloud_control", names.controlSchema],
    ["cloud_private", names.privateSchema],
  ] as const;
  let materialized = source;
  for (const [canonical, concrete] of replacements) {
    materialized = materialized.replaceAll(canonical, concrete);
  }
  return materialized;
}

export function assertCloudSqlEnvironmentIsolation(
  source: string,
  environment: CloudDeploymentEnvironment,
): void {
  const current = cloudEnvironmentNames(environment);
  const opposite = cloudEnvironmentNames(environment === "preview" ? "production" : "preview");
  if (source.includes(opposite.controlSchema) || source.includes(opposite.privateSchema)) {
    throw new Error(`${environment} SQL references the opposite environment`);
  }
  const unresolved = [
    "cloud_control",
    "cloud_private",
    "cloud_schema_owner",
    "cloud_migration",
    "cloud_portal_runtime",
    "cloud_bridge_gateway_runtime",
    "cloud_retention_runtime",
    "cloud_deletion_maintenance_runtime",
    "cloud_owner_export_runtime",
  ].find((token) => source.includes(token));
  if (unresolved !== undefined) {
    throw new Error(`${environment} SQL contains unresolved token ${unresolved}`);
  }
  if (!source.includes(current.privateSchema) && !source.includes(current.controlSchema)) {
    throw new Error(`${environment} SQL contains no environment namespace`);
  }
}
