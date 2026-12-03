import { Injectable } from '@nestjs/common';

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface CreatePaymentResult {}

export type ExternalStatusResult = unknown;

@Injectable()
export class PaymentsService {}

export function hashRequest(): void {
  // TODO
}
