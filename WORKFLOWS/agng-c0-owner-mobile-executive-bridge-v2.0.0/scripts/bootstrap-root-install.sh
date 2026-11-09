#!/bin/sh
set -eu

# Stage 0 contains no package imports. The Owner first copies this script to a
# root-owned path and verifies its SHA-256 with macOS system shasum. Only that
# root-owned copy may run. It copies untrusted inputs to a private root staging
# directory, verifies exact bytes/file-set there, then invokes the verified
# installed Node/package for Stage 1.

umask 077
PATH=/usr/bin:/bin:/usr/sbin:/sbin
export PATH

fail() { printf '%s\n' "ROOT_BOOTSTRAP_FAILED:$1" >&2; exit 1; }
need() { [ -n "${2:-}" ] || fail "MISSING_$1"; }
no_acl() { /bin/ls -lde "$1" | /usr/bin/grep -Eq '^[[:space:]]*[0-9]+:' && fail "ACL_PRESENT:$1" || true; }

CANDIDATE=""; EXPECTED_MANIFEST=""; NODE_SOURCE=""; EXPECTED_NODE=""
EXPECTED_NODE_VERSION=""; EXPECTED_ARCH=""; PLAN_SOURCE=""; EXPECTED_PLAN=""
PUBLIC_KEY_SOURCE=""; EFFECT_REGISTRY_SOURCE=""; EXPECTED_EFFECT_REGISTRY=""; EXPECTED_BOOTSTRAP=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --candidate) CANDIDATE=${2:-}; shift 2 ;;
    --expected-manifest-sha256) EXPECTED_MANIFEST=${2:-}; shift 2 ;;
    --node-source) NODE_SOURCE=${2:-}; shift 2 ;;
    --expected-node-sha256) EXPECTED_NODE=${2:-}; shift 2 ;;
    --expected-node-version) EXPECTED_NODE_VERSION=${2:-}; shift 2 ;;
    --expected-architecture) EXPECTED_ARCH=${2:-}; shift 2 ;;
    --plan) PLAN_SOURCE=${2:-}; shift 2 ;;
    --expected-plan-sha256) EXPECTED_PLAN=${2:-}; shift 2 ;;
    --public-key) PUBLIC_KEY_SOURCE=${2:-}; shift 2 ;;
    --effect-registry) EFFECT_REGISTRY_SOURCE=${2:-}; shift 2 ;;
    --expected-effect-registry-sha256) EXPECTED_EFFECT_REGISTRY=${2:-}; shift 2 ;;
    --expected-bootstrap-sha256) EXPECTED_BOOTSTRAP=${2:-}; shift 2 ;;
    *) fail "UNKNOWN_ARGUMENT" ;;
  esac
