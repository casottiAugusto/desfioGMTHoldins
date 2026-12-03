/**
 * Variáveis usadas pelos testes e2e. Precisam existir antes de o AppModule ser
 * importado, porque o ConfigModule valida o ambiente nesse momento.
 * O banco de testes é criado automaticamente pelo docker compose (docker/postgres/init.sql).
 */
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/loja_digital_test';
process.env.DB_RUN_MIGRATIONS = 'true';
process.env.JWT_SECRET = 'jwt-secret-only-for-e2e-tests-0123456789abcdef';
process.env.JWT_EXPIRES_IN_SECONDS = '600';
process.env.JUNTOSEFAZ_BASE_URL = 'https://gateway.invalid/api/v1';
process.env.JUNTOSEFAZ_API_TOKEN = 'nao-usado-o-gateway-e-substituido-por-um-fake';
process.env.WEBHOOK_SECRET = 'webhook-secret-only-for-e2e-tests-0123456789';
process.env.WEBHOOK_TOLERANCE_SECONDS = '300';
process.env.THROTTLE_LIMIT = '1000';
process.env.THROTTLE_TTL_MS = '60000';
