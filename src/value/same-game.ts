import type { Condition, Pick } from '../settlement/settlement.types';
import {
  fairCombo,
  fairProbability,
  normalizedLine,
  type PinnacleMatch,
} from './pinnacle-price';

export interface ComboPrice {
  probability: number;
  /** Quanto a justa pode errar (0.03 = 3%). Zero quando o par veio pronto. */
  margin: number;
}

// Erro do modelo contra os pares prontos da Pinnacle, no p90, em 20/12/2026.
// Jogo grande (20 jogos): até 4,4% na linha de 2,5 e 5,5% numa linha diferente
// da ajustada. Liga pequena: até 8,4%, no "vence e menos de 3,5".
const ERROR = { bigMainLine: 0.045, big: 0.055, small: 0.085 };
// Em liga pequena "vence e mais de 3,5" passou de 25%: melhor não calcular.
const SMALL_MAX_OVER = 2.5;
const BIG_LIMIT = 2000;
// Escanteio entra como independente do placar: em 176 jogos nossos a correlação
// com os gols foi 0,07. A amostra é pequena, e esta folga é escolha, não medida.
const CORNERS_ERROR = 0.03;

const GOALS = new Set([
  'RESULTADO_FINAL',
  'DUPLA_CHANCE',
  'TOTAL_GOLS',
  'AMBAS_MARCAM',
]);
const MAX_GOALS = 12;

/**
 * Combinada do mesmo jogo no futebol, jogo inteiro. Usa o par pronto da
 * Pinnacle quando existe; senão monta a grade de placares que respeita os
 * preços dela para cada perna e soma os placares que ganham. Null quando falta
 * o preço de alguma perna ou o mercado não foi medido.
 */
export function sameGameCombo(
  conditions: readonly Condition[],
  match: PinnacleMatch,
): ComboPrice | null {
  // A leitura às vezes repete uma seleção: a mesma perna conta uma vez só.
  const legs = [
    ...new Map(conditions.map((c) => [JSON.stringify(c), c])).values(),
  ];
  const ready = fairCombo(legs, match);
  if (ready !== null) return { probability: ready, margin: 0 };
  if (legs.some((c) => c.scope !== 'REGULATION' || c.part !== undefined))
    return null;

  const goals = legs.filter((c) => GOALS.has(c.normalizedMarket));
  const corners = legs.filter((c) => c.normalizedMarket === 'TOTAL_ESCANTEIOS');
  if (goals.length + corners.length !== legs.length) return null;
  // Meia linha só: com devolução, "ganhar" deixa de ser sim ou não.
  if (legs.some((c) => c.line !== undefined && !isHalf(c))) return null;
  if (!goals.length || corners.length > 1) return null;

  const score = goalsProbability(goals, match);
  if (!score) return null;
  if (!corners.length) return score;
  const p = fairProbability(corners[0], match);
  return p === null
    ? null
    : {
        probability: score.probability * p,
        margin: score.margin + CORNERS_ERROR,
      };
}

const isHalf = (c: Condition) =>
  Math.abs((normalizedLine(c)?.points ?? 0) % 1) === 0.5;

function goalsProbability(
  goals: readonly Condition[],
  match: PinnacleMatch,
): ComboPrice | null {
  const single =
    goals.length === 1
      ? fairProbability(goals[0], match)
      : fairCombo(goals, match);
  if (single !== null) return { probability: single, margin: 0 };
  if (goals.length === 1) return null;

  const totals = goals.filter((c) => c.normalizedMarket === 'TOTAL_GOLS');
  const limit = Math.max(
    0,
    ...Object.values(match.periods.num_0?.totals ?? {}).map((t) => t.max ?? 0),
  );
  const big = limit >= BIG_LIMIT;
  const lines = totals.map((c) => normalizedLine(c)!);
  if (!big && lines.some((l) => l.over && l.points > SMALL_MAX_OVER))
    return null;

  if (isUnreliable(goals)) return null;

  const grid = scoreGrid(goals, match);
  if (!grid) return null;
  const probability = sum(grid, (h, a) => goals.every((c) => wins(c, h, a)));
  // Seleções que se contradizem: é leitura errada, não aposta impossível.
  if (probability < 1e-4) return null;
  const mainLine = lines.length > 0 && lines.every((l) => l.points === 2.5);
  return {
    probability,
    margin: !big ? ERROR.small : mainLine ? ERROR.bigMainLine : ERROR.big,
  };
}

/**
 * Pares que dependem de poucos placares, em que o modelo errou de 12% a 28%:
 * empate com "mais de" ou "não ambas", e "não ambas" com "mais de".
 */
function isUnreliable(goals: readonly Condition[]): boolean {
  const draw = goals.some((c) => c.pick === 'DRAW');
  const notBoth = goals.some((c) => c.expected === false);
  const over = goals.some((c) => normalizedLine(c)?.over);
  return (draw && (over || notBoth)) || (notBoth && over);
}

