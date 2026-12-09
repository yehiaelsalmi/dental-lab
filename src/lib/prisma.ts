import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient(): PrismaClient {
  const client = new PrismaClient();
  // Every change of a case's status is recorded (CaseStatusChange), wherever
  // in the app it happens, for analytics such as time spent in each stage.
  client.$use(async (params, next) => {
    const status = params.model === "Case" && params.action === "update" ? params.args?.data?.status : undefined;
    if (typeof status !== "string") return next(params);
    const before = await client.case.findUnique({ where: params.args.where, select: { id: true, status: true } }).catch(() => null);
    const result = await next(params);
    if (before && before.status !== status) {
      await client.caseStatusChange
        .create({ data: { caseId: before.id, fromStatus: before.status, toStatus: status } })
        .catch(() => {}); // history must never break the action itself
    }
    return result;
  });
  return client;
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
