-- Khoá chống gửi trùng cho game spin và streak-freeze/buy (Idempotency-Key tuỳ chọn). Bảng mới, không đụng bảng cũ.
CREATE TABLE "game_action_keys" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_action_keys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "game_action_keys_userId_action_key_key" ON "game_action_keys"("userId", "action", "key");

CREATE INDEX "game_action_keys_createdAt_idx" ON "game_action_keys"("createdAt");
