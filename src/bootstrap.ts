import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { AppModule } from './app.module';
import { settings } from './config';
import { version } from './app.service';
import { ErrorResponse, security, validation } from './http';

export async function createApp() {
  const options = settings();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: ['warn', 'error'],
    abortOnError: false,
  });
  app.setGlobalPrefix('api');
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('trust proxy', options.hops || false);
  app.use(security(options));
  app.use(
    '/api/admin/session',
    rateLimit({
      windowMs: 60_000,
      limit: 15,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => req.method !== 'POST',
      skipSuccessfulRequests: true,
      message: { message: 'ลองเข้าสู่ระบบหลายครั้ง กรุณารอ 1 นาที' },
    }),
  );
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '12kb' });
  app.useGlobalPipes(validation);
  app.useGlobalFilters(new ErrorResponse());
  const doc = new DocumentBuilder()
    .setTitle('Visitly | Counter Visit API')
    .setVersion(version)
    .setDescription(
      'GET /api/admin/csrf ก่อนเข้าสู่ระบบ ส่งค่า csrfToken ใน X-Visitly-CSRF และใช้ค่าใหม่จาก session หรือ refresh ในคำขอถัดไป ใช้คุกกี้ HttpOnly สำหรับหน้าผู้ดูแล ส่วนตัวนับสาธารณะตรวจ Origin ของเว็บไซต์',
    )
    .addCookieAuth(
      'visitly_access',
      { type: 'apiKey', in: 'cookie' },
      'visitly_access',
    )
    .addCookieAuth(
      'visitly_refresh',
      { type: 'apiKey', in: 'cookie' },
      'visitly_refresh',
    )
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc), {
    jsonDocumentUrl: 'api/openapi.json',
    swaggerOptions: { validatorUrl: null, displayRequestDuration: true },
    customSiteTitle: 'Visitly | API',
  });
  await app.init();
  return app;
}
