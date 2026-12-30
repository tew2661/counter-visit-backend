import type { MigrationInterface, QueryRunner } from 'typeorm';
import { settings } from '../config';

export class Websites1800000000003 implements MigrationInterface {
  async up(r: QueryRunner) {
    const { publicOrigin, origins } = settings();
    await r.query(`CREATE TABLE site_requests (
    user_id UUID NOT NULL REFERENCES users(id), request_key UUID NOT NULL,
    fingerprint TEXT NOT NULL, site_id TEXT NOT NULL REFERENCES sites(id) DEFERRABLE INITIALLY DEFERRED,
    PRIMARY KEY(user_id,request_key))`);
    const seeds = [
      ['demo_store', 'Visitly', '/'],
      ...['1', '2', '3'].map((n) => ['demo_web' + n, 'Web ' + n, '/web' + n]),
    ];
    for (const [id, name, prefix] of seeds) {
      const host = prefix === '/' ? publicOrigin : origins[0];
      await r.query(
        `INSERT INTO sites(id,name,origin,path_prefix,created_at)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [id, name, host, prefix, Date.now()],
      );
      if (
        prefix !== '/' &&
        !(
          await r.query(
            'SELECT 1 FROM sites WHERE id=$1 AND origin=$2 AND path_prefix=$3',
            [id, host, prefix],
          )
        ).length
      )
        throw new Error('Conflicting demo site binding');
    }
  }
  async down(r: QueryRunner) {
    if ((await r.query('SELECT 1 FROM site_requests LIMIT 1')).length)
      throw new Error('Preserve existing request keys');
    await r.query('DROP TABLE site_requests');
    // Never delete a pre-existing site or remove a site that has received a visit.
  }
}
