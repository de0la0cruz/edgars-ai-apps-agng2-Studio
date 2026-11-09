ALTER TABLE "cloud_pairing_ceremonies"
  ADD COLUMN "local_cleanup_completed_at" timestamptz,
  ADD COLUMN "terminal_resolution_receipt" jsonb,
  ADD COLUMN "terminal_resolution_receipt_sha256" text;

ALTER TABLE "cloud_pairing_ceremonies"
  ADD CONSTRAINT "cloud_pairing_ceremonies_cleanup_ck"
  CHECK (
    ("terminal_resolution_receipt" IS NULL)
      = ("terminal_resolution_receipt_sha256" IS NULL)
    AND (
      "terminal_resolution_receipt_sha256" IS NULL
      OR "terminal_resolution_receipt_sha256" ~ '^[a-f0-9]{64}$'
    )
    AND (
      "terminal_resolution_receipt" IS NULL
      OR (
        "status" IN ('cancelled', 'expired', 'failed')
        AND "local_cleanup_completed_at" IS NOT NULL
      )
    )
    AND (
      "status" NOT IN ('cancelled', 'expired', 'failed')
      OR ("local_cleanup_completed_at" IS NULL)
        = ("terminal_resolution_receipt" IS NULL)
    )
    AND (
      "local_cleanup_completed_at" IS NULL
      OR "status" IN ('consumed', 'cancelled', 'expired', 'failed')
    )
    AND (
      "local_cleanup_completed_at" IS NULL
      OR "status" <> 'consumed'
      OR (
        "confirmation_receipt" IS NOT NULL
        AND "confirmation_receipt_sha256" IS NOT NULL
        AND "cloud_activated_at" IS NOT NULL
        AND "local_staged_at" IS NOT NULL
        AND "consumed_at" IS NOT NULL
      )
    )
  );

CREATE INDEX "cloud_pairing_ceremonies_cleanup_pending_idx"
  ON "cloud_pairing_ceremonies" ("tenant_id", "ceremony_kind", "status")
  WHERE "local_cleanup_completed_at" IS NULL;
