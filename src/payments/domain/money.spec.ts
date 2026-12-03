import { calculateTotalCents, centsToDecimal, formatBRL } from './money';

describe('money', () => {
  it('converte centavos para reais sem erro de ponto flutuante', () => {
    expect(centsToDecimal(3990)).toBe(39.9);
    expect(centsToDecimal(1)).toBe(0.01);
    expect(centsToDecimal(14990)).toBe(149.9);
  });

  it('rejeita centavos negativos ou fracionados', () => {
    expect(() => centsToDecimal(-1)).toThrow(RangeError);
    expect(() => centsToDecimal(10.5)).toThrow(RangeError);
  });

  it('calcula o total em centavos', () => {
    expect(calculateTotalCents(3990, 3)).toBe(11970);
  });

  it('rejeita preço ou quantidade inválidos', () => {
    expect(() => calculateTotalCents(0, 1)).toThrow(RangeError);
    expect(() => calculateTotalCents(100, 0)).toThrow(RangeError);
    expect(() => calculateTotalCents(100, 1.5)).toThrow(RangeError);
    expect(() => calculateTotalCents(Number.MAX_SAFE_INTEGER, 2)).toThrow(RangeError);
  });

  it('formata em reais com duas casas', () => {
    expect(formatBRL(3990)).toBe('39.90');
  });
});
