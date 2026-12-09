-- AlterTable
ALTER TABLE "CaseRemake" ADD COLUMN "units" INTEGER;

-- CreateTable
CREATE TABLE "CaseExtraEarning" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "caseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "remakeId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CaseExtraEarning_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CaseExtraEarning_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CaseExtraEarning_remakeId_fkey" FOREIGN KEY ("remakeId") REFERENCES "CaseRemake" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "CaseExtraEarning_caseId_idx" ON "CaseExtraEarning"("caseId");

-- CreateIndex
CREATE INDEX "CaseExtraEarning_userId_idx" ON "CaseExtraEarning"("userId");

