import { jest } from '@jest/globals';
import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';
import type { DataSource, EntityManager } from 'typeorm';
import { Permission, type AuthRequest } from './access.decorator';
import { AuthTokens, SESSION_TTL } from './auth-tokens.service';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { assertPermission } from './permissions';

const user = randomUUID();
const password = randomBytes(32).toString('hex');
const digest = createHash('sha256').update(password).digest('hex');
const salt = randomBytes(16);
const account = {
  id: user,
  password_salt: salt,
  password_hash: scryptSync(digest, salt, 64),
};

class SiteActions {
  @Permission('sites.write')
  create(this: void) {}
  unmarked(this: void) {}
}

function fixture(protocol = 'https') {
  process.env.APP_PROTOCOL = protocol;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_REFRESH_SECRET = randomBytes(32).toString('hex');
  const jar: Record<string, string> = {};
  const flags: Record<string, CookieOptions> = {};
  const response = {
    cookie(name: string, value: string, options: CookieOptions) {
      jar[name] = value;
      flags[name] = options;
    },
    clearCookie(name: string) {
      delete jar[name];
    },
  } as unknown as Response;
  const request = (csrf?: string, method = 'POST') =>
    ({
      method,
      cookies: { ...jar },
      get: (key: string) => (key === 'X-Visitly-CSRF' ? csrf : undefined),
    }) as unknown as AuthRequest;
  const query =
    jest.fn<(sql: string, params?: unknown[]) => Promise<unknown[]>>();
  const manager = { query } as unknown as EntityManager;
  const db = {
    query,
    manager,
    transaction: (work: (em: EntityManager) => Promise<unknown>) =>
      work(manager),
  } as unknown as DataSource;
  const tokens = new AuthTokens(new JwtService());
  const service = new AuthService(db, tokens);
  const controller = new AuthController(service, tokens);
  const guard = new AuthGuard(new Reflector(), db, tokens);
  const context = (req: Request, handler: Function) =>
    ({
      getClass: () => SiteActions,
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => req }),
    }) as unknown as ExecutionContext;
  const sid = randomUUID();
  const session = {
    sid,
    sub: user,
    version: 0,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL,
  };
  const signedIn = () => tokens.issue(response, session).csrfToken;
  return {
    jar,
    flags,
    response,
    request,
    query,
    manager,
    tokens,
    controller,
    guard,
    context,
    session,
    signedIn,
  };
}

afterEach(() => {
  jest.restoreAllMocks();
});

test('login requires a signed double submit, ignores stale access and returns only the CSRF value', async () => {
  const {
    query,
    request,
    response,
    controller,
    jar,
    flags,
    session,
    guard,
    context,
  } = fixture();
  jar.visitly_access = 'stale';
  const { csrfToken } = controller.csrf(request(), response);
  await expect(
    guard.canActivate(context(request(), Reflect.get(controller, 'login'))),
  ).resolves.toBe(true);
  await expect(
    controller.login({ password }, request(), response),
  ).rejects.toThrow(ForbiddenException);
  expect(query).not.toHaveBeenCalled();
  query.mockResolvedValueOnce([account]);
  await expect(
    controller.login({ password: digest }, request(csrfToken), response),
  ).rejects.toThrow(UnauthorizedException);
  query
    .mockResolvedValueOnce([account])
    .mockResolvedValueOnce([session])
    .mockResolvedValueOnce([]);
  const result = await controller.login(
    { password },
    request(csrfToken),
    response,
  );
  expect(result).toEqual({ ok: true, csrfToken: jar.visitly_csrf });
  expect(result.csrfToken).not.toBe(csrfToken);
  for (const key of ['visitly_access', 'visitly_refresh', 'visitly_csrf']) {
    expect(flags[key]).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/api/admin',
    });
  }
  expect(flags.visitly_access.maxAge).toBe(900000);
  expect(flags.visitly_refresh.maxAge).toBeLessThanOrEqual(28800000);
});

