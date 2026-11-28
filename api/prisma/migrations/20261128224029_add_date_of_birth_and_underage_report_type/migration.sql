-- AlterEnum
ALTER TYPE "ReportTargetType" ADD VALUE 'underage_suspected';

-- AlterTable
ALTER TABLE "user_profiles" ADD COLUMN     "dateOfBirth" DATE;
