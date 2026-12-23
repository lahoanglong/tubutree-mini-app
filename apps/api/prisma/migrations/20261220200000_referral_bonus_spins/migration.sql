-- Lượt quay tặng của thưởng giới thiệu: cột có mặc định hằng số, Postgres không viết lại bảng.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "game_profiles" ADD COLUMN "bonusSpins" INTEGER NOT NULL DEFAULT 0;
