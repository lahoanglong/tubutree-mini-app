-- Số liệu tìm kiếm Google theo kỳ (admin nhập tệp Search Console ở /admin/cam-nang). Chỉ thêm hai bảng mới, không đụng bảng cũ.
CREATE TABLE "search_stat_imports" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "source" VARCHAR(16) NOT NULL,
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "importedById" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_stat_imports_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "search_stats" (
    "importId" TEXT NOT NULL,
    "page" VARCHAR(400) NOT NULL DEFAULT '',
    "query" VARCHAR(200) NOT NULL DEFAULT '',
    "impressions" INTEGER NOT NULL,
    "clicks" INTEGER NOT NULL,
    "ctr" DOUBLE PRECISION NOT NULL,
    "position" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "search_stats_pkey" PRIMARY KEY ("importId","page","query")
);

CREATE UNIQUE INDEX "search_stat_imports_kind_toDate_fromDate_key" ON "search_stat_imports"("kind", "toDate", "fromDate");

ALTER TABLE "search_stats" ADD CONSTRAINT "search_stats_importId_fkey" FOREIGN KEY ("importId") REFERENCES "search_stat_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;
