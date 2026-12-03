import { join } from 'node:path';
import { DataSourceOptions } from 'typeorm';
import { PaymentEvent } from '../payments/entities/payment-event.entity';
import { Payment } from '../payments/entities/payment.entity';
import { Product } from '../products/product.entity';
import { User } from '../users/user.entity';
import { WebhookEvent } from '../webhooks/webhook-event.entity';

export const ENTITIES = [User, Product, Payment, PaymentEvent, WebhookEvent];

/** Opções compartilhadas entre a aplicação (TypeOrmModule) e a CLI de migrations. */
export function buildTypeOrmOptions(databaseUrl: string, runMigrations: boolean): DataSourceOptions {
  return {
    type: 'postgres',
    url: databaseUrl,
    entities: ENTITIES,
    // Funciona tanto em src/ (ts-node) quanto em dist/ (js compilado).
    migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
    migrationsRun: runMigrations,
    synchronize: false,
    logging: ['error', 'migration'],
  };
}