test('access checks live grants every time, enforces CSRF before writes and fails closed', async () => {
  const { query, request, guard, context, signedIn, session, manager } =
    fixture();
  const action = SiteActions.prototype.create;
  await expect(
    guard.canActivate(context(request(), SiteActions.prototype.unmarked)),
  ).rejects.toThrow(ForbiddenException);
  await expect(guard.canActivate(context(request(), action))).rejects.toThrow(
    UnauthorizedException,
  );
  const csrf = signedIn();
  await expect(
    guard.canActivate(context(request('wrong'), action)),
  ).rejects.toThrow(ForbiddenException);
  expect(query).not.toHaveBeenCalled();
  const req = request(csrf);
  query
    .mockResolvedValueOnce([{ allowed: true }])
    .mockResolvedValueOnce([{ allowed: false }])
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error('DB unavailable'));
  await expect(guard.canActivate(context(req, action))).resolves.toBe(true);
  expect(req.user.id).toBe(user);
  expect(query).toHaveBeenCalledWith(expect.any(String), [
    user,
    'sites.write',
    session.sid,
  ]);
  await expect(guard.canActivate(context(req, action))).rejects.toThrow(
    ForbiddenException,
  );
  await expect(guard.canActivate(context(req, action))).rejects.toThrow(
    UnauthorizedException,
  );
  await expect(guard.canActivate(context(req, action))).rejects.toThrow(
    'DB unavailable',
  );
  query.mockResolvedValueOnce([]);
  await expect(assertPermission(manager, user, 'sites.write')).rejects.toThrow(
    ForbiddenException,
  );
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('FOR SHARE'), [
    user,
    'sites.write',
  ]);
});

test('refresh does not require access, rotates once across tabs and never extends the absolute deadline', async () => {
  const {
    tokens,
    query,
    request,
    response,
    jar,
    flags,
    session,
    signedIn,
    controller,
  } = fixture('http');
  const csrf = signedIn();
  expect(flags.visitly_access.secure).toBe(false);
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now + 901000);
  expect(tokens.read(request(), 'access')).toBeUndefined();
  delete jar.visitly_access;
  const first = request(csrf),
    second = request(csrf);
  query
    .mockResolvedValueOnce([{ version: 0, recent: false }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ version: 1, recent: true }]);
  await expect(controller.refresh(first, response)).resolves.toEqual({
    ok: true,
    csrfToken: csrf,
  });
  const issued = jar.visitly_refresh;
  expect(issued).not.toBe(first.cookies.visitly_refresh);
  await controller.refresh(second, response);
  expect(jar.visitly_refresh).toBe(issued);
  expect(tokens.read(request(), 'refresh')).toMatchObject({
    version: 1,
    exp: session.exp,
  });
  expect(
    query.mock.calls.filter(([sql]) => sql.includes('UPDATE auth_sessions')),
  ).toHaveLength(1);
  jest.spyOn(Date, 'now').mockReturnValue(now + 28801000);
  expect(tokens.read(request(), 'refresh')).toBeUndefined();
});

test.each(['access', 'missing', 'malformed', 'revoked', 'replayed'])(
  'refuses %s refresh and clears credentials',
  async (kind) => {
    const { query, request, response, controller, jar, signedIn } = fixture();
    const csrf = signedIn();
    if (kind === 'access') jar.visitly_refresh = jar.visitly_access;
    if (kind === 'missing') delete jar.visitly_refresh;
    if (kind === 'malformed') jar.visitly_refresh = 'invalid';
    if (kind === 'revoked') query.mockResolvedValueOnce([]);
    if (kind === 'replayed')
      query.mockResolvedValueOnce([{ version: 1, recent: false }]);
    query.mockResolvedValueOnce([]);
    await expect(controller.refresh(request(csrf), response)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining('DELETE FROM auth_sessions'),
      expect.any(Array),
    );
    expect(jar).toEqual({});
  },
);

test('rejects forged or mismatched session CSRF and revokes logout even when a refresh is in flight', async () => {
  const {
    controller,
    tokens,
    request,
    response,
    jar,
    signedIn,
    session,
    query,
  } = fixture();
  const original = signedIn();
  jar.visitly_csrf = original + 'x';
  await expect(
    controller.logout(request(jar.visitly_csrf), response),
  ).rejects.toThrow(ForbiddenException);
  tokens.issue(response, { ...session, sid: randomUUID() });
  jar.visitly_csrf = original;
  await expect(controller.refresh(request(original), response)).rejects.toThrow(
    ForbiddenException,
  );
  expect(query).not.toHaveBeenCalled();
  const valid = signedIn();
  const late = request(valid);
  query
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([]);
  await expect(controller.logout(request(valid), response)).resolves.toEqual({
    ok: true,
  });
  expect(jar).toEqual({});
  await expect(controller.refresh(late, response)).rejects.toThrow(
    UnauthorizedException,
  );
  expect(jar).toEqual({});
});
