import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

const envPath = fileURLToPath(new URL('../../.env.integration', import.meta.url));

const loaded = loadEnv({
  path: envPath,
  override: true,
  quiet: true,
});

if (loaded.error) {
  throw new Error(`Could not load integration environment: ${loaded.error.message}`);
}

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for integration tests');
}

const url = new URL(databaseUrl);

if (
  !['localhost', '127.0.0.1'].includes(url.hostname) ||
  url.port !== '3308' ||
  url.pathname !== '/bamaq_test' ||
  url.username !== 'bamaq_test'
) {
  throw new Error('Integration migrations must target bamaq_test at localhost:3308');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: databaseUrl,
  },
});
