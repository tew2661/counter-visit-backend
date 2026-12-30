import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { PermissionCode } from './access.decorator';

const grant = `
  FROM users u
  JOIN user_roles ur ON ur.user_id = u.id
  JOIN roles r ON r.code = ur.role_code AND r.active
  JOIN role_permissions rp ON rp.role_code = r.code
  JOIN permissions p ON p.code = rp.permission_code AND p.active
  WHERE u.id = $1 AND u.active AND p.code = $2
  LIMIT 1`;

export const forbidden = () => new ForbiddenException('ไม่มีสิทธิ์ดำเนินการนี้');
export const unauthorized = () =>
  new UnauthorizedException('กรุณาเข้าสู่ระบบอีกครั้ง');

// The grant and the session must be valid in the same database snapshot.
export async function checkAccess(
  manager: EntityManager,
  userId: string,
  sessionId: string,
  permission: PermissionCode,
) {
  const [session] = await manager.query<{ allowed: boolean }[]>(
    `
    SELECT EXISTS(SELECT 1 ${grant}) AS allowed
    FROM auth_sessions s JOIN users account ON account.id = s.user_id
    WHERE s.id = $3 AND s.user_id = $1 AND s.expires_at > now() AND account.active
  `,
    [userId, permission, sessionId],
  );
  if (!session) throw unauthorized();
  if (!session.allowed) throw forbidden();
}

// Inside a mutation's transaction, prevent the decisive grant being withdrawn
// between the authorization check and the business write.
export async function assertPermission(
  manager: EntityManager,
  userId: string,
  permission: PermissionCode,
): Promise<void> {
  const grants = await manager.query<{ ok: number }[]>(
    `SELECT 1 AS ok ${grant} FOR SHARE`,
    [userId, permission],
  );
  if (!grants.length) throw forbidden();
}
