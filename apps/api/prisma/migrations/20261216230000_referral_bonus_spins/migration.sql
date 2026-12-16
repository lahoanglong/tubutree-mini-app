-- Lượt quay tặng của thưởng giới thiệu: cột có mặc định hằng số, Postgres không viết lại bảng.
ALTER TABLE "game_profiles" ADD COLUMN "bonusSpins" INTEGER NOT NULL DEFAULT 0;
