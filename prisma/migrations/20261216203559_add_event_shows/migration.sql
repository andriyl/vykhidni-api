-- CreateTable
CREATE TABLE "public"."EventShow" (
    "id" SERIAL NOT NULL,
    "eventId" INTEGER NOT NULL,
    "unixTime" INTEGER NOT NULL,
    "time" TEXT,
    "price" TEXT,

    CONSTRAINT "EventShow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EventShow_unixTime_idx" ON "public"."EventShow"("unixTime");

-- CreateIndex
CREATE UNIQUE INDEX "EventShow_eventId_unixTime_key" ON "public"."EventShow"("eventId", "unixTime");

-- AddForeignKey
ALTER TABLE "public"."EventShow" ADD CONSTRAINT "EventShow_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "public"."Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Кожна наявна подія з датою отримує один показ
INSERT INTO "public"."EventShow" ("eventId", "unixTime", "time", "price")
SELECT "id", "unixTime", "time", "price" FROM "public"."Event" WHERE "unixTime" IS NOT NULL;
