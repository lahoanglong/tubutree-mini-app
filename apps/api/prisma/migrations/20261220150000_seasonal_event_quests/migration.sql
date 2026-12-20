-- Nhiệm vụ thêm lượt vòng quay (cờ event_quests.enabled tắt): bảng mới, rỗng; không đổi bảng cũ nên image cũ chạy đúng.
-- CreateTable
CREATE TABLE "seasonal_event_quests" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'other',
    "title" TEXT NOT NULL,
    "url" TEXT,
    "ticketsReward" INTEGER NOT NULL DEFAULT 1,
    "period" TEXT NOT NULL DEFAULT 'ONCE',
    "maxPerPeriod" INTEGER NOT NULL DEFAULT 1,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seasonal_event_quests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasonal_event_quest_settings" (
    "eventId" TEXT NOT NULL,
    "dailyBonusCap" INTEGER NOT NULL DEFAULT 3,
    "unverifiedDailyCap" INTEGER NOT NULL DEFAULT 2,
    "quizEnabled" BOOLEAN NOT NULL DEFAULT true,
    "quizPerDay" INTEGER NOT NULL DEFAULT 5,
    "quizPassScore" INTEGER NOT NULL DEFAULT 4,
    "quizTickets" INTEGER NOT NULL DEFAULT 1,
    "gameEnabled" BOOLEAN NOT NULL DEFAULT true,
    "gameTickets" INTEGER NOT NULL DEFAULT 1,
    "gamePassScore" INTEGER NOT NULL DEFAULT 12,
    "gameSeconds" INTEGER NOT NULL DEFAULT 40,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seasonal_event_quest_settings_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "seasonal_event_quest_opens" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "questId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seasonal_event_quest_opens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasonal_event_quiz_attempts" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "questionIds" TEXT[],
    "answers" INTEGER[],
    "score" INTEGER NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "ticketsGranted" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seasonal_event_quiz_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasonal_event_game_runs" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "seed" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "score" INTEGER,
    "passed" BOOLEAN NOT NULL DEFAULT false,
    "ticketsGranted" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "seasonal_event_game_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zalo_oa_followers" (
    "appUserId" TEXT NOT NULL,
    "oaUserId" TEXT NOT NULL,
    "followed" BOOLEAN NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "zalo_oa_followers_pkey" PRIMARY KEY ("appUserId")
);

-- CreateIndex
CREATE INDEX "seasonal_event_quests_eventId_sortOrder_idx" ON "seasonal_event_quests"("eventId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "seasonal_event_quest_opens_eventId_userId_questId_periodKey_key" ON "seasonal_event_quest_opens"("eventId", "userId", "questId", "periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "seasonal_event_quiz_attempts_eventId_userId_dayKey_key" ON "seasonal_event_quiz_attempts"("eventId", "userId", "dayKey");

-- CreateIndex
CREATE INDEX "seasonal_event_game_runs_eventId_userId_dayKey_idx" ON "seasonal_event_game_runs"("eventId", "userId", "dayKey");

-- CreateIndex
CREATE INDEX "zalo_oa_followers_oaUserId_idx" ON "zalo_oa_followers"("oaUserId");

