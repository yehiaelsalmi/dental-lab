-- The photogrammetry fee now goes to the person assigned in the Photogrammetry
-- role. Cases where photogrammetry is done but nobody is assigned get the lab's
-- photogrammetry person (Yassin Sallam), as the Lab Leader asked.
INSERT INTO "CaseAssignment" ("id", "caseId", "roleId", "userId", "fee", "createdAt")
SELECT
  'pg' || lower(hex(randomblob(11))),
  c."id",
  r."id",
  u."id",
  NULL,
  CURRENT_TIMESTAMP
FROM "Case" c
JOIN "Role" r ON r."key" = 'PHOTOGRAMMETRY'
JOIN "User" u ON u."roleId" = r."id" AND u."name" = 'Yassin Sallam' AND u."deletedAt" IS NULL
WHERE c."photogrammetryDoneById" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "CaseAssignment" a WHERE a."caseId" = c."id" AND a."roleId" = r."id");
