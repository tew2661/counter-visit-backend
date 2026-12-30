import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import { DataSource } from 'typeorm';
import { AuthTokens, SESSION_TTL, type Session } from './auth-tokens.service';
import { unauthorized } from './permissions';

const derive = promisify(scrypt);
type Account = { id: string; password_salt: Buffer; password_hash: Buffer };
type RefreshState = { version: number; recent: boolean };
const failedLogin = () => new UnauthorizedException('รหัสผ่านผู้ดูแลไม่ถูกต้อง');

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DataSource,
    private readonly tokens: AuthTokens,
  ) {}

  async login(req: Request, res: Response, password: string) {
    const prior = this.tokens.requireCsrf(req);
    const [account] = await this.db.query<Account[]>(`
      SELECT id, password_salt, password_hash FROM users WHERE login = 'admin' AND active
    `);
    if (!account) throw failedLogin();
    const digest = createHash('sha256').update(password).digest('hex');
    const verifier = (await derive(
      digest,
      account.password_salt,
      64,
    )) as Buffer;
    if (!timingSafeEqual(verifier, account.password_hash)) throw failedLogin();

    const session = await this.db.transaction(async (manager) => {
      // The account or its credential could have changed while scrypt was running.
      const [created] = await manager.query<Session[]>(
        `
        INSERT INTO auth_sessions(user_id, expires_at)
        SELECT id, date_trunc('second',now()) + $3 * interval '1 second'
        FROM users WHERE id = $1 AND password_hash = $2 AND active FOR SHARE
        RETURNING id AS sid, user_id AS sub, version, extract(epoch FROM expires_at)::int AS exp
      `,
        [account.id, account.password_hash, SESSION_TTL],
      );
      if (!created) throw failedLogin();
      if (prior !== 'guest')
        await manager.query('DELETE FROM auth_sessions WHERE id = $1', [prior]);
      await manager.query(
        'DELETE FROM auth_sessions WHERE expires_at <= now()',
      );
      return created;
    });
    return this.tokens.issue(res, session);
  }

  async refresh(req: Request, res: Response) {
    // Never use an access token as a refresh credential.
    const credential = this.tokens.read(req, 'refresh');
    const scope = this.tokens.requireCsrf(req, credential?.sid);
    if (!credential) {
      await this.revoke(scope, res);
      throw unauthorized();
    }
    const { sid, sub, version } = credential;
    const session = await this.db.transaction(async (manager) => {
      const [state] = await manager.query<RefreshState[]>(
        `
        SELECT s.version, s.rotated_at > clock_timestamp() - interval '10 seconds' AS recent
        FROM auth_sessions s JOIN users u ON u.id = s.user_id AND u.active
        WHERE s.id = $1 AND s.user_id = $2 AND s.expires_at > clock_timestamp()
        FOR UPDATE OF s FOR SHARE OF u
      `,
        [sid, sub],
      );
      if (!state) {
        await manager.query('DELETE FROM auth_sessions WHERE id = $1', [sid]);
        return;
      }
      // Concurrent tabs converge on one rotation. A later replay of the old
      // credential revokes the session, including access cookies already issued.
      if (
        state.recent &&
        (version === state.version || version === state.version - 1)
      ) {
        return { ...credential, version: state.version };
      }
      if (version !== state.version) {
        await manager.query('DELETE FROM auth_sessions WHERE id = $1', [sid]);
        return;
      }
      await manager.query(
        `
        UPDATE auth_sessions SET version = version + 1, rotated_at = clock_timestamp()
        WHERE id = $1
      `,
        [sid],
      );
      return { ...credential, version: version + 1 };
    });
    if (!session) {
      this.tokens.clear(res);
      throw unauthorized();
    }
    return this.tokens.issue(res, session, req.get('X-Visitly-CSRF'));
  }

  async logout(req: Request, res: Response) {
    const session =
      this.tokens.read(req, 'refresh') ?? this.tokens.read(req, 'access');
    const scope = this.tokens.requireCsrf(req, session?.sid);
    await this.revoke(scope, res);
    return { ok: true };
  }

  private async revoke(scope: string, res: Response) {
    if (scope !== 'guest')
      await this.db.query('DELETE FROM auth_sessions WHERE id = $1', [scope]);
    this.tokens.clear(res);
  }
}
