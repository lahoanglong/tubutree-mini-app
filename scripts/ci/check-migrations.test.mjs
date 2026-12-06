import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanMigrationSql } from './check-migrations.mjs';

const rules = (sql) => scanMigrationSql(sql).map((v) => v.rule);

test('migration xấu mẫu: bắt đủ các loại rủi ro trên bảng có sẵn', () => {
  const bad = `
    ALTER TABLE "reviews" ADD CONSTRAINT "reviews_x_chk" CHECK ("helpfulCount" >= 0);
    ALTER TABLE "orders" ADD CONSTRAINT "orders_u_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id");
    UPDATE "users" SET "notifySocial" = "notifyGarden" WHERE "notifySocialAt" IS NULL;
    CREATE INDEX "orders_paymentTxnId_idx" ON "orders"("paymentTxnId");
    CREATE UNIQUE INDEX "pt_key" ON "points_transactions"("refId") WHERE "refType" = 'X';
    ALTER TABLE "wishlists" DROP COLUMN "priceAtSave";
    DROP TABLE "old_things";
  `;
  const got = rules(bad);
  assert.deepEqual([...new Set(got)].sort(), ['ADD_CONSTRAINT_NOT_VALID', 'DROP_DESTRUCTIVE', 'INDEX_CONCURRENTLY', 'UPDATE_BATCH']);
  assert.equal(got.filter((r) => r === 'ADD_CONSTRAINT_NOT_VALID').length, 2);
  assert.equal(got.filter((r) => r === 'INDEX_CONCURRENTLY').length, 2);
  assert.equal(got.filter((r) => r === 'DROP_DESTRUCTIVE').length, 2);
});

test('mẫu an toàn: NOT VALID rồi VALIDATE, UPDATE chia lô, INDEX CONCURRENTLY, bảng nhỏ, bảng mới cùng migration: không báo', () => {
  const good = `
    ALTER TABLE "reviews" ADD CONSTRAINT "reviews_x_chk" CHECK ("helpfulCount" >= 0) NOT VALID;
    ALTER TABLE "reviews" VALIDATE CONSTRAINT "reviews_x_chk";
    UPDATE "users" SET "a" = 1 WHERE "id" IN (SELECT "id" FROM "users" WHERE "a" IS NULL LIMIT 1000);
    CREATE INDEX CONCURRENTLY IF NOT EXISTS "orders_paymentTxnId_idx" ON "orders"("paymentTxnId");
    CREATE INDEX "short_videos_x_idx" ON "short_videos"("x");
    CREATE TABLE "gift_cards" ("id" TEXT NOT NULL, "userId" TEXT);
    ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id");
    ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_chk" CHECK ("id" <> '');
    CREATE INDEX "gift_cards_user_idx" ON "gift_cards"("userId");
    UPDATE "gift_cards" SET "id" = "id";
    ALTER TABLE "orders" ADD COLUMN "x" TEXT;
  `;
  assert.deepEqual(rules(good), []);
});

test('chú thích -- và /* */ không bị tính; dấu ; trong chuỗi không cắt câu', () => {
  const sql = `
    -- DROP TABLE "orders";
    /* ALTER TABLE "orders" DROP COLUMN "x"; */
    INSERT INTO "system_configs"("key","value") VALUES ('a','x;DROP TABLE y');
  `;
  assert.deepEqual(rules(sql), []);
});

test('ngoại lệ có lý do: dòng "-- migration-guard: allow <RULE> <lý do>" ngay trước câu lệnh', () => {
  const sql = `
    -- migration-guard: allow DROP_DESTRUCTIVE cột đã bỏ khỏi mã ở release trước, đã sao lưu
    ALTER TABLE "wishlists" DROP COLUMN "priceAtSave";
    ALTER TABLE "wishlists" DROP COLUMN "other";
  `;
  const v = scanMigrationSql(sql);
  assert.equal(v.length, 1);
  assert.match(v[0].statement, /other/);
});

test('ngoại lệ không có lý do thì vẫn báo', () => {
  const sql = `
    -- migration-guard: allow DROP_DESTRUCTIVE
    ALTER TABLE "wishlists" DROP COLUMN "priceAtSave";
  `;
  assert.equal(scanMigrationSql(sql).length, 1);
});

test('khối DO $$ ... $$ được quét như một câu lệnh', () => {
  const sql = `DO $$ BEGIN ALTER TABLE "users" ADD CONSTRAINT "u_chk" CHECK ("x" > 0); END $$;`;
  assert.deepEqual(rules(sql), ['ADD_CONSTRAINT_NOT_VALID']);
});
