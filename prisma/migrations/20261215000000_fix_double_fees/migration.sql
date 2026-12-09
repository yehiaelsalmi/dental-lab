-- Photogrammetry is paid through the case's photogrammetry fee; a fee on the
-- Photogrammetry role's assignment paid it twice.
UPDATE "CaseAssignment" SET "fee" = NULL
WHERE "fee" IS NOT NULL AND "roleId" IN (SELECT "id" FROM "Role" WHERE "key" = 'PHOTOGRAMMETRY');

-- With someone in the I-Bar designer role, the old ibar field's fee was a
-- second ibar cost.
UPDATE "Case" SET "ibarFee" = NULL
WHERE "ibarFee" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "CaseAssignment" a JOIN "Role" r ON r."id" = a."roleId"
    WHERE a."caseId" = "Case"."id" AND r."key" = 'IBAR'
  );
