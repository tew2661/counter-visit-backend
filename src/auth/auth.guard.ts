import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import {
  POLICY,
  type AuthRequest,
  type PermissionCode,
} from './access.decorator';
import { AuthTokens } from './auth-tokens.service';
import { checkAccess, forbidden, unauthorized } from './permissions';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DataSource,
    private readonly tokens: AuthTokens,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.getAllAndOverride<PermissionCode | 'public'>(
      POLICY,
      [context.getHandler(), context.getClass()],
    );
    // Public auth routes have their own CSRF and credential checks. No route
    // without an explicit access policy is reachable.
    if (policy === 'public') return true;
    if (!policy) throw forbidden();
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const access = this.tokens.read(req, 'access');
    if (!access) throw unauthorized();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      this.tokens.requireCsrf(req, access.sid);
    }
    await checkAccess(this.db.manager, access.sub, access.sid, policy);
    req.user = { id: access.sub };
    return true;
  }
}