type Cell = { h: number; a: number; p: number };
type Test = (h: number, a: number) => boolean;
const sum = (grid: readonly Cell[], test: Test) =>
  grid.reduce((acc, c) => acc + (test(c.h, c.a) ? c.p : 0), 0);

const outcome = (h: number, a: number): Pick =>
  h > a ? 'HOME' : h < a ? 'AWAY' : 'DRAW';

function wins(c: Condition, h: number, a: number): boolean {
  switch (c.normalizedMarket) {
    case 'RESULTADO_FINAL':
      return c.pick === outcome(h, a);
    case 'DUPLA_CHANCE':
      return !!c.picks?.includes(outcome(h, a));
    case 'AMBAS_MARCAM':
      return (h > 0 && a > 0) === c.expected;
    default: {
      const line = normalizedLine(c)!;
      return line.over ? h + a > line.points : h + a < line.points;
    }
  }
}

/**
 * Parte de Poisson e reescala a grade até ela bater com o vencedor e com cada
 * perna da aposta. Assim cada perna sozinha tem o preço exato da Pinnacle, e o
 * modelo só decide o quanto uma puxa a outra.
 */
function scoreGrid(
  goals: readonly Condition[],
  match: PinnacleMatch,
): Cell[] | null {
  const price = (c: Partial<Condition>) =>
    fairProbability({ scope: 'REGULATION', ...c } as Condition, match);
  const result = (pick: Pick) =>
    price({ normalizedMarket: 'RESULTADO_FINAL', pick });
  const home = result('HOME');
  const away = result('AWAY');
  if (home === null || away === null) return null;

  const targets: { p: number; test: Test }[] = [
    { p: home, test: (h, a) => h > a },
    { p: away, test: (h, a) => h < a },
    { p: 1 - home - away, test: (h, a) => h === a },
  ];
  // Sem perna de gols, a linha de 2,5 ainda diz o ritmo do jogo.
  const overs = new Set(
    goals.flatMap((c) =>
      c.normalizedMarket === 'TOTAL_GOLS' ? [normalizedLine(c)!.points] : [],
    ),
  );
  if (!overs.size) overs.add(2.5);
  const constraints: { p: number; test: Test }[] = [];
  for (const line of overs) {
    const p = price({ normalizedMarket: 'TOTAL_GOLS', operator: 'OVER', line });
    if (p === null) return null;
    constraints.push({ p, test: (h, a) => h + a > line });
  }
  const start = fitPoisson(home, away, constraints[0]);
  if (goals.some((c) => c.normalizedMarket === 'AMBAS_MARCAM')) {
    const p = price({ normalizedMarket: 'AMBAS_MARCAM', expected: true });
    if (p === null) return null;
    constraints.push({ p, test: (h, a) => h > 0 && a > 0 });
  }

  for (let round = 0; round < 60; round++) {
    for (const { p, test } of constraints) {
      scale(start, test, p);
      scale(start, (h, a) => !test(h, a), 1 - p);
    }
    for (const { p, test } of targets) scale(start, test, p);
  }
  return start;
}

function scale(grid: Cell[], test: Test, target: number) {
  const now = sum(grid, test);
  if (now <= 0) return;
  for (const c of grid) if (test(c.h, c.a)) c.p *= target / now;
}

function poissonGrid(home: number, away: number): Cell[] {
  const dist = (mean: number) => {
    const p = [Math.exp(-mean)];
    for (let k = 1; k < MAX_GOALS; k++) p.push((p[k - 1] * mean) / k);
    return p;
  };
  const a = dist(away);
  return dist(home).flatMap((ph, h) =>
    a.map((pa, g) => ({ h, a: g, p: ph * pa })),
  );
}

/** Médias de gols que mais se aproximam dos preços, por busca em passos. */
function fitPoisson(
  home: number,
  away: number,
  over: { p: number; test: Test },
): Cell[] {
  const error = (h: number, a: number) => {
    const grid = poissonGrid(h, a);
    return (
      (sum(grid, (x, y) => x > y) - home) ** 2 +
      (sum(grid, (x, y) => x < y) - away) ** 2 +
      (sum(grid, over.test) - over.p) ** 2
    );
  };
  let best = { h: 1.3, a: 1.1, e: error(1.3, 1.1) };
  for (let step = 0.4; step > 1e-3; ) {
    const next = [
      [step, 0],
      [-step, 0],
      [0, step],
      [0, -step],
    ]
      .map(([dh, da]) => ({ h: best.h + dh, a: best.a + da }))
      .filter(({ h, a }) => h > 0.02 && a > 0.02)
      .map(({ h, a }) => ({ h, a, e: error(h, a) }))
      .reduce((x, y) => (y.e < x.e ? y : x), best);
    if (next === best) step /= 2;
    else best = next;
  }
  return poissonGrid(best.h, best.a);
}
