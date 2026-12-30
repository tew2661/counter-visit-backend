import type { MigrationInterface, QueryRunner } from 'typeorm';
import { legacy, initial } from '../database/legacy';

export class Initial1800000000000 implements MigrationInterface {
  async up(r: QueryRunner) {
    if (!(await legacy(r))) await r.query(initial);
    await r.query(
      'SELECT s.id,s.name,s.origin,s.created_at,v.event_id,v.visitor_id,v.site_id,v.visited_at,v.device,v.browser,v.path,v.ip FROM sites s,visits v LIMIT 0',
    );
  }
  async down() {
    throw new Error('Baseline is retained to protect historical visits');
  }
}
