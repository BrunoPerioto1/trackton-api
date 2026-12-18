// Matemática do valor: probabilidade justa, EV e Kelly. Sem rede e sem banco.

/**
 * Tira a margem da casa das odds de um mercado completo (todos os lados) e
 * devolve a probabilidade justa de cada um, somando 1.
 *
 * Método da potência: acha k em que a soma de (1/odd)^k dá 1. Dividir todo
 * mundo pela soma inflaria o azarão, que é onde a casa põe mais margem.
 * Null quando o mercado está incompleto (menos de dois lados) ou sem margem:
 * soma abaixo de 1 é odd velha ou lado faltando, não preço de casa sharp.
 */
export function removeMargin(odds: readonly number[]): number[] | null {
  if (odds.length < 2 || odds.some((o) => !Number.isFinite(o) || o <= 1))
    return null;
  const implied = odds.map((o) => 1 / o);
  const sum = (k: number) => implied.reduce((acc, p) => acc + p ** k, 0);
  if (sum(1) < 1) return null;
  let low = 1;
  let high = 2;
  while (sum(high) > 1) {
    high *= 2;
    if (high > 1024) return null;
  }
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (sum(mid) > 1) low = mid;
    else high = mid;
  }
  const raw = implied.map((p) => p ** high);
  const total = raw.reduce((a, b) => a + b, 0);
  return raw.map((p) => p / total);
}

/** Fração de Kelly. O cheio quebra a banca quando a probabilidade erra um pouco. */
export const KELLY_FRACTION = 1 / 4;

export interface Value {
  /** Odd sem margem: 1 / probabilidade. */
  fairOdd: number;
  /** Retorno esperado por real apostado (0.05 = +5%). Negativo = não vale. */
  ev: number;
  /** Fatia da banca (0.0125 = 1,25%), já com a fração de Kelly. Zero sem valor. */
  kelly: number;
}

/** Valor da odd da casa contra a probabilidade justa. Null em entrada inválida. */
export function evaluateValue(
  odd: number,
  probability: number,
  fraction = KELLY_FRACTION,
): Value | null {
  if (
    !(odd > 1) ||
    !Number.isFinite(odd) ||
    !(probability > 0 && probability < 1)
  )
    return null;
  const ev = odd * probability - 1;
  return {
    fairOdd: 1 / probability,
    ev,
    kelly: ev > 0 ? (ev / (odd - 1)) * fraction : 0,
  };
}

/** Stake em reais, cortada pelo limite da casa. */
export function kellyStake(
  kelly: number,
  bankroll: number,
  limit: number | null = null,
): number {
  const stake = kelly * bankroll;
  return (
    Math.round((limit === null ? stake : Math.min(stake, limit)) * 100) / 100
  );
}
