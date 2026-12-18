import { DataSource } from 'typeorm';
import { config } from 'dotenv';
import * as path from 'path';

config();

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT, 10) || 5432,
  username: process.env.DB_USERNAME || 'pim_user',
  password: process.env.DB_PASSWORD || 'pim_password',
  database: process.env.DB_DATABASE || 'digifun_pim',
  synchronize:
    process.env.INITIAL_SYNC === 'true' ||
    (process.env.TYPEORM_SYNCHRONIZE === 'true' &&
      process.env.NODE_ENV !== 'production'),
  logging: process.env.NODE_ENV === 'development',
  entities: [path.join(__dirname, 'entities', '*.entity{.ts,.js}')],
  migrations: [path.join(__dirname, 'migrations', '*{.ts,.js}')],
  subscribers: [],
});