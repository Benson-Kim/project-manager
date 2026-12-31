import { connect, type DbTarget } from "./db";
import { isStored } from "./uploads-mirror";

/** How many attachment records have no file on this PC. All of them when attachments are off. */
export async function countMissingAttachments(
  target: DbTarget,
  uploadsDir: string | undefined,
): Promise<number> {
  const pool = await connect(target, target.database, 1);
  try {
    const { recordset } = await pool
      .request()
      .query<{ hash: string; records: number }>(
        "SELECT Sha256 AS hash, COUNT(*) AS records FROM app.FileAttachment " +
          "WHERE IsDeleted = 0 AND Sha256 IS NOT NULL GROUP BY Sha256",
      );
    let missing = 0;
    for (const { hash, records } of recordset) {
      if (!uploadsDir || !(await isStored(uploadsDir, hash))) missing += records;
    }
    return missing;
  } finally {
    await pool.close();
  }
}
