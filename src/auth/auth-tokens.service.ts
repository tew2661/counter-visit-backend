import { ForbiddenException, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { unauthorized } from './permissions';

export const SESSION_TTL = 8 * 3600;
const ACCESS_TTL = 15 * 60;
const names = {
  access: 'visitly_access',
  refresh: 'visitly_refresh',
  csrf: 'visitly_csrf',
};
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
type Purpose = 'access' | 'refresh';
export type Session = {
  sid: string;
  sub: string;
  version: number;
  exp: number;
};
type Claims = Session & { purpose: Purpose };

function cookie(req: Request, name: string): string {
  const value: unknown = req.cookies?.[name];
  return typeof value === 'string' ? value : '';
}

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

@Injectable()
export class AuthTokens {
  private readonly accessKey: string;
  private readonly refreshKey: string;
  private readonly options = {
    path: '/api/admin',
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: process.env.APP_PROTOCOL === 'https',
  };

  constructor(private readonly jwt: JwtService) {
    const { JWT_SECRET, JWT_REFRESH_SECRET, APP_PROTOCOL } = process.env;
    if (
      !JWT_SECRET ||
      !JWT_REFRESH_SECRET ||
      JWT_SECRET === JWT_REFRESH_SECRET ||
      JWT_SECRET.length < 32 ||
      JWT_REFRESH_SECRET.length < 32
    ) {
      throw new Error(
        'Configure distinct JWT_SECRET and JWT_REFRESH_SECRET of at least 32 characters',
      );
    }
    if (APP_PROTOCOL !== 'http' && APP_PROTOCOL !== 'https')
      throw new Error('Invalid APP_PROTOCOL');
    this.accessKey = JWT_SECRET;
    this.refreshKey = JWT_REFRESH_SECRET;
  }

  read(req: Request, purpose: Purpose): Session | undefined {
    const token = cookie(req, names[purpose]);
    if (!token) return;
    try {
      const claims = this.jwt.verify<Claims>(token, {
        secret: purpose === 'access' ? this.accessKey : this.refreshKey,
        issuer: 'visitly',
        audience: 'visitly-admin',
        algorithms: ['HS256'],
      });
      if (
        claims.purpose === purpose &&
        uuid.test(claims.sid) &&
        uuid.test(claims.sub) &&
        Number.isSafeInteger(claims.exp) &&
        Number.isSafeInteger(claims.version)
      )
        return claims;
    } catch {
      // Missing, malformed and expired credentials have the same public response.
      return undefined;
    }
  }

  private mac(payload: string) {
    return createHmac('sha256', this.accessKey)
      .update('visitly-csrf:' + payload)
      .digest('base64url');
  }

  // An independent signed nonce binds both copies to the same browser session.
  // The session id is only a lookup key; neither this string nor the id logs in.
  private setCsrf(res: Response, scope: string, ttl: number) {
    const payload = scope + '.' + randomBytes(24).toString('base64url');
    const csrfToken = payload + '.' + this.mac(payload);
    res.cookie(names.csrf, csrfToken, { ...this.options, maxAge: ttl * 1000 });
    return csrfToken;
  }

  private validScope(token: string) {
    const [scope, nonce, tag, extra] = token.split('.');
    if (
      extra !== undefined ||
      !nonce ||
      !tag ||
      (scope !== 'guest' && !uuid.test(scope))
    )
      return;
    if (equal(tag, this.mac(scope + '.' + nonce))) return scope;
  }

  csrf(req: Request, res: Response) {
    const scope =
      this.read(req, 'refresh')?.sid ??
      this.read(req, 'access')?.sid ??
      'guest';
    const current = cookie(req, names.csrf);
    const csrfToken =
      this.validScope(current) === scope
        ? current
        : this.setCsrf(res, scope, SESSION_TTL);
    return { csrfToken };
  }

  requireCsrf(req: Request, expectedSid?: string): string {
    const token = cookie(req, names.csrf);
    const scope = this.validScope(token);
    if (
      !scope ||
      (expectedSid && expectedSid !== scope) ||
      !equal(token, req.get('X-Visitly-CSRF') ?? '')
    ) {
      throw new ForbiddenException('ยืนยันคำขอไม่ได้ กรุณาโหลดหน้าใหม่');
    }
    return scope;
  }

  issue(res: Response, session: Session, csrfToken?: string) {
    const ttl = session.exp - Math.floor(Date.now() / 1000);
    if (ttl <= 0) throw unauthorized();
    for (const purpose of ['access', 'refresh'] as const) {
      const lifetime = purpose === 'access' ? Math.min(ACCESS_TTL, ttl) : ttl;
      const token = this.jwt.sign(
        {
          sid: session.sid,
          sub: session.sub,
          version: session.version,
          purpose,
        },
        {
          secret: purpose === 'access' ? this.accessKey : this.refreshKey,
          algorithm: 'HS256',
          issuer: 'visitly',
          audience: 'visitly-admin',
          expiresIn: lifetime,
        },
      );
      res.cookie(names[purpose], token, {
        ...this.options,
        maxAge: lifetime * 1000,
      });
    }
    return {
      ok: true,
      csrfToken: csrfToken ?? this.setCsrf(res, session.sid, ttl),
    };
  }

  clear(res: Response) {
    for (const name of Object.values(names))
      res.clearCookie(name, this.options);
  }
}
