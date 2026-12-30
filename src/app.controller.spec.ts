import { AppService, version } from './app.service';
import { identify } from './collector/collector.service';
import { dateRange } from './analytics/analytics.service';
import { databaseOptions, validOrigin } from './config';
import type { DataSource } from 'typeorm';

describe('Visitly', () => {
  it('reports the running build even if PG fails', async () => {
    const service = new AppService({
      query: async () => {
        throw new Error();
      },
    } as unknown as DataSource);
    await expect(service.health()).rejects.toMatchObject({
      response: { version, ok: false },
    });
  });
  it('classifies devices and browsers', () => {
    expect(identify('Mozilla/5.0 (iPad) Safari/600')).toEqual({
      device: 'Tablet',
      browser: 'Safari',
    });
    expect(identify('Windows Chrome/120 Edg/123')).toEqual({
      device: 'Desktop',
      browser: 'Edge',
    });
    expect(identify('Android Mobile Chrome/121')).toEqual({
      device: 'Mobile',
      browser: 'Chrome',
    });
  });
  it('matches Bangkok day boundaries and rejects impossible dates', () => {
    const day = dateRange({ from: '2026-12-30', to: '2026-12-30' });
    expect(new Date(day.start).toISOString()).toBe('2026-12-29T17:00:00.000Z');
    expect(() => dateRange({ from: '2026-02-29' })).toThrow();
  });
  it('rejects invalid origins', () => {
    for (const url of ['//x', 'https://x/a', 'https://x@host', 'https://x?q'])
      expect(validOrigin(url)).toBeUndefined();
  });
  it('validates PG fields without leaking credentials', () => {
    const old = process.env;
    try {
      process.env = { ...old, DB_HOST: 'localhost', DB_PORT: '70000' };
      expect(databaseOptions).toThrow('DB_PORT');
    } finally {
      process.env = old;
    }
  });
});
