/**
 * Valores monetários são guardados em centavos (inteiros) para evitar
 * erros de ponto flutuante. O gateway espera reais com casas decimais.
 */
export function centsToDecimal(cents: number): number {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new RangeError(`Valor em centavos inválido: ${cents}`);
  }
  return Math.round(cents) / 100;
}

export function calculateTotalCents(unitPriceCents: number, quantity: number): number {
  if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents <= 0) {
    throw new RangeError(`Preço unitário inválido: ${unitPriceCents}`);
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new RangeError(`Quantidade inválida: ${quantity}`);
  }
  const total = unitPriceCents * quantity;
  if (!Number.isSafeInteger(total)) {
    throw new RangeError('Valor total excede o limite suportado');
  }
  return total;
}

export function formatBRL(cents: number): string {
  return (cents / 100).toFixed(2);
}
