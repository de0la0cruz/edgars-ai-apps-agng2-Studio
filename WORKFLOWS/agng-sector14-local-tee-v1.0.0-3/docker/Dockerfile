ARG NODE_BASE_IMAGE
FROM ${NODE_BASE_IMAGE}

LABEL org.opencontainers.image.title="AGNG Sector 14 isolated verifier" \
      org.opencontainers.image.version="1.0.0" \
      org.opencontainers.image.description="Schema, digest, and signature verifier; not a TEE or key custodian"

WORKDIR /app
COPY --chown=node:node docker/verifier.mjs /app/verifier.mjs
COPY --chown=node:node src /app/src

USER node
ENTRYPOINT ["node", "/app/verifier.mjs"]
