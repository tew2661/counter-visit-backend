import {
  BadRequestException,
  ValidationPipe,
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { settings } from './config';

const messages: Record<string, string> = {
  name: 'กรุณาระบุชื่อเว็บไซต์ 1–80 ตัวอักษร',
  origin: 'กรุณาระบุที่อยู่หลักของเว็บไซต์',
  password: 'กรุณาระบุรหัสผ่าน',
  from: 'วันเริ่มต้นไม่ถูกต้อง',
  to: 'วันสิ้นสุดไม่ถูกต้อง',
  path: 'เส้นทางไม่ถูกต้อง',
  visitorId: 'visitorId ต้องเป็น UUID v4',
  eventId: 'eventId ต้องเป็น UUID v4',
};
export const validation = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  exceptionFactory: (issues) => {
    const errors = issues.map((issue) => ({
      field: issue.property,
      code: Object.keys(issue.constraints ?? {})[0] ?? 'invalid',
      message: messages[issue.property] ?? 'ข้อมูลไม่ถูกต้อง',
    }));
    return new BadRequestException({ message: errors[0]?.message, errors });
  },
});

@Catch()
export class ErrorResponse implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) {
      res.end();
      return;
    }
    const known = error instanceof HttpException;
    const status = known ? error.getStatus() : 500;
    const body = known ? error.getResponse() : null;
    const data = typeof body === 'object' && body ? body : {};
    const message =
      known && status < 500 ? error.message : 'ไม่สามารถประมวลผลคำขอได้';
    if (status >= 500)
      console.error(
        'Request failed',
        error instanceof Error ? error.name : 'unknown',
      );
    res
      .status(status)
      .json({ ...data, statusCode: status, error: message, message });
  }
}

export function security(config: ReturnType<typeof settings>) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin',
      'X-Frame-Options': 'DENY',
    });
    const host = req
      .get('host')
      ?.match(/^(\[[\da-f:]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i)?.[1]
      .toLowerCase()
      .replace(/^\[|\]$/g, '');
    if (!host || !config.hosts.includes(host)) return res.sendStatus(403);
    const origin = req.get('Origin');
    if (/^\/api\/admin(?:\/|$)/i.test(req.path)) {
      res.vary('Origin');
      if (origin && config.origins.includes(origin)) {
        res.set({
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Headers':
            'Content-Type, X-Visitly-CSRF, Idempotency-Key',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Expose-Headers': 'Content-Disposition',
        });
      } else if (origin || !['GET', 'HEAD'].includes(req.method))
        return res.status(403).json({ message: 'ที่อยู่ผู้ดูแลไม่ได้รับอนุญาต' });
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    if (
      req.method === 'POST' &&
      (req.headers['content-length'] !== '0' ||
        req.headers['transfer-encoding']) &&
      !req.is('application/json')
    )
      return res
        .status(415)
        .json({ message: 'กรุณาส่งข้อมูลแบบ application/json' });
    if (
      /^\/api\/(?:docs(?:\/(?:index\.html)?)?|example\.html)$/i.test(req.path)
    ) {
      const nonce = randomBytes(24).toString('base64');
      // Swagger injects two fixed SVG logo fill rules via its client bundle.
      const logo = req.path.startsWith('/api/docs')
        ? " 'sha256-RL3ie0nH+Lzz2YNqQN83mnU0J1ot4QL7b99vMdIX99w='"
        : '';
      res.set(
        'Content-Security-Policy',
        `default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; script-src 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'nonce-${nonce}'${logo}; img-src 'self' data:; connect-src 'self'`,
      );
      const send = res.send.bind(res);
      // Only trusted, server-owned HTML templates have script/style elements.
      res.send = (body: unknown) =>
        send(
          typeof body === 'string' &&
            res.get('Content-Type')?.startsWith('text/html')
            ? body
                .replace(/<(script|style)(?=[ >])/g, `<$1 nonce="${nonce}"`)
                .replace(
                  'style="position:absolute;width:0;height:0"',
                  'width="0" height="0"',
                )
            : body,
        );
    }
    next();
  };
}
