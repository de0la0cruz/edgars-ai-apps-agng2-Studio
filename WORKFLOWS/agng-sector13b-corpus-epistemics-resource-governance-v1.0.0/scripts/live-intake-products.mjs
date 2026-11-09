/**
 * Live S13B-08 profiles are create-once intake products, not seated
 * package members. README.md stays manifested. Do not absorb {lens}/*.json
 * into MANIFEST.sha256.
 */
export function isLiveIsolatedProfileProduct(relpath) {
  return /^isolated-profiles\/[^/]+\/.+\.json$/.test(String(relpath || "").replaceAll("\\", "/"));
}
