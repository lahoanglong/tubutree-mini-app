-- Ô "Chúc may mắn lần sau": lượt quay không có quà. Giải có suất mà hết suất thì lượt đó rơi về ô này (event-wheel.service reservePrize).
ALTER TYPE "SeasonalPrizeType" ADD VALUE IF NOT EXISTS 'NONE';