done
for pair in "CANDIDATE:$CANDIDATE" "EXPECTED_MANIFEST:$EXPECTED_MANIFEST" "NODE_SOURCE:$NODE_SOURCE" "EXPECTED_NODE:$EXPECTED_NODE" "EXPECTED_NODE_VERSION:$EXPECTED_NODE_VERSION" "EXPECTED_ARCH:$EXPECTED_ARCH" "PLAN_SOURCE:$PLAN_SOURCE" "EXPECTED_PLAN:$EXPECTED_PLAN" "PUBLIC_KEY_SOURCE:$PUBLIC_KEY_SOURCE" "EFFECT_REGISTRY_SOURCE:$EFFECT_REGISTRY_SOURCE" "EXPECTED_EFFECT_REGISTRY:$EXPECTED_EFFECT_REGISTRY" "EXPECTED_BOOTSTRAP:$EXPECTED_BOOTSTRAP"; do need "${pair%%:*}" "${pair#*:}"; done
[ "$(/usr/bin/id -u)" = 0 ] || fail OWNER_ROOT_REQUIRED
case "$EXPECTED_MANIFEST$EXPECTED_NODE$EXPECTED_PLAN$EXPECTED_EFFECT_REGISTRY$EXPECTED_BOOTSTRAP" in *[!0-9a-f]*) fail MALFORMED_EXPECTED_DIGEST;; esac
[ ${#EXPECTED_MANIFEST} -eq 64 ] && [ ${#EXPECTED_NODE} -eq 64 ] && [ ${#EXPECTED_PLAN} -eq 64 ] && [ ${#EXPECTED_EFFECT_REGISTRY} -eq 64 ] && [ ${#EXPECTED_BOOTSTRAP} -eq 64 ] || fail MALFORMED_EXPECTED_DIGEST

SELF_DIR=$(CDPATH= cd -P "$(/usr/bin/dirname "$0")" && /bin/pwd -P)
SELF="$SELF_DIR/$(/usr/bin/basename "$0")"
[ ! -L "$0" ] || fail BOOTSTRAP_SYMLINK_FORBIDDEN
case "$SELF" in /var/root/*|/usr/local/sbin/*) : ;; *) fail BOOTSTRAP_PATH_NOT_ROOT_CONTROLLED;; esac
[ "$(/usr/bin/stat -f %u "$SELF")" = 0 ] || fail BOOTSTRAP_NOT_ROOT_OWNED
SELF_MODE=$(/usr/bin/stat -f %OLp "$SELF")
[ $((0$SELF_MODE & 022)) -eq 0 ] || fail BOOTSTRAP_WRITABLE_BY_NONROOT
no_acl "$SELF"; no_acl "$(/usr/bin/dirname "$SELF")"
[ "$(/usr/bin/shasum -a 256 "$SELF" | /usr/bin/awk '{print $1}')" = "$EXPECTED_BOOTSTRAP" ] || fail BOOTSTRAP_DIGEST_MISMATCH

[ -d "$CANDIDATE" ] && [ ! -L "$CANDIDATE" ] && [ -f "$CANDIDATE/MANIFEST.sha256" ] || fail CANDIDATE_UNAVAILABLE
[ -f "$NODE_SOURCE" ] && [ ! -L "$NODE_SOURCE" ] && [ "$(/usr/bin/stat -f %l "$NODE_SOURCE")" = 1 ] && [ -f "$PLAN_SOURCE" ] && [ -f "$PUBLIC_KEY_SOURCE" ] && [ -f "$EFFECT_REGISTRY_SOURCE" ] && [ ! -L "$EFFECT_REGISTRY_SOURCE" ] || fail INPUT_UNAVAILABLE
[ "$(/usr/bin/stat -f %u "$NODE_SOURCE")" = 0 ] || fail NODE_SOURCE_NOT_ROOT_OWNED
NODE_MODE=$(/usr/bin/stat -f %OLp "$NODE_SOURCE")
[ $((0$NODE_MODE & 022)) -eq 0 ] || fail NODE_SOURCE_WRITABLE_BY_NONROOT
no_acl "$NODE_SOURCE"

STAGE=$(/usr/bin/mktemp -d /private/tmp/agng-owner-mobile-bootstrap.XXXXXX)
trap '/bin/rm -rf "$STAGE"' EXIT HUP INT TERM
/bin/mkdir -m 0700 "$STAGE/package" "$STAGE/inputs"
if /usr/bin/find "$CANDIDATE" \( -type l -o \( ! -type d ! -type f \) \) -print | /usr/bin/grep -q .; then fail CANDIDATE_NONREGULAR_ENTRY_FORBIDDEN; fi
/usr/bin/ditto --norsrc --noqtn "$CANDIDATE" "$STAGE/package"
/bin/cp -p "$NODE_SOURCE" "$STAGE/inputs/node"
/bin/cp -p "$PLAN_SOURCE" "$STAGE/inputs/root-stage-plan.json"
/bin/cp -p "$PUBLIC_KEY_SOURCE" "$STAGE/inputs/bridge-key.pub"
/bin/cp -p "$EFFECT_REGISTRY_SOURCE" "$STAGE/inputs/effect-registry.v2.json"
/usr/sbin/chown -R root:wheel "$STAGE"
/bin/chmod -RN "$STAGE" 2>/dev/null || true

[ "$(/usr/bin/shasum -a 256 "$STAGE/package/MANIFEST.sha256" | /usr/bin/awk '{print $1}')" = "$EXPECTED_MANIFEST" ] || fail MANIFEST_IDENTITY_MISMATCH
[ "$(/usr/bin/shasum -a 256 "$STAGE/inputs/node" | /usr/bin/awk '{print $1}')" = "$EXPECTED_NODE" ] || fail NODE_DIGEST_MISMATCH
[ "$(/usr/bin/shasum -a 256 "$STAGE/inputs/root-stage-plan.json" | /usr/bin/awk '{print $1}')" = "$EXPECTED_PLAN" ] || fail PLAN_DIGEST_MISMATCH
[ "$(/usr/bin/shasum -a 256 "$STAGE/inputs/effect-registry.v2.json" | /usr/bin/awk '{print $1}')" = "$EXPECTED_EFFECT_REGISTRY" ] || fail EFFECT_REGISTRY_DIGEST_MISMATCH

/usr/bin/awk 'BEGIN{ok=1} !/^[0-9a-f]{64}  [A-Za-z0-9._\/-]+$/{ok=0} $2 ~ /(^\/|\.\.|\/\/)/{ok=0} END{exit ok?0:1}' "$STAGE/package/MANIFEST.sha256" || fail MANIFEST_FORMAT_INVALID
(cd "$STAGE/package" && /usr/bin/shasum -a 256 -c MANIFEST.sha256 >/dev/null) || fail PACKAGE_DIGEST_MISMATCH
/usr/bin/awk '{print $2}' "$STAGE/package/MANIFEST.sha256" | /usr/bin/sort > "$STAGE/expected-files"
(cd "$STAGE/package" && /usr/bin/find . -type f ! -name MANIFEST.sha256 -print | /usr/bin/sed 's#^\./##' | /usr/bin/sort) > "$STAGE/actual-files"
/usr/bin/cmp -s "$STAGE/expected-files" "$STAGE/actual-files" || fail PACKAGE_FILE_SET_MISMATCH
if /usr/bin/find "$STAGE/package" -type l -o ! -type d ! -type f | /usr/bin/grep -q .; then fail PACKAGE_NONREGULAR_ENTRY; fi
while IFS= read -r rel; do [ "$(/usr/bin/stat -f %l "$STAGE/package/$rel")" = 1 ] || fail PACKAGE_HARDLINK_FORBIDDEN; done < "$STAGE/expected-files"

OBSERVED_VERSION=$($STAGE/inputs/node --version) || fail NODE_EXECUTION_FAILED
OBSERVED_ARCH=$($STAGE/inputs/node -p process.arch) || fail NODE_ARCH_READ_FAILED
[ "$OBSERVED_VERSION" = "$EXPECTED_NODE_VERSION" ] && [ "$OBSERVED_ARCH" = "$EXPECTED_ARCH" ] || fail NODE_RUNTIME_IDENTITY_MISMATCH
if [ -x /usr/bin/otool ]; then
  /usr/bin/otool -L "$STAGE/inputs/node" | /usr/bin/tail -n +2 | /usr/bin/awk '{print $1}' | while IFS= read -r dep; do case "$dep" in /usr/lib/*|/System/Library/*) : ;; *) fail NODE_NON_SYSTEM_DYNAMIC_DEPENDENCY;; esac; done
fi

INSTALL_ROOT=/usr/local/libexec/agng-owner-mobile-executive-bridge-v2.0.0
[ ! -e "$INSTALL_ROOT" ] || fail INSTALL_ROOT_ALREADY_EXISTS
for parent in /usr /usr/local /usr/local/libexec; do
  if [ ! -e "$parent" ]; then /bin/mkdir "$parent"; /usr/sbin/chown root:wheel "$parent"; /bin/chmod 0755 "$parent"; fi
  [ ! -L "$parent" ] && [ -d "$parent" ] && [ "$(/usr/bin/stat -f %u "$parent")" = 0 ] || fail INSTALL_ANCESTOR_NOT_ROOT_CONTROLLED
  PARENT_MODE=$(/usr/bin/stat -f %OLp "$parent")
  [ $((0$PARENT_MODE & 022)) -eq 0 ] || fail INSTALL_ANCESTOR_WRITABLE_BY_NONROOT
  no_acl "$parent"
done
/bin/mkdir "$INSTALL_ROOT"
/usr/bin/ditto --norsrc --noqtn "$STAGE/package" "$INSTALL_ROOT"
/bin/mkdir -m 0555 "$INSTALL_ROOT/runtime"
/bin/cp "$STAGE/inputs/node" "$INSTALL_ROOT/runtime/node"
/usr/sbin/chown -R root:wheel "$INSTALL_ROOT"
/usr/bin/find "$INSTALL_ROOT" -type d -exec /bin/chmod 0555 {} \;
/usr/bin/find "$INSTALL_ROOT" -type f -exec /bin/chmod 0444 {} \;
/bin/chmod 0555 "$INSTALL_ROOT/runtime/node" "$INSTALL_ROOT/src/cli.mjs" "$INSTALL_ROOT/scripts/forced-command.sh" "$INSTALL_ROOT/scripts/root-stage-gateway.mjs"
/bin/chmod -RN "$INSTALL_ROOT" 2>/dev/null || true

BASE_PARENT=$(CDPATH= cd -P /var/db && /bin/pwd -P)
[ -d "$BASE_PARENT" ] && [ ! -L "$BASE_PARENT" ] && [ "$(/usr/bin/stat -f %u "$BASE_PARENT")" = 0 ] || fail STATE_PARENT_NOT_ROOT_CONTROLLED
BASE_PARENT_MODE=$(/usr/bin/stat -f %OLp "$BASE_PARENT")
[ $((0$BASE_PARENT_MODE & 022)) -eq 0 ] || fail STATE_PARENT_WRITABLE_BY_NONROOT
no_acl "$BASE_PARENT"
BASE=/var/db/agng-owner-mobile-bridge
[ ! -e "$BASE" ] && [ ! -L "$BASE" ] || fail STATE_ROOT_ALREADY_EXISTS_REQUIRES_RECONCILIATION
/bin/mkdir "$BASE"
/usr/sbin/chown root:wheel "$BASE"
/bin/chmod 0750 "$BASE"
/bin/chmod -N "$BASE" 2>/dev/null || true
/bin/mkdir "$BASE/bootstrap-inputs"
/usr/sbin/chown -R root:wheel "$BASE/bootstrap-inputs"
/bin/chmod 0700 "$BASE/bootstrap-inputs"
/bin/cp "$STAGE/inputs/root-stage-plan.json" "$BASE/bootstrap-inputs/root-stage-plan.json"
/bin/cp "$STAGE/inputs/bridge-key.pub" "$BASE/bootstrap-inputs/bridge-key.pub"
/bin/cp "$STAGE/inputs/effect-registry.v2.json" "$BASE/bootstrap-inputs/effect-registry.v2.json"
/bin/chmod 0400 "$BASE/bootstrap-inputs/root-stage-plan.json" "$BASE/bootstrap-inputs/bridge-key.pub" "$BASE/bootstrap-inputs/effect-registry.v2.json"

exec "$INSTALL_ROOT/runtime/node" "$INSTALL_ROOT/scripts/root-stage-gateway.mjs" \
  --plan "$BASE/bootstrap-inputs/root-stage-plan.json" \
  --public-key "$BASE/bootstrap-inputs/bridge-key.pub" \
  --effect-registry "$BASE/bootstrap-inputs/effect-registry.v2.json"
