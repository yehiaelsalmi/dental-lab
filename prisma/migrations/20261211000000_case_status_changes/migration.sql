-- CreateTable
CREATE TABLE "CaseStatusChange" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "caseId" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "changedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CaseStatusChange_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "CaseStatusChange_caseId_idx" ON "CaseStatusChange"("caseId");

-- CreateIndex
CREATE INDEX "CaseStatusChange_changedAt_idx" ON "CaseStatusChange"("changedAt");

