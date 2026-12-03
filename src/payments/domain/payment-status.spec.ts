import { InvalidStatusTransitionError } from '../../common/errors/domain.errors';
import {
  PaymentStatus,
  assertTransition,
  canTransition,
  isFinal,
  mapGatewayStatus,
} from './payment-status';

describe('payment-status', () => {
  describe('canTransition', () => {
    it.each([
      [PaymentStatus.PENDING, PaymentStatus.APPROVED],
      [PaymentStatus.PENDING, PaymentStatus.DECLINED],
      [PaymentStatus.PENDING, PaymentStatus.FAILED],
      [PaymentStatus.PENDING, PaymentStatus.CANCELLED],
      [PaymentStatus.PENDING, PaymentStatus.EXPIRED],
      [PaymentStatus.APPROVED, PaymentStatus.REFUNDED],
    ])('permite %s -> %s', (from, to) => {
      expect(canTransition(from, to)).toBe(true);
    });

    it.each([
      [PaymentStatus.PENDING, PaymentStatus.REFUNDED],
      [PaymentStatus.APPROVED, PaymentStatus.CANCELLED],
      [PaymentStatus.APPROVED, PaymentStatus.PENDING],
      [PaymentStatus.DECLINED, PaymentStatus.APPROVED],
      [PaymentStatus.REFUNDED, PaymentStatus.APPROVED],
      [PaymentStatus.CANCELLED, PaymentStatus.APPROVED],
      [PaymentStatus.PENDING, PaymentStatus.PENDING],
    ])('bloqueia %s -> %s', (from, to) => {
      expect(canTransition(from, to)).toBe(false);
    });
  });

  it('assertTransition lança erro de domínio com from/to', () => {
    expect(() => assertTransition(PaymentStatus.DECLINED, PaymentStatus.APPROVED)).toThrow(
      InvalidStatusTransitionError,
    );
    expect(() => assertTransition(PaymentStatus.PENDING, PaymentStatus.APPROVED)).not.toThrow();
  });

  it('identifica estados finais', () => {
    expect(isFinal(PaymentStatus.PENDING)).toBe(false);
    expect(isFinal(PaymentStatus.APPROVED)).toBe(false);
    expect(isFinal(PaymentStatus.REFUNDED)).toBe(true);
    expect(isFinal(PaymentStatus.DECLINED)).toBe(true);
  });

  describe('mapGatewayStatus', () => {
    it('mapeia os status do gateway, sem diferenciar maiúsculas', () => {
      expect(mapGatewayStatus('pending')).toBe(PaymentStatus.PENDING);
      expect(mapGatewayStatus('APPROVED')).toBe(PaymentStatus.APPROVED);
      expect(mapGatewayStatus('confirmed')).toBe(PaymentStatus.APPROVED);
      expect(mapGatewayStatus('canceled')).toBe(PaymentStatus.CANCELLED);
      expect(mapGatewayStatus('refunded')).toBe(PaymentStatus.REFUNDED);
    });

    it('retorna null para status desconhecido', () => {
      expect(mapGatewayStatus('updated')).toBeNull();
      expect(mapGatewayStatus('qualquer-coisa')).toBeNull();
    });
  });
});
