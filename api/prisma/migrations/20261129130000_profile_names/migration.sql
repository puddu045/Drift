BEGIN;

-- Preserve names and fill legacy blank values before removing the handle.
UPDATE "user_profiles"
SET "displayName" = "username"
WHERE "displayName" IS NULL OR "displayName" ~ '^[[:space:]]*$';

DROP INDEX "user_profiles_username_key";
ALTER TABLE "user_profiles" DROP COLUMN "username";

COMMIT;
