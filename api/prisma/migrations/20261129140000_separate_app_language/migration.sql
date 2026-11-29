BEGIN;

ALTER TABLE "user_preferences" ADD COLUMN "appLanguage" TEXT;

-- Preserve the previous UI language while leaving translation preferences intact.
UPDATE "user_preferences"
SET "appLanguage" = "preferredLanguage"
WHERE "preferredLanguage" IN ('en', 'es', 'pt', 'fr', 'de', 'it', 'nl', 'pl', 'sv', 'el', 'tr', 'ru', 'uk', 'hi', 'bn', 'pa', 'gu', 'mr', 'ta', 'te', 'kn', 'ml', 'th', 'vi', 'id', 'ms', 'tl', 'ko', 'ja', 'zh-CN', 'zh-TW', 'sw');

COMMIT;
