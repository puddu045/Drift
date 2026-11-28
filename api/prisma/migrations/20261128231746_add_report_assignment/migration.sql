-- AlterTable
ALTER TABLE "reports" ADD COLUMN     "assignedAdminId" UUID;

-- CreateIndex
CREATE INDEX "reports_assignedAdminId_idx" ON "reports"("assignedAdminId");

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_assignedAdminId_fkey" FOREIGN KEY ("assignedAdminId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
