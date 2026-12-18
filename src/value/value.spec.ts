import { parseMarket } from '../settlement/market-conditions';
import { evaluateValue, kellyStake, removeMargin } from './odds-math';
import {
  fairProbability,
  groupMatches,
  parlayProbability,
} from './pinnacle-price';

const [evento] = groupMatches([
  {
    event_id: 1,
    home: 'Cremonese',
    away: 'Lazio',
    starts: '2026-12-20T16:30:00Z',
    periods: {
      num_0: {
        status: 'open',
        money_line: { home: 2.45, draw: 3.3, away: 2.9 },
        spreads: {
          '-0.5': { hdp: -0.5, home: 2.46, away: 1.58 },
          '0.0': { hdp: 0, home: 1.8, away: 2.08 },
        },
        totals: { '2.5': { points: 2.5, over: 1.9, under: 1.98 } },
        team_totals: {
          home: { '1.5': { points: 1.5, over: 2.28, under: 1.625 } },
          away: {},
        },
      },
      num_1: {
        status: 'closed',
        totals: { '1.5': { points: 1.5, over: 2.5, under: 1.5 } },
      },
    },
  },
]);
const prob = (mercado: string) => {
  const r = parseMarket(mercado, evento);
  if (!r.ok) throw new Error(`${mercado}: ${r.detail}`);
  return fairProbability(r.conditions[0], evento);
};

describe('removeMargin', () => {
  it('lados iguais dão 50% cada', () => {
    expect(removeMargin([1.9, 1.9])).toEqual([0.5, 0.5]);
  });

  it('soma 1 e tira mais margem do azarão que do favorito', () => {
    const odds = [1.2, 5];
    const fair = removeMargin(odds)!;
    expect(fair[0] + fair[1]).toBeCloseTo(1, 10);
    const corte = odds.map((o, i) => 1 - fair[i] * o);
    expect(corte[1]).toBeGreaterThan(corte[0]);
  });

  it('recusa mercado incompleto, odd inválida e soma abaixo de 100%', () => {
    expect(removeMargin([1.9])).toBeNull();
    expect(removeMargin([1, 3])).toBeNull();
    expect(removeMargin([2.2, 2.2])).toBeNull();
  });
});

describe('evaluateValue', () => {
  it('odd 2,20 com 50% de chance: EV +10% e 1/4 de Kelly', () => {
    const v = evaluateValue(2.2, 0.5)!;
    expect(v.fairOdd).toBe(2);
    expect(v.ev).toBeCloseTo(0.1, 10);
    expect(v.kelly).toBeCloseTo(0.1 / 1.2 / 4, 10);
    expect(kellyStake(v.kelly, 10000)).toBe(208.33);
    expect(kellyStake(v.kelly, 10000, 50)).toBe(50);
  });

  it('abaixo da justa: EV negativo e stake zero', () => {
    const v = evaluateValue(1.9, 0.5)!;
    expect(v.ev).toBeCloseTo(-0.05, 10);
    expect(v.kelly).toBe(0);
  });
});

describe('fairProbability', () => {
  it('lê o texto da tip e acha o preço do mesmo lado', () => {
    const [casa, empate, fora] = removeMargin([2.45, 3.3, 2.9])!;
    expect(prob('Cremonese - Resultado final')).toBeCloseTo(casa, 10);
    expect(prob('Lazio - Resultado final')).toBeCloseTo(fora, 10);
    expect(prob('Empate - Resultado final')).toBeCloseTo(empate, 10);
    expect(prob('Mais de 2.5 - Total de gols')).toBeCloseTo(
      removeMargin([1.9, 1.98])![0],
      10,
    );
    expect(prob('Menos de 2.5 - Total de gols')).toBeCloseTo(
      removeMargin([1.9, 1.98])![1],
      10,
    );
    expect(prob('Cremonese mais de 1.5 - Total de gols')).toBeCloseTo(
      removeMargin([2.28, 1.625])![0],
      10,
    );
  });

  it('handicap do visitante usa a linha oposta do mandante', () => {
    const hcp = (side: 'HOME' | 'AWAY', line: number) =>
      fairProbability(
        { normalizedMarket: 'HANDICAP', scope: 'REGULATION', side, line },
        evento,
      );
    const [casa, fora] = removeMargin([2.46, 1.58])!;
    expect(hcp('HOME', -0.5)).toBeCloseTo(casa, 10);
    expect(hcp('AWAY', 0.5)).toBeCloseTo(fora, 10);
    expect(hcp('AWAY', -0.5)).toBeNull();
    expect(hcp('AWAY', 0)).toBeCloseTo(removeMargin([1.8, 2.08])![1], 10);
  });

  it('sem a linha exata, com período fechado ou mercado não mapeado: null', () => {
    expect(prob('Mais de 3.5 - Total de gols')).toBeNull();
    expect(prob('Mais de 1.5 - Total de gols 1º tempo')).toBeNull();
    expect(prob('Sim - Ambas marcam')).toBeNull();
    expect(prob('Mais de 9.5 - Total de escanteios')).toBeNull();
  });

  it('múltipla é o produto, e perna sem preço derruba tudo', () => {
    expect(parlayProbability([0.5, 0.4])).toBeCloseTo(0.2, 10);
    expect(parlayProbability([0.5, null])).toBeNull();
    expect(parlayProbability([])).toBeNull();
  });
});
