import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

const toBool = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? ['true', '1', 'yes'].includes(value.toLowerCase()) : value;

/**
 * Esquema das variáveis de ambiente. A aplicação não sobe se alguma
 * variável obrigatória estiver ausente ou inválida (fail fast).
 */
export class EnvironmentVariables {
  @IsIn(['development', 'production', 'test'])
  NODE_ENV: 'development' | 'production' | 'test' = 'development';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  @IsIn(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
  LOG_LEVEL = 'info';

  @IsString()
  DATABASE_URL: string;

  @Transform(toBool)
  @IsBoolean()
  DB_RUN_MIGRATIONS = true;

  @IsString()
  @MinLength(32, { message: 'JWT_SECRET deve ter pelo menos 32 caracteres' })
  JWT_SECRET: string;

  @Type(() => Number)
  @IsInt()
  @Min(60)
  JWT_EXPIRES_IN_SECONDS: number = 3600;

  @IsUrl({ require_tld: false, require_protocol: true })
  JUNTOSEFAZ_BASE_URL = 'https://www.juntosefaz.com.br/gateway/api/v1';

  @IsString()
  @MinLength(1)
  JUNTOSEFAZ_API_TOKEN: string;

  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(60000)
  JUNTOSEFAZ_TIMEOUT_MS: number = 10000;

  @IsString()
  @MinLength(32, { message: 'WEBHOOK_SECRET deve ter pelo menos 32 caracteres' })
  WEBHOOK_SECRET: string;

  @Type(() => Number)
  @IsInt()
  @Min(30)
  WEBHOOK_TOLERANCE_SECONDS: number = 300;

  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_LIMIT: number = 100;

  @Type(() => Number)
  @IsInt()
  @Min(1000)
  THROTTLE_TTL_MS: number = 60000;
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    const details = errors
      .map((e) => `${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`)
      .join('\n  ');
    throw new Error(`Variáveis de ambiente inválidas:\n  ${details}`);
  }
  return validated;
}
