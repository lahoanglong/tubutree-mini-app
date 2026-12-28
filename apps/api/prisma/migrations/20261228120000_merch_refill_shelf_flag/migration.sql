INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('merch.refill_shelf_enabled', 'true'::jsonb, 'Kệ "Can 10L và Refill" ở Trang chủ (Mini App và web). Đặt false để ẩn kệ. Thứ tự món: tab Xếp kệ (cần merch.shelves_enabled).', 'merch', NOW())
ON CONFLICT ("key") DO NOTHING;
