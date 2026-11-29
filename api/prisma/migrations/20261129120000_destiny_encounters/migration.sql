-- AlterEnum
ALTER TYPE "ReportTargetType" ADD VALUE 'destiny_answer';

-- AlterTable
ALTER TABLE "user_preferences" ADD COLUMN     "destinyReminderDay" DATE;

-- AlterTable
ALTER TABLE "reports" ADD COLUMN     "destinyAnswerId" UUID;

-- CreateTable
CREATE TABLE "destiny_questions" (
    "id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "destiny_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "destiny_days" (
    "day" DATE NOT NULL,
    "questionId" UUID NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "destiny_days_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "destiny_schedule" (
    "day" DATE NOT NULL,
    "questionId" UUID NOT NULL,

    CONSTRAINT "destiny_schedule_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "destiny_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "expiryDays" INTEGER NOT NULL DEFAULT 7,

    CONSTRAINT "destiny_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "destiny_answers" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "text" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "encounterId" UUID,
    "slot" INTEGER,
    "decision" BOOLEAN,
    "hiddenAt" TIMESTAMP(3),

    CONSTRAINT "destiny_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "destiny_encounters" (
    "id" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "connectionId" UUID,

    CONSTRAINT "destiny_encounters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "destiny_events" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "encounterId" UUID,
    "event" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "destiny_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "destiny_days_questionId_day_idx" ON "destiny_days"("questionId", "day");

-- CreateIndex
CREATE INDEX "destiny_answers_encounterId_expiresAt_day_idx" ON "destiny_answers"("encounterId", "expiresAt", "day");

-- CreateIndex
CREATE UNIQUE INDEX "destiny_answers_userId_day_key" ON "destiny_answers"("userId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "destiny_answers_encounterId_slot_key" ON "destiny_answers"("encounterId", "slot");

-- CreateIndex
CREATE INDEX "destiny_events_createdAt_idx" ON "destiny_events"("createdAt");

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_destinyAnswerId_fkey" FOREIGN KEY ("destinyAnswerId") REFERENCES "destiny_answers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "destiny_days" ADD CONSTRAINT "destiny_days_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "destiny_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "destiny_answers" ADD CONSTRAINT "destiny_answers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "destiny_answers" ADD CONSTRAINT "destiny_answers_day_fkey" FOREIGN KEY ("day") REFERENCES "destiny_days"("day") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "destiny_answers" ADD CONSTRAINT "destiny_answers_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "destiny_encounters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "destiny_events" ADD CONSTRAINT "destiny_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "destiny_events" ADD CONSTRAINT "destiny_events_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "destiny_encounters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "destiny_questions" ("id", "category", "text") VALUES
('ba500000-0000-4000-8000-000000000001', 'Life', 'What is a small thing that makes life beautiful?'),
('ba500000-0000-4000-8000-000000000002', 'Life', 'What ordinary moment made you feel especially alive?'),
('ba500000-0000-4000-8000-000000000003', 'Life', 'When do you feel most like yourself?'),
('ba500000-0000-4000-8000-000000000004', 'Life', 'What part of your day would you like to slow down?'),
('ba500000-0000-4000-8000-000000000005', 'Life', 'What is something you have learned to live without?'),
('ba500000-0000-4000-8000-000000000006', 'Life', 'What makes a place feel like home to you?'),
('ba500000-0000-4000-8000-000000000007', 'Life', 'Which everyday ritual would you miss most?'),
('ba500000-0000-4000-8000-000000000008', 'Life', 'What do you make time for even when life gets busy?'),
('ba500000-0000-4000-8000-000000000009', 'Life', 'What would a quieter life make room for?'),
('ba500000-0000-4000-8000-000000000010', 'Life', 'Which little luxury do you never take for granted?'),
('ba500000-0000-4000-8000-000000000011', 'Happiness', 'What does happiness look like to you?'),
('ba500000-0000-4000-8000-000000000012', 'Happiness', 'What unexpectedly lifted your spirits recently?'),
('ba500000-0000-4000-8000-000000000013', 'Happiness', 'When was the last time you laughed until it hurt?'),
('ba500000-0000-4000-8000-000000000014', 'Happiness', 'What small pleasure feels different in every season?'),
('ba500000-0000-4000-8000-000000000015', 'Happiness', 'What is a kind thing someone did that still makes you smile?'),
('ba500000-0000-4000-8000-000000000016', 'Happiness', 'What is a joy you discovered later than you expected?'),
('ba500000-0000-4000-8000-000000000017', 'Happiness', 'What do you enjoy more when you do it alone?'),
('ba500000-0000-4000-8000-000000000018', 'Happiness', 'What would a good day look like without spending money?'),
('ba500000-0000-4000-8000-000000000019', 'Happiness', 'Which sound makes you instantly happy?'),
('ba500000-0000-4000-8000-000000000020', 'Happiness', 'What did you enjoy before anyone taught you to be good at it?'),
('ba500000-0000-4000-8000-000000000021', 'Memories', 'What is a memory you wish you could experience again?'),
('ba500000-0000-4000-8000-000000000022', 'Memories', 'What scent takes you back to another time?'),
('ba500000-0000-4000-8000-000000000023', 'Memories', 'What conversation stayed with you longer than you expected?'),
('ba500000-0000-4000-8000-000000000024', 'Memories', 'What object would you keep for the story behind it?'),
('ba500000-0000-4000-8000-000000000025', 'Memories', 'Which goodbye was more meaningful than you realized at the time?'),
('ba500000-0000-4000-8000-000000000026', 'Memories', 'What memory feels like a photograph in your mind?'),
('ba500000-0000-4000-8000-000000000027', 'Memories', 'Which small adventure turned into a lasting memory?'),
('ba500000-0000-4000-8000-000000000028', 'Memories', 'What song reminds you of a particular chapter of your life?'),
('ba500000-0000-4000-8000-000000000029', 'Memories', 'What is the earliest moment you remember feeling proud?'),
('ba500000-0000-4000-8000-000000000030', 'Memories', 'What memory would you like to tell someone over a cup of tea?'),
('ba500000-0000-4000-8000-000000000031', 'Dreams', 'If fear did not exist, what would you do differently?'),
('ba500000-0000-4000-8000-000000000032', 'Dreams', 'What would you like to try purely out of curiosity?'),
('ba500000-0000-4000-8000-000000000033', 'Dreams', 'What dream would you pursue even if nobody heard about it?'),
('ba500000-0000-4000-8000-000000000034', 'Dreams', 'How would you spend a month with no obligations?'),
('ba500000-0000-4000-8000-000000000035', 'Dreams', 'What future moment do you find yourself imagining?'),
('ba500000-0000-4000-8000-000000000036', 'Dreams', 'What is one thing you hope to learn someday?'),
('ba500000-0000-4000-8000-000000000037', 'Dreams', 'What kind of place would you like to wake up in?'),
('ba500000-0000-4000-8000-000000000038', 'Dreams', 'What ambition have you quietly changed your mind about?'),
('ba500000-0000-4000-8000-000000000039', 'Dreams', 'What would you build if you could start tomorrow?'),
('ba500000-0000-4000-8000-000000000040', 'Dreams', 'What hope has been with you for a long time?'),
('ba500000-0000-4000-8000-000000000041', 'Relationships', 'What is something you wish someone understood about you?'),
('ba500000-0000-4000-8000-000000000042', 'Relationships', 'How do you know you can be yourself around someone?'),
('ba500000-0000-4000-8000-000000000043', 'Relationships', 'What makes an apology feel sincere to you?'),
('ba500000-0000-4000-8000-000000000044', 'Relationships', 'What kind of kindness is easiest for you to receive?'),
('ba500000-0000-4000-8000-000000000045', 'Relationships', 'Which quality do you value more now than you used to?'),
('ba500000-0000-4000-8000-000000000046', 'Relationships', 'How do you show someone you are paying attention?'),
('ba500000-0000-4000-8000-000000000047', 'Relationships', 'What does being dependable mean to you?'),
('ba500000-0000-4000-8000-000000000048', 'Relationships', 'What is one thing you appreciate about being alone?'),
('ba500000-0000-4000-8000-000000000049', 'Relationships', 'When did someone give you the space you needed?'),
('ba500000-0000-4000-8000-000000000050', 'Relationships', 'What do you wish people asked each other more often?'),
('ba500000-0000-4000-8000-000000000051', 'Personal growth', 'What belief about yourself have you outgrown?'),
('ba500000-0000-4000-8000-000000000052', 'Personal growth', 'What is something you are learning to do at your own pace?'),
('ba500000-0000-4000-8000-000000000053', 'Personal growth', 'What has become easier to say as you have grown?'),
('ba500000-0000-4000-8000-000000000054', 'Personal growth', 'Which mistake taught you something useful?'),
('ba500000-0000-4000-8000-000000000055', 'Personal growth', 'What would your younger self be surprised you can do?'),
('ba500000-0000-4000-8000-000000000056', 'Personal growth', 'What boundary has made your life gentler?'),
('ba500000-0000-4000-8000-000000000057', 'Personal growth', 'What would you like to give yourself permission to begin?'),
('ba500000-0000-4000-8000-000000000058', 'Personal growth', 'Which skill changed the way you see the world?'),
('ba500000-0000-4000-8000-000000000059', 'Personal growth', 'What do you no longer need to prove?'),
('ba500000-0000-4000-8000-000000000060', 'Personal growth', 'What do you do when a plan stops fitting who you are?'),
('ba500000-0000-4000-8000-000000000061', 'Philosophy', 'What makes a day feel worthwhile?'),
('ba500000-0000-4000-8000-000000000062', 'Philosophy', 'Does a moment need to be remembered to matter?'),
('ba500000-0000-4000-8000-000000000063', 'Philosophy', 'What would you never want convenience to replace?'),
('ba500000-0000-4000-8000-000000000064', 'Philosophy', 'When is changing your mind a kind of courage?'),
('ba500000-0000-4000-8000-000000000065', 'Philosophy', 'What do you think we owe to strangers?'),
('ba500000-0000-4000-8000-000000000066', 'Philosophy', 'Which question do you enjoy having no answer to?'),
('ba500000-0000-4000-8000-000000000067', 'Philosophy', 'What does having enough mean to you?'),
('ba500000-0000-4000-8000-000000000068', 'Philosophy', 'Can something be meaningful even if nobody sees it?'),
('ba500000-0000-4000-8000-000000000069', 'Philosophy', 'What do you think gets better with time?'),
('ba500000-0000-4000-8000-000000000070', 'Philosophy', 'What is worth doing slowly?'),
('ba500000-0000-4000-8000-000000000071', 'Emotions', 'What is something your heart still holds on to?'),
('ba500000-0000-4000-8000-000000000072', 'Emotions', 'What helps you feel grounded after a difficult day?'),
('ba500000-0000-4000-8000-000000000073', 'Emotions', 'What emotion is easiest for you to put into words?'),
('ba500000-0000-4000-8000-000000000074', 'Emotions', 'When does silence feel comforting to you?'),
('ba500000-0000-4000-8000-000000000075', 'Emotions', 'What do you reach for when you need reassurance?'),
('ba500000-0000-4000-8000-000000000076', 'Emotions', 'What are you learning to be patient with?'),
('ba500000-0000-4000-8000-000000000077', 'Emotions', 'What has made you feel hopeful lately?'),
('ba500000-0000-4000-8000-000000000078', 'Emotions', 'What do you wish you could tell yourself on a hard morning?'),
('ba500000-0000-4000-8000-000000000079', 'Emotions', 'What helps you notice that you need rest?'),
('ba500000-0000-4000-8000-000000000080', 'Emotions', 'What has made you feel quietly proud this week?'),
('ba500000-0000-4000-8000-000000000081', 'Childhood', 'What did you collect as a child?'),
('ba500000-0000-4000-8000-000000000082', 'Childhood', 'What childhood game would you happily play again?'),
('ba500000-0000-4000-8000-000000000083', 'Childhood', 'What story captured your imagination as a child?'),
('ba500000-0000-4000-8000-000000000084', 'Childhood', 'What did you think grown-ups knew about life?'),
('ba500000-0000-4000-8000-000000000085', 'Childhood', 'What simple childhood meal still feels comforting?'),
('ba500000-0000-4000-8000-000000000086', 'Childhood', 'What part of yourself has stayed the same since childhood?'),
('ba500000-0000-4000-8000-000000000087', 'Childhood', 'What did a rainy afternoon mean to you as a child?'),
('ba500000-0000-4000-8000-000000000088', 'Childhood', 'What were you curious about before you could look things up?'),
('ba500000-0000-4000-8000-000000000089', 'Childhood', 'What did you want to make with your own hands?'),
('ba500000-0000-4000-8000-000000000090', 'Childhood', 'What surprise do you still remember from being young?'),
('ba500000-0000-4000-8000-000000000091', 'Human connections', 'What small gesture made you feel seen by a stranger?'),
('ba500000-0000-4000-8000-000000000092', 'Human connections', 'What makes conversation feel easy to you?'),
('ba500000-0000-4000-8000-000000000093', 'Human connections', 'What do you notice first when someone is being kind?'),
('ba500000-0000-4000-8000-000000000094', 'Human connections', 'When did a chance encounter change your day?'),
('ba500000-0000-4000-8000-000000000095', 'Human connections', 'What helps you feel understood across a difference?'),
('ba500000-0000-4000-8000-000000000096', 'Human connections', 'What would you like to learn from someone unlike you?'),
('ba500000-0000-4000-8000-000000000097', 'Human connections', 'What is an act of generosity that cost nothing?'),
('ba500000-0000-4000-8000-000000000098', 'Human connections', 'What helps you open up to somebody new?'),
('ba500000-0000-4000-8000-000000000099', 'Human connections', 'What topic do you love hearing someone get excited about?'),
('ba500000-0000-4000-8000-000000000100', 'Human connections', 'What would you want a stranger to know about your little part of the world?');


-- Private application data is accessible only through the authenticated API.
ALTER TABLE "destiny_questions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "destiny_days" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "destiny_schedule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "destiny_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "destiny_answers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "destiny_encounters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "destiny_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "translations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "destiny_answers" ADD CONSTRAINT "destiny_answer_slot_check"
  CHECK (("encounterId" IS NULL AND "slot" IS NULL) OR ("encounterId" IS NOT NULL AND "slot" IN (1, 2) AND "slot" IS NOT NULL));
ALTER TABLE "destiny_answers" ADD CONSTRAINT "destiny_answer_text_length_check"
  CHECK (char_length("text") BETWEEN 1 AND 250);
ALTER TABLE "destiny_settings" ADD CONSTRAINT "destiny_settings_limits_check"
  CHECK (id = 1 AND "expiryDays" BETWEEN 1 AND 7);
