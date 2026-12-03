import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Schema inicial. Escrito à mão (em vez de synchronize) para manter
 * constraints explícitas: CHECKs de valores, chaves únicas de idempotência
 * e índices usados pelos filtros de listagem.
 */
export class InitialSchema1764720000000 implements MigrationInterface {
  name = 'InitialSchema1764720000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE users (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name          varchar(120) NOT NULL,
        email         varchar(254) NOT NULL,
        password_hash varchar(100) NOT NULL,
        created_at    timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_users_email UNIQUE (email)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE products (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sku         varchar(40)  NOT NULL,
        name        varchar(120) NOT NULL,
        description text         NOT NULL,
        price_cents integer      NOT NULL,
        active      boolean      NOT NULL DEFAULT true,
        created_at  timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_products_sku UNIQUE (sku),
        CONSTRAINT ck_products_price_positive CHECK (price_cents > 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE payments (
        id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id            uuid         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        product_id         uuid         NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        quantity           integer      NOT NULL,
        amount_cents       integer      NOT NULL,
        currency           char(3)      NOT NULL DEFAULT 'BRL',
        method             varchar(20)  NOT NULL DEFAULT 'pix',
        status             varchar(20)  NOT NULL,
        gateway            varchar(30)  NOT NULL,
        gateway_payment_id varchar(100),
        pix_code           text,
        idempotency_key    varchar(255),
        request_hash       char(64),
        failure_code       varchar(60),
        failure_message    varchar(500),
        created_at         timestamptz  NOT NULL DEFAULT now(),
        updated_at         timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_payments_gateway_payment_id UNIQUE (gateway_payment_id),
        CONSTRAINT uq_payments_user_idempotency_key UNIQUE (user_id, idempotency_key),
        CONSTRAINT ck_payments_quantity CHECK (quantity BETWEEN 1 AND 10),
        CONSTRAINT ck_payments_amount_positive CHECK (amount_cents > 0),
        CONSTRAINT ck_payments_method CHECK (method IN ('pix')),
        CONSTRAINT ck_payments_status CHECK (status IN
          ('pending','approved','declined','failed','cancelled','expired','refunded'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX idx_payments_user_created_at ON payments (user_id, created_at DESC)`,
    );
    await queryRunner.query(`CREATE INDEX idx_payments_status ON payments (status)`);

    await queryRunner.query(`
      CREATE TABLE payment_events (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        payment_id  uuid        NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
        from_status varchar(20),
        to_status   varchar(20) NOT NULL,
        source      varchar(20) NOT NULL,
        detail      jsonb,
        created_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_payment_events_source CHECK (source IN ('api','gateway','webhook','simulation'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX idx_payment_events_payment_created ON payment_events (payment_id, created_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE webhook_events (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        provider    varchar(30)  NOT NULL,
        event_id    varchar(100) NOT NULL,
        type        varchar(60)  NOT NULL,
        payload     jsonb        NOT NULL,
        result      varchar(40),
        payment_id  uuid REFERENCES payments(id) ON DELETE SET NULL,
        received_at timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT uq_webhook_events_provider_event UNIQUE (provider, event_id)
      )
    `);

    // Catálogo inicial da loja (IDs fixos para facilitar testes pelo Swagger).
    await queryRunner.query(`
      INSERT INTO products (id, sku, name, description, price_cents) VALUES
        ('6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01', 'EBOOK-NEST', 'E-book: APIs com NestJS',
         'Guia prático para construir APIs REST com NestJS, TypeORM e PostgreSQL.', 3990),
        ('6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e02', 'CURSO-PIX', 'Curso: Integração Pix na prática',
         'Curso em vídeo sobre cobranças Pix, webhooks e conciliação.', 14990),
        ('6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e03', 'PACK-README', 'Pack de templates de README',
         'Modelos de README e documentação para projetos open source.', 1990)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE webhook_events`);
    await queryRunner.query(`DROP TABLE payment_events`);
    await queryRunner.query(`DROP TABLE payments`);
    await queryRunner.query(`DROP TABLE products`);
    await queryRunner.query(`DROP TABLE users`);
  }
}
