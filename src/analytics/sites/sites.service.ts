import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches, isUUID } from 'class-validator';
import { createHash, randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { assertPermission } from '../../auth/permissions';
import { validOrigin } from '../../config';
import { Site } from '../../database/entities';

const trim = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
export class NewSite {
  @ApiProperty({ example: 'ร้านตัวอย่าง' })
  @trim()
  @IsString()
  @Length(1, 80)
  @Matches(/^[^\p{Cc}]+$/u)
  name: string;
  @ApiProperty({ example: 'https://shop.example.com' })
  @trim()
  @IsString()
  @Length(1, 301)
  origin: string;
}
@Injectable()
export class SitesService {
  constructor(private readonly db: DataSource) {}
  async create(user: string, key: string, input: NewSite) {
    if (!isUUID(key, '4'))
      throw new BadRequestException('กรุณาระบุ Idempotency-Key แบบ UUID v4');
    const { name } = input;
    const origin = validOrigin(input.origin);
    if (!origin) {
      const message = 'ระบุที่อยู่หลัก เช่น https://shop.example.com';
      throw new BadRequestException({
        message,
        errors: [{ field: 'origin', code: 'origin', message }],
      });
    }
    const id = 'web_' + randomBytes(12).toString('hex');
    const hash = createHash('sha256')
      .update(JSON.stringify([name, origin]))
      .digest('hex');
    return this.db.transaction(async (manager) => {
      await assertPermission(manager, user, 'sites.write');
      // The deferrable FK lets us reserve the request before inserting the site, in one transaction.
      const reservation = await manager.query<{ site_id: string }[]>(
        `INSERT INTO site_requests(user_id,request_key,fingerprint,site_id)
    VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING site_id`,
        [user, key, hash, id],
      );
      if (!reservation.length) {
        const [prior] = await manager.query<{ site_id: string }[]>(
          'SELECT site_id FROM site_requests WHERE user_id=$1 AND request_key=$2 AND fingerprint=$3',
          [user, key, hash],
        );
        if (!prior)
          throw new ConflictException({
            message: 'ข้อมูลเปลี่ยนไป กรุณาส่งคำขอใหม่',
            code: 'KEY_REUSED',
          });
        return { site: { id: prior.site_id, name, origin } };
      }
      const created = await manager
        .createQueryBuilder()
        .insert()
        .into(Site)
        .values({
          id,
          name,
          origin,
          createdAt: String(Date.now()),
          pathPrefix: '/',
        })
        .orIgnore()
        .returning(['id'])
        .execute();
      if (!created.raw.length)
        throw new ConflictException({
          message: 'มีเว็บไซต์นี้อยู่แล้ว ใช้โค้ดติดตั้งเดิมได้เลย',
          code: 'SITE_EXISTS',
        });
      return { site: { id, name, origin } };
    });
  }
}
