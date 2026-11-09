import { cloudEnvironmentNames, type CloudDeploymentEnvironment } from "./environment.js";

export const CloudRuntimeLoginKinds = [
  "portal",
  "bridge",
  "retention",
  "deletion",
  "ownerExport",
] as const;
export type CloudRuntimeLoginKind = (typeof CloudRuntimeLoginKinds)[number];

export interface CloudRuntimeLoginSpec {
  readonly kind: CloudRuntimeLoginKind;
  readonly loginRole: string;
  readonly groupRole: string;
}

export type CloudRuntimePasswords = Readonly<Record<CloudRuntimeLoginKind, string>>;

export function cloudRuntimeLoginSpecs(
  environment: CloudDeploymentEnvironment,
): readonly CloudRuntimeLoginSpec[] {
  const names = cloudEnvironmentNames(environment);
  const prefix = environment === "preview" ? "agng_preview" : "agng_production";
  return [
    { kind: "portal", loginRole: `${prefix}_portal_login`, groupRole: names.portalRole },
    { kind: "bridge", loginRole: `${prefix}_bridge_login`, groupRole: names.bridgeRole },
    { kind: "retention", loginRole: `${prefix}_retention_login`, groupRole: names.retentionRole },
    {
      kind: "deletion",
      loginRole: `${prefix}_deletion_login`,
      groupRole: names.deletionMaintenanceRole,
    },
    {
      kind: "ownerExport",
      loginRole: `${prefix}_owner_export_login`,
      groupRole: names.ownerExportRole,
    },
  ];
}

export function validateCloudRuntimePassword(value: string, kind: CloudRuntimeLoginKind): void {
  if (value.length < 32 || value.length > 1_024 || /[\u0000\r\n]/u.test(value)) {
    throw new Error(`${kind} runtime password must be 32-1024 characters without line breaks`);
  }
}
