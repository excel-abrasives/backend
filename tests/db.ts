import { prisma } from "../src/db.js";

/**
 * Truncate all tables in the test database.
 * Refuses unless SELECT DATABASE() ends with `_test`.
 * FK-check toggling and every TRUNCATE run in ONE interactive transaction.
 */
export async function resetDb(): Promise<void> {
  const dbRows = await prisma.$queryRaw<Array<{ db: string | null }>>`SELECT DATABASE() AS db`;
  const dbName = dbRows[0]?.db ?? "";
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to reset database "${dbName}": name must end with "_test"`);
  }

  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 0");
    const tables = await tx.$queryRaw<Array<{ TABLE_NAME: string }>>`
      SELECT TABLE_NAME FROM information_schema.tables
      WHERE table_schema = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`;
    for (const t of tables) {
      await tx.$executeRawUnsafe(`TRUNCATE TABLE \`${t.TABLE_NAME}\``);
    }
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 1");
  });
}
