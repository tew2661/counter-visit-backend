import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { databaseOptions } from '../config';
export default new DataSource({
  ...databaseOptions(),
  migrations: [__dirname + '/../migrations/*.{ts,js}'],
});
