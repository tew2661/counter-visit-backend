import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { QueryRunner } from 'typeorm';

export const initial = readFileSync('sql/schema.sql', 'utf8');
export const paths = readFileSync('sql/site-paths.sql', 'utf8');

export async function legacy(runner: QueryRunner) {
  const [ledger] = await runner.query(
    "SELECT to_regclass('counter_visit_migrations') AS present",
  );
  if (!ledger.present) return 0;
  const rows = await runner.query(
    'SELECT version, checksum FROM counter_visit_migrations ORDER BY version',
  );
  const known = [
    ['001_initial', initial],
    ['002_site_paths', paths],
  ];
  for (const [i, row] of rows.entries()) {
    if (
      row.version !== known[i]?.[0] ||
      row.checksum !== createHash('sha256').update(known[i][1]).digest('hex')
    )
      throw new Error('Legacy migration drift');
  }
  return rows.length;
}
