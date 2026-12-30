import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Site } from '../database/entities';

export function identify(ua: string) {
  const device =
    /iPad|Tablet|Silk\/|PlayBook|Kindle/i.test(ua) ||
    (/Android/i.test(ua) && !/Mobile/i.test(ua))
      ? 'Tablet'
      : /Mobile|Android|iPhone|iPod|Windows Phone|Opera Mini/i.test(ua)
        ? 'Mobile'
        : /Windows|Macintosh|X11|Linux|CrOS/i.test(ua)
          ? 'Desktop'
          : 'Other';
  const families: [RegExp, string][] = [
    [/Edg(e|A|iOS)?\//i, 'Edge'],
    [/SamsungBrowser/i, 'Samsung Internet'],
    [/OPR\/|Opera/i, 'Opera'],
    [/Firefox|FxiOS/i, 'Firefox'],
    [/Chrome|CriOS|Chromium/i, 'Chrome'],
    [/Safari/i, 'Safari'],
  ];
  return {
    device,
    browser: families.find(([re]) => re.test(ua))?.[1] ?? 'Other',
  };
}

@Injectable()
export class CollectorService {
  constructor(private readonly db: DataSource) {}
  async site(id: string) {
    const site =
      /^[a-zA-Z0-9_-]{1,80}$/.test(id) &&
      (await this.db.getRepository(Site).findOneBy({ id }));
    if (!site) throw new NotFoundException('ไม่พบเว็บไซต์');
    return site;
  }

  async count(id: string) {
    const [totals] = await this.db.query<
      { totalVisits: number; uniqueVisitors: number }[]
    >(
      `SELECT count(*)::float8 AS "totalVisits", count(DISTINCT visitor_id)::float8 AS "uniqueVisitors"
       FROM visits WHERE site_id=$1`,
      [id],
    );
    return totals;
  }

  async record(
    site: Site,
    body: { visitorId: string; eventId: string; path: string },
    ip: string,
    ua: string,
  ) {
    const path = body.path.split(/[?#]/)[0];
    const prefix = site.pathPrefix;
    if (
      prefix !== '/' &&
      ![
        prefix,
        prefix + '/',
        prefix + '.html',
        prefix + '/index.html',
      ].includes(path)
    )
      throw new ForbiddenException('หน้าเว็บไม่ตรงกับรหัสเว็บไซต์');
    const { device, browser } = identify(ua);
    const visitor = body.visitorId.toLowerCase(),
      event = body.eventId.toLowerCase();
    // Check the stored binding again in the write itself. A repeated UUID cannot add a second visit.
    const rows = await this.db.query<{ id: string }[]>(
      `INSERT INTO visits(site_id,event_id,visitor_id,visited_at,path,ip,device,browser)
       SELECT s.id,$2,$3,$4,$5,$6,$7,$8 FROM sites s WHERE s.id=$1 AND s.origin=$9 AND s.path_prefix=$10
       ON CONFLICT (site_id,event_id) DO NOTHING RETURNING id`,
      [
        site.id,
        event,
        visitor,
        Date.now(),
        path,
        ip,
        device,
        browser,
        site.origin,
        prefix,
      ],
    );
    if (rows.length) return true;
    const existing = await this.db.query<{ ok: number }[]>(
      `SELECT 1 AS ok FROM visits WHERE site_id=$1 AND event_id=$2 AND visitor_id=$3 AND path=$4`,
      [site.id, event, visitor, path],
    );
    if (!existing.length)
      throw new ConflictException({
        code: 'VISIT_CONFLICT',
        message: 'รหัสการเข้าชมหรือข้อมูลเว็บไซต์เปลี่ยนไป กรุณาโหลดหน้าใหม่',
      });
    return false;
  }
}
