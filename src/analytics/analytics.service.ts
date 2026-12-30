import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import moment from 'moment-timezone';
import { DataSource } from 'typeorm';

export interface AnalyticsQuery {
  from?: string;
  to?: string;
  site?: string;
  device?: string;
  browser?: string;
  page?: number | string;
  size?: number | string;
  search?: string;
}

interface Totals {
  totalVisits: number;
  uniqueVisitors: number;
  returningVisitors: number;
}

interface ReportResult {
  periods: (Totals & { current: boolean })[] | null;
  daily: (Totals & { bucket: number })[] | null;
  distribution:
    { kind: 'device' | 'browser'; name: string; count: number }[] | null;
  websites:
    { siteId: string; totalVisits: number; uniqueVisitors: number }[] | null;
  websiteCount: number;
}

interface SiteRow {
  id: string;
  name: string;
  origin: string;
  pathPrefix: string;
  createdAt: number;
  totalVisits: number;
  lastVisit: number | null;
}

interface VisitRow {
  id: string;
  siteId: string;
  siteName: string;
  visitedAt: number;
  ip: string;
  path: string;
  device: string;
  browser: string;
}

interface Page<T> {
  total: number;
  items: T[] | null;
}

const zone = process.env.APP_TIMEZONE || 'Asia/Bangkok';
const calendar = 'YYYY-MM-DD';
const timestamp = (ms: number) => moment.utc(ms).toISOString();

export function dateRange(query: AnalyticsQuery) {
  const today = moment.tz(zone).startOf('day');
  const first = query.from
    ? moment.tz(query.from, calendar, true, zone)
    : today.clone().subtract(13, 'days');
  const last = query.to ? moment.tz(query.to, calendar, true, zone) : today;
  const days = last.diff(first, 'days') + 1;
  if (!first.isValid() || !last.isValid() || days < 1 || days > 366) {
    throw new BadRequestException(
      'เลือกวันที่ให้ถูกต้องในช่วง 1–366 วัน โดยวันเริ่มต้นไม่เกินวันสิ้นสุด',
    );
  }

  // Local midnights become UTC epoch bounds. No conversion on the indexed column.
  const dates: string[] = [];
  const boundaries: number[] = [];
  const day = first.clone();
  for (let i = 0; i < days; i++) {
    dates.push(day.format(calendar));
    boundaries.push(day.valueOf());
    day.add(1, 'day');
  }
  return {
    start: first.valueOf(),
    end: day.valueOf(),
    days,
    dates,
    boundaries,
    from: dates[0],
    to: dates[days - 1],
    previousStart: first.clone().subtract(days, 'days').valueOf(),
  };
}

function pagination(query: AnalyticsQuery, defaultSize: number) {
  const page = Number(query.page === '' ? 1 : (query.page ?? 1));
  const size = Number(
    query.size === '' ? defaultSize : (query.size ?? defaultSize),
  );
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    page > 1e8 ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > 100
  ) {
    throw new BadRequestException('เลขหน้าหรือขนาดหน้าไม่ถูกต้อง');
  }
  return { page, size, offset: (page - 1) * size };
}

function metrics(values?: Totals) {
  const {
    totalVisits = 0,
    uniqueVisitors = 0,
    returningVisitors = 0,
  } = values ?? {};
  return {
    totalVisits,
    uniqueVisitors,
    returningVisitors,
    visitsPerVisitor: uniqueVisitors ? totalVisits / uniqueVisitors : 0,
  };
}

