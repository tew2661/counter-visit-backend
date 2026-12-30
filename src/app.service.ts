import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { readFileSync } from 'node:fs';

export const version: string = JSON.parse(
  readFileSync('package.json', 'utf8'),
).version;
@Injectable()
export class AppService {
  constructor(private readonly db: DataSource) {}
  async health() {
    const release = { version, service: 'counter-visit' };
    try {
      await this.db.query(
        'SELECT s.path_prefix, v.visited_at, u.active, r.request_key FROM sites s, visits v, users u, site_requests r LIMIT 0',
      );
      return { ok: true, ...release };
    } catch {
      throw new ServiceUnavailableException({ ok: false, ...release });
    }
  }
}
