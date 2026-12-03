import 'reflect-metadata';
import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildTypeOrmOptions } from './typeorm.options';

/** DataSource usado pela CLI do TypeORM (npm run migration:run). */
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL não definida (veja .env.example)');
}

export default new DataSource(buildTypeOrmOptions(databaseUrl, false));
