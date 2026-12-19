-- Сира адреса з сайту зберігається: адресу й координати тепер дає локація
ALTER TABLE "public"."events" RENAME COLUMN "location" TO "raw_location";

-- AlterTable
ALTER TABLE "public"."events" ADD COLUMN     "location_id" INTEGER,
ADD COLUMN     "location_source" TEXT;

-- AlterTable
ALTER TABLE "public"."site_configs" ADD COLUMN     "default_location_id" INTEGER,
ADD COLUMN     "location_mode" TEXT;

-- CreateTable
CREATE TABLE "public"."locations" (
    "id" SERIAL NOT NULL,
    "address" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lon" DOUBLE PRECISION NOT NULL,
    "name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."location_addresses" (
    "id" SERIAL NOT NULL,
    "address" TEXT NOT NULL,
    "location_id" INTEGER NOT NULL,

    CONSTRAINT "location_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "location_addresses_address_key" ON "public"."location_addresses"("address");

-- CreateIndex
CREATE INDEX "location_addresses_location_id_idx" ON "public"."location_addresses"("location_id");

-- CreateIndex
CREATE INDEX "events_location_id_idx" ON "public"."events"("location_id");

-- AddForeignKey
ALTER TABLE "public"."site_configs" ADD CONSTRAINT "site_configs_default_location_id_fkey" FOREIGN KEY ("default_location_id") REFERENCES "public"."locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."events" ADD CONSTRAINT "events_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."location_addresses" ADD CONSTRAINT "location_addresses_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

