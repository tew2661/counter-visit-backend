import { config } from 'dotenv';
import { isIP } from 'node:net';
import { isFQDN } from 'class-validator';
import type { DataSourceOptions } from 'typeorm';
import { Site, Visit } from './database/entities';

config({ quiet: true });

const invalid = (name: string): never => {
  throw new Error('Invalid or missing setting: ' + name);
};
const field = (name: string) => process.env[name] || invalid(name);
function port(name: string) {
  const value = field(name);
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65535) invalid(name);
  return Number(value);
}
export function databaseOptions(): DataSourceOptions {
  return {
    type: 'postgres',
    host: field('DB_HOST'),
    port: port('DB_PORT'),
    database: field('DB_DATABASE'),
    username: field('DB_USERNAME'),
    password: field('DB_PASSWORD'),
    connectTimeoutMS: 5000,
    entities: [Site, Visit],
    migrationsTableName: 'visitly_migrations',
    synchronize: false,
    dropSchema: false,
    migrationsRun: false,
    installExtensions: false,
    logging: false,
  };
}
export function validOrigin(raw: string) {
  try {
    if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(raw)) return;
    const u = new URL(raw);
    if (!u.username && !u.password && u.origin.length <= 300) return u.origin;
  } catch {
    return;
  }
}
export function settings() {
  const protocol = field('APP_PROTOCOL');
  if (!['http', 'https'].includes(protocol)) invalid('APP_PROTOCOL');
  const origin = (raw: string, name: string) => {
    const normalized = validOrigin(raw);
    return normalized?.startsWith(protocol + '://') && normalized === raw
      ? normalized
      : invalid(name);
  };
  const publicOrigin = origin(field('PUBLIC_ORIGIN'), 'PUBLIC_ORIGIN');
  const hosts = field('ALLOWED_HOSTS')
    .split(',')
    .map((x) => x.trim().toLowerCase());
  for (const host of hosts) {
    if (!(
      isIP(host) ||
      (isFQDN(host, { require_tld: false }) && !/^[\d.]+$/.test(host))
    ))
      invalid('ALLOWED_HOSTS');
  }
  if (!hosts.includes(new URL(publicOrigin).hostname.replace(/^\[|\]$/g, '')))
    invalid('ALLOWED_HOSTS');
  const origins = field('ALLOWED_ORIGINS')
    .split(',')
    .map((x) => origin(x.trim(), 'ALLOWED_ORIGINS'));
  if (field('APP_TIMEZONE') !== 'Asia/Bangkok') invalid('APP_TIMEZONE');
  const hops = field('TRUST_PROXY_HOPS');
  if (!['0', '1'].includes(hops)) invalid('TRUST_PROXY_HOPS');
  for (const k of ['JWT_SECRET', 'JWT_REFRESH_SECRET'])
    if (!/^[\da-f]{64}$/.test(field(k))) invalid(k);
  if (field('JWT_SECRET') === field('JWT_REFRESH_SECRET'))
    invalid('JWT_REFRESH_SECRET');
  return {
    hosts,
    origins,
    publicOrigin,
    port: port('PORT'),
    hops: Number(hops),
  };
}
