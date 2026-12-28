-- AlterTable
ALTER TABLE "User" ADD COLUMN     "calendarFeedTokenHash" TEXT;

-- Tokens already issued keep working: look them up by hash from now on. scripts/reencrypt.mjs,
-- which runs right after this at container start, encrypts calendarFeedToken itself.
UPDATE "User" SET "calendarFeedTokenHash" = encode(sha256(convert_to("calendarFeedToken", 'UTF8')), 'hex') WHERE "calendarFeedToken" IS NOT NULL;

-- DropIndex
DROP INDEX "User_calendarFeedToken_key";

-- CreateIndex
CREATE UNIQUE INDEX "User_calendarFeedTokenHash_key" ON "User"("calendarFeedTokenHash");