function csvCell(value: string) {
  const safe = /^[\s]*[=+\-@]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly db: DataSource) {}

  async listSites(query: AnalyticsQuery = {}) {
    const { page, size, offset } = pagination(query, 30);
    // Page sites before reading visit counts, including sites with no visits.
    const [result] = await this.db.query<Page<SiteRow>[]>(
      `
      WITH matching AS (
        SELECT id, name, origin, path_prefix, created_at FROM sites
        WHERE $1::text = '' OR strpos(lower(name),lower($1)) > 0
          OR strpos(lower(origin || path_prefix),lower($1)) > 0
      ), selected AS (
        SELECT * FROM matching ORDER BY created_at DESC, name, id LIMIT $2 OFFSET $3
      )
      SELECT (SELECT count(*)::float8 FROM matching) AS total,
        json_agg(page ORDER BY page."createdAt" DESC, page.name, page.id) AS items
      FROM (
        SELECT s.id, s.name, s.origin, s.path_prefix AS "pathPrefix",
          s.created_at::float8 AS "createdAt", v."totalVisits", v."lastVisit"
        FROM selected s CROSS JOIN LATERAL (
          SELECT count(*)::float8 AS "totalVisits", max(visited_at)::float8 AS "lastVisit"
          FROM visits WHERE site_id = s.id
        ) v
      ) page`,
      [query.search?.trim() || '', size, offset],
    );
    const sites = (result.items ?? []).map((site) => ({
      ...site,
      createdAtIso: timestamp(site.createdAt),
      lastVisitIso: site.lastVisit === null ? null : timestamp(site.lastVisit),
    }));
    return {
      sites,
      total: result.total,
      page,
      size,
      totalPages: Math.ceil(result.total / size),
    };
  }

  private async selection(query: AnalyticsQuery, compare = false) {
    const range = dateRange(query);
    if (query.site) {
      const rows = await this.db.query<{ id: string }[]>(
        'SELECT id FROM sites WHERE id = $1',
        [query.site],
      );
      if (!rows.length) throw new NotFoundException('ไม่พบเว็บไซต์');
    }
    const params: unknown[] = [range.start, range.end];
    if (compare) params.push(range.previousStart, range.boundaries);
    // Field identifiers are constants. User-supplied values are always parameters.
    let scope = '';
    for (const [field, value] of [
      ['site_id', query.site],
      ['device', query.device],
      ['browser', query.browser],
    ]) {
      if (value) scope += ' AND ' + field + ' = $' + params.push(value);
    }
    return {
      range,
      params,
      scope,
      where: 'visited_at >= $1 AND visited_at < $2' + scope,
    };
  }

  async report(query: AnalyticsQuery) {
    const { range, params, scope, where } = await this.selection(query, true);
    // All chart series and both comparison periods share a single statement snapshot.
    // A browser is counted independently for each website, including in the all-sites view.
    const [raw] = await this.db.query<ReportResult[]>(
      `
      WITH visits_per_user AS (
        SELECT site_id, visited_at >= $1 AS active, count(*) AS hits
        FROM visits WHERE visited_at >= $3 AND visited_at < $2 ${scope}
        GROUP BY site_id, active, visitor_id
      ), by_site AS (
        SELECT site_id, active, sum(hits) AS views, count(*) AS visitors,
          count(*) FILTER (WHERE hits > 1) AS returning_count
        FROM visits_per_user GROUP BY site_id, active
      ), periods AS (
        SELECT active AS "current", sum(views) AS "totalVisits", sum(visitors) AS "uniqueVisitors",
          sum(returning_count) AS "returningVisitors" FROM by_site GROUP BY active
      ), days AS (
        SELECT bucket, sum(hits) AS "totalVisits", count(*) AS "uniqueVisitors",
          count(*) FILTER (WHERE hits > 1) AS "returningVisitors"
        FROM (
          SELECT width_bucket(visited_at, $4::bigint[]) AS bucket, count(*) AS hits
          FROM visits WHERE ${where} GROUP BY bucket, site_id, visitor_id
        ) daily_users GROUP BY bucket
      ), breakdown AS (
        SELECT CASE WHEN grouping(device) = 0 THEN 'device' ELSE 'browser' END AS kind,
          coalesce(device, browser) AS name, count(*) AS count
        FROM visits WHERE ${where} GROUP BY GROUPING SETS ((device), (browser))
      ), websites AS (
        SELECT site_id AS "siteId", views AS "totalVisits", visitors AS "uniqueVisitors"
        FROM by_site WHERE active ORDER BY views DESC, site_id LIMIT 100
      )
      SELECT
        (SELECT json_agg(periods) FROM periods) AS periods,
        (SELECT json_agg(days) FROM days) AS daily,
        (SELECT json_agg(b ORDER BY b.count DESC, b.name) FROM breakdown b) AS distribution,
        (SELECT json_agg(w ORDER BY w."totalVisits" DESC, w."siteId") FROM websites w) AS websites,
        (SELECT count(*)::float8 FROM by_site WHERE active) AS "websiteCount"`,
      params,
    );

    const summary = metrics(raw.periods?.find((row) => row.current));
    const previous = metrics(raw.periods?.find((row) => !row.current));
    const change = (key: keyof typeof summary) =>
      previous[key] ? (summary[key] / previous[key] - 1) * 100 : null;
    const changes = {
      totalVisits: change('totalVisits'),
      uniqueVisitors: change('uniqueVisitors'),
      returningVisitors: change('returningVisitors'),
      visitsPerVisitor: change('visitsPerVisitor'),
    };
    const days = new Map(raw.daily?.map((row) => [row.bucket, row]));
    const daily = range.dates.map((date, i) => ({
      date,
      ...metrics(days.get(i + 1)),
    }));
    const distribution = (kind: 'device' | 'browser') =>
      (raw.distribution ?? [])
        .filter((row) => row.kind === kind)
        .map(({ name, count }) => ({
          name,
          count,
          percentage: (100 * count) / summary.totalVisits,
        }));
    return {
      summary,
      previous,
      changes,
      daily,
      devices: distribution('device'),
      browsers: distribution('browser'),
      websites: raw.websites ?? [],
      websiteCount: raw.websiteCount,
    };
  }

  async history(query: AnalyticsQuery) {
    const { where, params } = await this.selection(query);
    const { page, size, offset } = pagination(query, 20);
    // Read ordered IDs first. Only the requested page is joined to site details.
    const [result] = await this.db.query<Page<VisitRow>[]>(
      `
      WITH selected AS MATERIALIZED (
        SELECT id FROM visits WHERE ${where}
        ORDER BY visited_at DESC, id DESC LIMIT $${params.push(size)} OFFSET $${params.push(offset)}
      )
      SELECT (SELECT count(*)::float8 FROM visits WHERE ${where}) AS total,
        json_agg(page ORDER BY page."visitedAt" DESC, page.id::bigint DESC) AS items
      FROM (
        SELECT v.id::text AS id, v.site_id AS "siteId", s.name AS "siteName",
          v.visited_at::float8 AS "visitedAt", v.path, v.ip, v.device, v.browser
        FROM selected p JOIN visits v ON v.id=p.id JOIN sites s ON s.id=v.site_id
      ) page`,
      params,
    );
    const rows = (result.items ?? []).map((row) => ({
      ...row,
      visitedAtIso: timestamp(row.visitedAt),
    }));
    return {
      total: result.total,
      rows,
      page,
      size,
      totalPages: Math.ceil(result.total / size),
    };
  }

  async csvRows(query: AnalyticsQuery) {
    const { where, params } = await this.selection(query);
    return this.streamCsv(where, params);
  }

  private async *streamCsv(where: string, params: unknown[]) {
    yield '\ufeffWebsite,Site ID,Date and time (UTC+07),Path,IP,Device,Browser\r\n';
    const zoneParam = params.push(zone);
    const after = ` AND (v.visited_at, v.id) < ($${params.length + 1}, $${params.length + 2})`;
    let cursor: (number | string)[] = [];
    for (;;) {
      const rows = await this.db.query<(VisitRow & { localTime: string })[]>(
        `
        SELECT v.id, v.site_id AS "siteId", s.name AS "siteName", v.visited_at::float8 AS "visitedAt",
          to_char(to_timestamp(v.visited_at / 1000.0) AT TIME ZONE $${zoneParam}, 'YYYY-MM-DD HH24:MI:SS') AS "localTime",
          v.path, v.ip, v.device, v.browser FROM visits v JOIN sites s ON s.id = v.site_id
        WHERE ${where}${cursor.length ? after : ''} ORDER BY v.visited_at DESC, v.id DESC LIMIT 1000`,
        [...params, ...cursor],
      );
      for (const r of rows) {
        yield (
          [r.siteName, r.siteId, r.localTime, r.path, r.ip, r.device, r.browser]
            .map(csvCell)
            .join(',') + '\r\n'
        );
      }
      if (rows.length < 1000) return;
      const last = rows[rows.length - 1];
      cursor = [last.visitedAt, last.id];
    }
  }
}
