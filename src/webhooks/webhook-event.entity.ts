import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';

export type WebhookProcessingResult =
  | 'processed'
  | 'ignored_unknown_payment'
  | 'ignored_unknown_status'
  | 'ignored_same_status'
  | 'ignored_invalid_transition';

/**
 * Registro de cada webhook recebido. A unicidade de (provider, event_id)
 * garante idempotência: o mesmo evento entregue duas vezes é processado uma vez só.
 */
@Entity({ name: 'webhook_events' })
@Unique('uq_webhook_events_provider_event', ['provider', 'eventId'])
export class WebhookEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 30 })
  provider: string;

  @Column({ name: 'event_id', type: 'varchar', length: 100 })
  eventId: string;

  @Column({ type: 'varchar', length: 60 })
  type: string;

  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  @Column({ type: 'varchar', length: 40, nullable: true })
  result: WebhookProcessingResult | null;

  @Column({ name: 'payment_id', type: 'uuid', nullable: true })
  paymentId: string | null;

  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;
}
