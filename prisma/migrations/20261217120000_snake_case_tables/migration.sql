-- Таблиці й колонки в snake_case. Лише перейменування: дані, типи й звʼязки
-- не змінюються. Код не змінюється: Prisma зіставляє імена через @map/@@map.

-- site_configs
ALTER TABLE "public"."SiteConfig" RENAME TO "site_configs";
ALTER TABLE "public"."site_configs" RENAME COLUMN "startUrl" TO "start_url";
ALTER TABLE "public"."site_configs" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "public"."site_configs" RENAME COLUMN "updatedAt" TO "updated_at";
ALTER TABLE "public"."site_configs" RENAME COLUMN "sourceType" TO "source_type";
ALTER TABLE "public"."site_configs" RENAME COLUMN "discoveryReport" TO "discovery_report";
ALTER TABLE "public"."site_configs" RENAME COLUMN "deletedAt" TO "deleted_at";
ALTER SEQUENCE "public"."SiteConfig_id_seq" RENAME TO "site_configs_id_seq";
ALTER TABLE "public"."site_configs" RENAME CONSTRAINT "SiteConfig_pkey" TO "site_configs_pkey";
ALTER INDEX "public"."SiteConfig_startUrl_key" RENAME TO "site_configs_start_url_key";
ALTER INDEX "public"."SiteConfig_deletedAt_idx" RENAME TO "site_configs_deleted_at_idx";

-- events
ALTER TABLE "public"."Event" RENAME TO "events";
ALTER TABLE "public"."events" RENAME COLUMN "unixTime" TO "unix_time";
ALTER TABLE "public"."events" RENAME COLUMN "createdAt" TO "created_at";
ALTER TABLE "public"."events" RENAME COLUMN "siteConfigId" TO "site_config_id";
ALTER TABLE "public"."events" RENAME COLUMN "isForKids" TO "is_for_kids";
ALTER TABLE "public"."events" RENAME COLUMN "aiProcessed" TO "ai_processed";
ALTER TABLE "public"."events" RENAME COLUMN "ageFrom" TO "age_from";
ALTER SEQUENCE "public"."Event_id_seq" RENAME TO "events_id_seq";
ALTER TABLE "public"."events" RENAME CONSTRAINT "Event_pkey" TO "events_pkey";
ALTER INDEX "public"."Event_url_key" RENAME TO "events_url_key";
ALTER TABLE "public"."events" RENAME CONSTRAINT "Event_siteConfigId_fkey" TO "events_site_config_id_fkey";
