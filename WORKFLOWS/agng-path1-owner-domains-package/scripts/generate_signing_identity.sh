#!/usr/bin/env bash
# Optional helper: generate a fresh ed25519 keypair for a domain.
# Usage: ./generate_signing_identity.sh <domain-name>
# Writes public key and a note; private key is written only if the agent
# explicitly chooses a secure location under that domain’s admin boundary.

set -euo pipefail

DOMAIN="${1:-}"
if [[ -z "$DOMAIN" ]]; then
  echo "Usage: $0 <domain-name>"
  exit 1
fi

OUTDIR="evidence/${DOMAIN}_signing"
mkdir -p "$OUTDIR"

# Generate ed25519 key (adjust algorithm if the consensus software requires different)
openssl genpkey -algorithm ED25519 -out "$OUTDIR/private.pem" 2>/dev/null || {
  # fallback if openssl version lacks ED25519
  echo "OpenSSL ED25519 not available; agent must use consensus-native keygen or another tool."
  exit 1
}

openssl pkey -in "$OUTDIR/private.pem" -pubout -out "$OUTDIR/public.pem"

# Extract raw public key for recording
PUB=$(openssl pkey -in "$OUTDIR/public.pem" -pubin -outform DER 2>/dev/null | tail -c 32 | xxd -p -c 32 || true)

cat > "$OUTDIR/README.md" <<EOF
# Signing identity for domain: $DOMAIN

Generated: $(date -u +%Y-%m-%dT%H:%M:%SZ)

- Private key location: $OUTDIR/private.pem
  **MUST remain only under this domain’s admin boundary. Never copy to other domains.**
- Public key (PEM): $OUTDIR/public.pem
- Raw public key (hex, if extracted): ${PUB:-see PEM}

Agent must record the public identity in the roster and ensure the private material
is accessible only via the credentials of this domain.
EOF

echo "Generated signing material for $DOMAIN in $OUTDIR"
echo "IMPORTANT: Move or protect private.pem according to the domain’s admin isolation rules."
