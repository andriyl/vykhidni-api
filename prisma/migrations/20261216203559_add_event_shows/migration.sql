-- CreateTable
CREATE TABLE "public"."event_shows" (
    "id" SERIAL NOT NULL,
    "event_id" INTEGER NOT NULL,
    "unix_time" INTEGER NOT NULL,
    "time" TEXT,
    "price" TEXT,

    CONSTRAINT "event_shows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_shows_unix_time_idx" ON "public"."event_shows"("unix_time");

-- CreateIndex
CREATE UNIQUE INDEX "event_shows_event_id_unix_time_key" ON "public"."event_shows"("event_id", "unix_time");

-- AddForeignKey
ALTER TABLE "public"."event_shows" ADD CONSTRAINT "event_shows_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Кожна наявна подія з датою отримує один показ
INSERT INTO "public"."event_shows" ("event_id", "unix_time", "time", "price")
SELECT "id", "unixTime", "time", "price" FROM "public"."Event" WHERE "unixTime" IS NOT NULL;
