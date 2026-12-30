import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createApp } from '../src/bootstrap';
import { settings } from '../src/config';
import { version } from '../src/app.service';

describe('Visitly isolated PostgreSQL', () => {
  let app: NestExpressApplication, db: DataSource, origin: string, host: string;
  const browser = () => request.agent(app.getHttpServer());
  let agent: ReturnType<typeof browser>, csrf: string;
  const send = (route: string) =>
    agent
      .post('/api/admin/' + route)
      .set('Host', host)
      .set('Origin', origin)
      .set('X-Visitly-CSRF', csrf);
  const get = (route: string) => agent.get('/api/' + route).set('Host', host);
  beforeAll(async () => {
    if (
      process.env.DB_DATABASE !== 'counter_visit_test' ||
      !process.env.TEST_ADMIN_PASSWORD ||
      (!['127.0.0.1', 'localhost'].includes(process.env.DB_HOST ?? '') &&
        !process.env.DB_HOST?.startsWith('/private/tmp/visitly-qa-'))
    )
      throw new Error(
        'Use the isolated counter_visit_test PostgreSQL and TEST_ADMIN_PASSWORD only',
      );
    origin = settings().origins[0];
    host = new URL(settings().publicOrigin).hostname;
    app = await createApp();
    db = app.get(DataSource);
    agent = browser();
  });
  afterAll(async () => {
    await app?.close();
  });
  it('serves health, generated swagger and per-response CSP', async () => {
    await get('health').expect(200, {
      version,
      ok: true,
      service: 'counter-visit',
    });
    const api = await get('openapi.json').expect(200);
    expect(api.body.paths['/api/sites/{id}/visits'].post).toBeDefined();
    const a = await get('docs').expect(200),
      b = await get('docs').expect(200);
    const nonce = a.text.match(/nonce="([^"]+)"/)?.[1];
    expect(nonce).toBeTruthy();
    expect(a.headers['content-security-policy']).toContain('nonce-' + nonce);
    expect(a.text).not.toEqual(b.text);
  });
  it('checks host, exact origin, CSRF and credentials', async () => {
    await get('health').set('Host', 'bad.invalid').expect(403);
    const bad = await get('admin/sites')
      .set('Origin', 'http://127.0.0.1:65000')
      .expect(403);
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    await get('admin/sites').expect(401);
    csrf = (await get('admin/csrf').expect(200)).body.csrfToken;
    await send('session')
      .set('X-Visitly-CSRF', 'bad')
      .send({ password: 'x' })
      .expect(403);
    await send('session').send({ password: 'x' }).expect(401);
    const response = await send('session')
      .send({ password: process.env.TEST_ADMIN_PASSWORD })
      .expect(200);
    expect(response.headers['set-cookie']).toHaveLength(3);
    csrf = response.body.csrfToken;
    await get('admin/sites').expect(200);
  });
  it('checks live grants and restores only the isolated fixture', async () => {
    const sql =
      "DELETE FROM role_permissions WHERE role_code='admin' AND permission_code='reports.read' RETURNING role_code";
    const rows = await db.query(sql);
    try {
      expect(rows[1]).toBe(1);
      await get('admin/sites').expect(403);
    } finally {
      if (rows[1])
        await db.query(
          "INSERT INTO role_permissions VALUES ('admin','reports.read')",
        );
    }
    await get('admin/sites').expect(200);
  });
  it('refreshes with a stale access cookie, handles multi-tab rotation', async () => {
    const replies = await Promise.all([
      send('refresh').send({}),
      send('refresh').send({}),
    ]);
    expect(replies.map((x) => x.status)).toEqual([200, 200]);
    csrf = replies[0].body.csrfToken;
    await get('admin/session').expect(200);
  });
  it('validates, normalizes and atomically deduplicates addition', async () => {
    const key = randomUUID(),
      site = { origin: 'https://' + key + '.example', name: ' Test ' };
    const create = (name = site.name) =>
      send('sites')
        .set('Idempotency-Key', key)
        .send({ ...site, name });
    const bad = await create('   ').expect(400);
    expect(bad.body.errors[0].field).toBe('name');
    const results = await Promise.all([
      create().expect(201),
      create().expect(201),
    ]);
    expect(results[0].body).toEqual(results[1].body);
    expect(results[0].body.site.name).toBe('Test');
    await create('Changed').expect(409);
    await get('admin/sites?size=30&search=' + key)
      .expect(200)
      .expect((r) => expect(r.body.total).toBe(1));
  });
  it('isolates websites, retries, origin and date filters', async () => {
    const post = () =>
      agent
        .post('/api/sites/demo_web1/visits')
        .set('Host', host)
        .set('Origin', origin)
        .set('User-Agent', 'Android Mobile Chrome/122');
    const path = '/web1/',
      payload = { path, eventId: randomUUID(), visitorId: randomUUID() };
    await post()
      .send({ ...payload, path: '/web3' })
      .expect(403);
    await post()
      .set('Origin', 'https://wrong.example')
      .send(payload)
      .expect(403);
    const initial = (await get('sites/demo_web1/count')).body.totalVisits;
    const writes = await Promise.all([
      post().send(payload),
      post().send(payload),
    ]);
    expect(writes.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 201,
    ]);
    await post()
      .send({ ...payload, visitorId: randomUUID() })
      .expect(409);
    expect((await get('sites/demo_web1/count')).body.totalVisits).toBe(
      initial + 1,
    );
    const visits = await db.query(
      'SELECT site_id,device,browser,path FROM visits WHERE event_id=$1',
      [payload.eventId],
    );
    expect(visits).toEqual([
      { site_id: 'demo_web1', device: 'Mobile', browser: 'Chrome', path },
    ]);
    const q = '?site=demo_web1&device=Mobile&browser=Chrome';
    await get('admin/report' + q)
      .expect(200)
      .expect((r) => expect(r.body.summary.totalVisits).toBeGreaterThan(0));
    await get('admin/history' + q + '&size=1')
      .expect(200)
      .expect((r) => expect(r.body.rows[0].path).toBe(path));
    await get('admin/export.csv' + q)
      .expect(200)
      .expect((r) => expect(r.text).toContain('Chrome'));
    await get('admin/history?size=101').expect(400);
    await get('admin/report?from=2026-01-02&to=2026-01-01').expect(400);
  });
  it('revokes the session and denies refresh after logout', async () => {
    await send('logout').send({}).expect(200);
    await get('admin/sites').expect(401);
    csrf = (await get('admin/csrf')).body.csrfToken;
    await send('refresh').send({}).expect(401);
  });
});
