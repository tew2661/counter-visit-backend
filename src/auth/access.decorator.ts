import { SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

export type PermissionCode = 'reports.read' | 'sites.write';
export type AuthRequest = Request & { user: { id: string } };
export const POLICY = Symbol('route-access');
export const Public = () => SetMetadata(POLICY, 'public');
export const Permission = (permission: PermissionCode) =>
  SetMetadata(POLICY, permission);
