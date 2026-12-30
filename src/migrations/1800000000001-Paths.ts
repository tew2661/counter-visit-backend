import type { MigrationInterface, QueryRunner } from 'typeorm';
import { legacy, paths } from '../database/legacy';

export class Paths1800000000001 implements MigrationInterface {
  async up(r: QueryRunner) {
    if ((await legacy(r)) < 2) await r.query(paths);
    await r.query('SELECT path_prefix FROM sites LIMIT 0');
  }
  async down(r: QueryRunner) {
    if ((await legacy(r)) === 2) return;
    if (
      (await r.query("SELECT 1 FROM sites WHERE path_prefix <> '/' LIMIT 1"))
        .length
    )
      throw new Error('Cannot collapse sites with distinct paths');
    await r.query(
      'ALTER TABLE sites DROP CONSTRAINT sites_origin_path_prefix_key, DROP COLUMN path_prefix, ADD CONSTRAINT sites_origin_key UNIQUE(origin)',
    );
  }
}
