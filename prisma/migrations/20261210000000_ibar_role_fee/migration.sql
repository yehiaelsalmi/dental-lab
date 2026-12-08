-- The assignable "I-Bar designer" role earns each material's ibar fee per unit
-- (like Matching and Milling): give it its key, then fill in the fees its
-- people never got on existing cases.
UPDATE "Role" SET "key" = 'IBAR'
WHERE "key" IS NULL AND "assignable" = 1
  AND lower(replace(replace("name", '-', ''), ' ', '')) IN ('ibardesigner', 'ibardesigners', 'ibar')
  AND NOT EXISTS (SELECT 1 FROM "Role" WHERE "key" = 'IBAR');

UPDATE "CaseAssignment"
SET "fee" = (
  SELECT SUM(cm."units" * m."ibarFeePerUnit")
  FROM "CaseMaterial" cm JOIN "Material" m ON m."id" = cm."materialId"
  WHERE cm."caseId" = "CaseAssignment"."caseId" AND m."ibarFeePerUnit" IS NOT NULL
)
WHERE "fee" IS NULL AND "roleId" IN (SELECT "id" FROM "Role" WHERE "key" = 'IBAR');
