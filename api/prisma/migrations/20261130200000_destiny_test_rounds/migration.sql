CREATE TABLE "destiny_test_rounds" (
  "userId" UUID PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "day" DATE NOT NULL,
  "questionSlot" INTEGER NOT NULL,
  FOREIGN KEY ("day", "questionSlot") REFERENCES "destiny_days"("day", "questionSlot") ON DELETE CASCADE ON UPDATE CASCADE
);
