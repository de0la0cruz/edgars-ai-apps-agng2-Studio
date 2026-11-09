/**
 * Neutral export boundary for the nine builder-image scanner projections that may enter release
 * evidence. This module deliberately imports nothing so scanner and verifier import order cannot
 * create a temporal-dead-zone dependency.
 */
export const BUILDER_IMAGE_PUBLIC_RESULT_FILES = Object.freeze(
  [
    "builder-image-advisory-closure.v1.json",
    "builder-image-acquisition.v1.json",
    "builder-image-closed-scanner-evidence.v1.json",
    "builder-image-license-inventory.v1.json",
    "builder-image-scanner-capsule.v1.json",
    "builder-image-scanner-execution.v1.json",
    "builder-image.sbom.v1.json",
    "invocation-builder-image-advisory-scan.v1.json",
    "invocation-builder-image-sbom.v1.json",
  ].sort(),
);

export const BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES = Object.freeze([
  "CLOSED_EXACT_BUILDER_IMAGE_SCAN_ZERO_FINDINGS_LICENSE_INPUT_SET_BOUND_NON_ACTIVATING",
  "CLOSED_EXACT_BUILDER_IMAGE_SCAN_NO_HIGHER_THAN_MODERATE_LICENSE_INPUT_SET_BOUND_NON_ACTIVATING",
]);

export const BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS =
  "COMPLETED_BUILDER_IMAGE_STATE_CLOSED_NON_ACTIVATING";
