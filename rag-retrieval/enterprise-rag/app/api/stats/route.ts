import { db } from "@/lib/db/client";
import { adminAvailable, fail, json } from "@/lib/http";

export async function GET() {
  try {
    const sql = await db();
    const [corpus] = await sql.query(
      `select (select count(*)::int from documents where status = 'current') as documents,
              (select count(*)::int from documents where status = 'superseded') as superseded,
              (select count(*)::int from chunks where status = 'current') as chunks,
              (select count(distinct format)::int from documents) as formats`,
    );
    return json({ corpus, admin: adminAvailable() });
  } catch (err) {
    return fail(err);
  }
}
