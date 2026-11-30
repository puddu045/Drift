BEGIN;

ALTER TABLE "destiny_answers" DROP CONSTRAINT "destiny_answers_day_fkey";
ALTER TABLE "destiny_days" DROP CONSTRAINT "destiny_days_pkey";
ALTER TABLE "destiny_days" ADD COLUMN "questionSlot" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "destiny_days" ADD CONSTRAINT "destiny_days_pkey" PRIMARY KEY ("day", "questionSlot");
ALTER TABLE "destiny_answers" ADD COLUMN "questionSlot" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "destiny_answers" ADD CONSTRAINT "destiny_answers_day_questionSlot_fkey"
    FOREIGN KEY ("day", "questionSlot") REFERENCES "destiny_days"("day", "questionSlot")
    ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
