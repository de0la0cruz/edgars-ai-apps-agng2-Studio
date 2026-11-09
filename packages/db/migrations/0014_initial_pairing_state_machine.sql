ALTER TABLE "cloud_pairing_ceremonies"
  DROP CONSTRAINT "cloud_pairing_ceremonies_challenge_ck",
  DROP CONSTRAINT "cloud_pairing_ceremonies_confirmed_row_ck",
  DROP CONSTRAINT "cloud_pairing_ceremonies_consumption_ck";
--> statement-breakpoint
ALTER TABLE "cloud_pairing_ceremonies"
  ADD CONSTRAINT "cloud_pairing_ceremonies_challenge_ck"
  CHECK (("challenge_id" IS NULL) = ("challenge_sha256" IS NULL)
    AND ("challenge_id" IS NULL) = ("challenge_expires_at" IS NULL)
    AND ("challenge_sha256" IS NULL OR "challenge_sha256" ~ '^[a-f0-9]{64}$')
    AND ("proof_sha256" IS NULL OR "proof_sha256" ~ '^[a-f0-9]{64}$')
    AND (("ceremony_kind" = 'pair' AND "proof_sha256" IS NULL)
      OR ("ceremony_kind" IN ('rotate','re_pair')
        AND ("confirmation_receipt" IS NULL OR "proof_sha256" IS NOT NULL)
        AND ("status" IN ('pending','expired','cancelled','failed')
          OR "challenge_id" IS NOT NULL)))),
  ADD CONSTRAINT "cloud_pairing_ceremonies_confirmed_row_ck"
  CHECK (("ceremony_kind" = 'pair' AND "confirmed_device_row_version" IS NULL)
    OR ("ceremony_kind" IN ('rotate','re_pair')
      AND (("confirmation_receipt" IS NULL) = ("confirmed_device_row_version" IS NULL))
      AND ("confirmed_device_row_version" IS NULL OR "confirmed_device_row_version" >= 0))),
  ADD CONSTRAINT "cloud_pairing_ceremonies_consumption_ck"
  CHECK (("confirmation_receipt" IS NULL) = ("confirmation_receipt_sha256" IS NULL)
    AND ("confirmation_receipt" IS NULL) = ("cloud_activated_at" IS NULL)
    AND (("status" IN ('local_staged','consumed')) = ("local_staged_at" IS NOT NULL))
    AND (("ceremony_kind" = 'pair'
        AND "status" <> 'cloud_activated'
        AND (("confirmation_receipt" IS NOT NULL)
          = ("status" IN ('paired','local_staged','consumed')))
        AND (("confirmation_receipt" IS NULL) = ("consumed_at" IS NULL)))
      OR ("ceremony_kind" IN ('rotate','re_pair')
        AND "status" <> 'paired'
        AND (("confirmation_receipt" IS NOT NULL)
          = ("status" IN ('cloud_activated','local_staged','consumed')))
        AND (("status" = 'consumed') = ("consumed_at" IS NOT NULL)))));
