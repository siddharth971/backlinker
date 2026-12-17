import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function hasAllModels(client: PrismaClient | undefined): client is PrismaClient {
  if (!client) return false;
  const record = client as unknown as Record<string, unknown>;
  return Boolean(
    record.project &&
      record.backlink &&
      record.sitePage &&
      record.autopilotLog &&
      record.appSetting &&
      record.linkOptimization &&
      record.improvementTask
  );
}

export const prisma = hasAllModels(globalForPrisma.prisma)
  ? globalForPrisma.prisma
  : new PrismaClient({
      log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
