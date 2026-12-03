import 'reflect-metadata';
import { validateEnv } from './env.validation';

const REQUIRED = {
  DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
  JWT_SECRET: 'j'.repeat(32),
  JUNTOSEFAZ_API_TOKEN: 'token',
  WEBHOOK_SECRET: 'w'.repeat(32),
};

describe('validateEnv', () => {
  it('usa os valores padrão quando as variáveis numéricas não são definidas', () => {
    const env = validateEnv({ ...REQUIRED });
    expect(env.PORT).toBe(3000);
    expect(env.THROTTLE_LIMIT).toBe(100);
  });

  it('converte variáveis numéricas recebidas como texto (como vêm de process.env)', () => {
    const env = validateEnv({
      ...REQUIRED,
      PORT: '8080',
      JWT_EXPIRES_IN_SECONDS: '7200',
      JUNTOSEFAZ_TIMEOUT_MS: '5000',
      WEBHOOK_TOLERANCE_SECONDS: '120',
      THROTTLE_LIMIT: '50',
      THROTTLE_TTL_MS: '30000',
    });
    expect(env).toMatchObject({
      PORT: 8080,
      JWT_EXPIRES_IN_SECONDS: 7200,
      JUNTOSEFAZ_TIMEOUT_MS: 5000,
      WEBHOOK_TOLERANCE_SECONDS: 120,
      THROTTLE_LIMIT: 50,
      THROTTLE_TTL_MS: 30000,
    });
  });

  it('converte DB_RUN_MIGRATIONS em booleano sem diferenciar maiúsculas', () => {
    expect(validateEnv({ ...REQUIRED, DB_RUN_MIGRATIONS: 'FALSE' }).DB_RUN_MIGRATIONS).toBe(false);
    expect(validateEnv({ ...REQUIRED, DB_RUN_MIGRATIONS: 'true' }).DB_RUN_MIGRATIONS).toBe(true);
  });

  it('recusa valores numéricos inválidos', () => {
    expect(() => validateEnv({ ...REQUIRED, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => validateEnv({ ...REQUIRED, JWT_EXPIRES_IN_SECONDS: '10' })).toThrow(/JWT_EXPIRES_IN_SECONDS/);
  });

  it('recusa quando falta uma variável obrigatória', () => {
    expect(() => validateEnv({ ...REQUIRED, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });
});
