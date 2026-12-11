-- AlterTable
ALTER TABLE "public"."Event" ADD COLUMN     "ageFrom" INTEGER,
ADD COLUMN     "duration" INTEGER,
ADD COLUMN     "price" TEXT,
ADD COLUMN     "summary" TEXT,
ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "venue" TEXT;
