export class TenantAccessError extends Error {
  public readonly code = "TENANT_ACCESS_DENIED";

  public constructor(message = "The requested resource is not available in this workspace.") {
    super(message);
    this.name = "TenantAccessError";
  }
}

export class ResourceNotFoundError extends Error {
  public readonly code = "RESOURCE_NOT_FOUND";

  public constructor(resource: string) {
    super(`${resource} was not found.`);
    this.name = "ResourceNotFoundError";
  }
}

export class AmbiguousSourceError extends Error {
  public readonly code = "AMBIGUOUS_SOURCE";

  public constructor(public readonly candidateIds: readonly string[]) {
    super("More than one source matches; an exact document selection is required.");
    this.name = "AmbiguousSourceError";
  }
}
