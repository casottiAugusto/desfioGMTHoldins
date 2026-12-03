import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Product } from '../../products/product.entity';
import { User } from '../../users/user.entity';
import { PaymentStatus } from '../domain/payment-status';

@Entity({ name: 'payments' })
@Unique('uq_payments_user_idempotency_key', ['userId', 'idempotencyKey'])
@Index('idx_payments_user_created_at', ['userId', 'createdAt'])
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product?: Product;

  @Column({ type: 'integer' })
  quantity: number;

  @Column({ name: 'amount_cents', type: 'integer' })
  amountCents: number;

  @Column({ type: 'char', length: 3, default: 'BRL' })
  currency: string;

  @Column({ type: 'varchar', length: 20, default: 'pix' })
  method: 'pix';

  @Index('idx_payments_status')
  @Column({ type: 'varchar', length: 20 })
  status: PaymentStatus;

  @Column({ type: 'varchar', length: 30 })
  gateway: string;

  @Column({ name: 'gateway_payment_id', type: 'varchar', length: 100, nullable: true, unique: true })
  gatewayPaymentId: string | null;

  @Column({ name: 'pix_code', type: 'text', nullable: true })
  pixCode: string | null;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 255, nullable: true })
  idempotencyKey: string | null;

  /** SHA-256 do corpo da requisição de criação, para detectar reuso indevido da chave. */
  @Column({ name: 'request_hash', type: 'char', length: 64, nullable: true })
  requestHash: string | null;

  @Column({ name: 'failure_code', type: 'varchar', length: 60, nullable: true })
  failureCode: string | null;

  @Column({ name: 'failure_message', type: 'varchar', length: 500, nullable: true })
  failureMessage: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
