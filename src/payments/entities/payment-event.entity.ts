import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { PaymentStatus } from '../domain/payment-status';
import { Payment } from './payment.entity';

export type PaymentEventSource = 'api' | 'gateway' | 'webhook' | 'simulation';

/** Histórico (append-only) de cada mudança de estado de um pagamento. */
@Entity({ name: 'payment_events' })
@Index('idx_payment_events_payment_created', ['paymentId', 'createdAt'])
export class PaymentEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId: string;

  @ManyToOne(() => Payment, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'payment_id' })
  payment?: Payment;

  @Column({ name: 'from_status', type: 'varchar', length: 20, nullable: true })
  fromStatus: PaymentStatus | null;

  @Column({ name: 'to_status', type: 'varchar', length: 20 })
  toStatus: PaymentStatus;

  @Column({ type: 'varchar', length: 20 })
  source: PaymentEventSource;

  @Column({ type: 'jsonb', nullable: true })
  detail: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
