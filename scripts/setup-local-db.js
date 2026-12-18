/**
 * One-time local PostgreSQL setup (Windows / native Postgres).
 * Run: node scripts/setup-local-db.js
 *
 * Uses postgres superuser from env or defaults below.
 */
const { Client } = require('pg');

const SUPERUSER = process.env.PG_SUPERUSER || 'postgres';
const SUPERPASS = process.env.PG_SUPERPASS || '12345678';
const DB_USER = process.env.DB_USERNAME || 'pim_user';
const DB_PASS = process.env.DB_PASSWORD || '12345678';
const DB_NAME = process.env.DB_DATABASE || 'pim_db';

async function run() {
  const admin = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: +(process.env.DB_PORT || 5432),
    user: SUPERUSER,
    password: SUPERPASS,
    database: 'postgres',
  });
  await admin.connect();

  const roleExists = await admin.query(
    'SELECT 1 FROM pg_roles WHERE rolname = $1',
    [DB_USER],
  );
  if (roleExists.rowCount === 0) {
    await admin.query(`CREATE USER ${DB_USER} WITH PASSWORD '${DB_PASS}'`);
    console.log(`Created user ${DB_USER}`);
  } else {
    await admin.query(`ALTER USER ${DB_USER} WITH PASSWORD '${DB_PASS}'`);
    console.log(`Updated password for ${DB_USER}`);
  }

  const dbExists = await admin.query(
    'SELECT 1 FROM pg_database WHERE datname = $1',
    [DB_NAME],
  );
  if (dbExists.rowCount === 0) {
    await admin.query(`CREATE DATABASE ${DB_NAME} OWNER ${DB_USER}`);
    console.log(`Created database ${DB_NAME}`);
  } else {
    await admin.query(`ALTER DATABASE ${DB_NAME} OWNER TO ${DB_USER}`);
    console.log(`Database ${DB_NAME} ready`);
  }

  await admin.end();

  const db = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: +(process.env.DB_PORT || 5432),
    user: SUPERUSER,
    password: SUPERPASS,
    database: DB_NAME,
  });
  await db.connect();

  const grants = [
    `GRANT ALL PRIVILEGES ON DATABASE ${DB_NAME} TO ${DB_USER}`,
    `GRANT ALL ON SCHEMA public TO ${DB_USER}`,
    `GRANT CREATE ON SCHEMA public TO ${DB_USER}`,
    `ALTER SCHEMA public OWNER TO ${DB_USER}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO ${DB_USER}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO ${DB_USER}`,
    'CREATE EXTENSION IF NOT EXISTS "uuid-ossp"',
    `CREATE SEQUENCE IF NOT EXISTS product_sku_seq START WITH 1 INCREMENT BY 1 NO MINVALUE MAXVALUE 9999999 CACHE 1`,
    `GRANT ALL ON SEQUENCE product_sku_seq TO ${DB_USER}`,
  ];

  for (const sql of grants) {
    await db.query(sql);
  }

  await db.end();

  const test = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: +(process.env.DB_PORT || 5432),
    user: DB_USER,
    password: DB_PASS,
    database: DB_NAME,
  });
  await test.connect();
  await test.query('SELECT 1');
  await test.end();

  console.log(`\nDone. Use in .env:`);
  console.log(`  DB_USERNAME=${DB_USER}`);
  console.log(`  DB_PASSWORD=${DB_PASS}`);
  console.log(`  DB_DATABASE=${DB_NAME}`);
}

run().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
