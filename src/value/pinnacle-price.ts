import type {
  Condition,
  Pick,
  Scope,
  Side,
} from '../settlement/settlement.types';
import { removeMargin } from './odds-math';

// Formato do PinnOdds (https://pinnodds.com/docs), conferido com a lista real
// em 18/12/2026.
interface OverUnder {
  points: number;
  over: number;
  under: number;
  /** Quanto a Pinnacle aceita nessa linha: alto é preço mais firme. */
  max?: number | null;
}
export interface PinnaclePeriod {
  status?: string;
  money_line?: {
    home?: number | null;
    away?: number | null;
    draw?: number | null;
  } | null;
  /** hdp é o handicap do mandante; o do visitante é o oposto. */
  spreads?: Record<string, { hdp: number; home: number; away: number }> | null;
  totals?: Record<string, OverUnder> | null;
  team_totals?: {
    home?: Record<string, OverUnder>;
    away?: Record<string, OverUnder>;
  } | null;
}
type Periods = Record<string, PinnaclePeriod | undefined>;
interface NamedPrice {
  name: string;
  points: number | null;
  price: number;
}
export interface PinnacleEvent {
  event_id: number;
  /** Nos quadros de escanteios/cartões e nos especiais: o jogo principal. */
  parent_id?: number | null;
  home: string;
  away: string;
  starts: string;
  league_name?: string | null;
  periods: Periods;
  /** "Aday Mara Total Points", "Both Teams To Score?", "Double Chance"… */
  special?: string;
  special_markets?: Record<
    string,
    { prices: NamedPrice[]; max_risk?: number | null }[]
  >;
}

/** Um jogo com tudo que a Pinnacle precifica nele. */
export interface PinnacleMatch {
  event_id: number;
  home: string;
  away: string;
  starts: string;
  league?: string | null;
  periods: Periods;
  corners: Periods | null;
  specials: Map<string, PinnacleEvent>;
}

/** Junta cada jogo com os quadros e especiais dele. Torneio longo fica fora. */
export function groupMatches(
  events: readonly PinnacleEvent[],
): PinnacleMatch[] {
  const matches = new Map<number, PinnacleMatch>();
  for (const e of events) {
    if (e.parent_id || e.special || !e.home || !e.away || !e.periods) continue;
    const { event_id, home, away, starts, periods } = e;
    matches.set(event_id, {
      event_id,
      home,
      away,
      starts,
      league: e.league_name,
      periods,
      corners: null,
      specials: new Map(),
    });
  }
  for (const e of events) {
    const match = e.parent_id ? matches.get(e.parent_id) : undefined;
    if (!match) continue;
    if (e.special) match.specials.set(e.special, e);
    // Cartões ("(Bookings)") ficam fora: a contagem do vermelho lá não foi
    // conferida contra a da casa.
    else if (e.home.endsWith('(Corners)')) match.corners = e.periods;
  }
  return [...matches.values()];
}

const PERIOD: Record<Scope, string> = {
  REGULATION: 'num_0',
  FULL_GAME: 'num_0',
  FIRST_HALF: 'num_1',
  SECOND_HALF: 'num_2',
};
// Quem passa de fase no futebol, com prorrogação e pênaltis: só vem em jogo de
// copa e só com os dois times, sem empate (46 de 414 jogos em 23/12/2026).
const TO_QUALIFY = 'num_8';
// No hóquei o num_0 conta a prorrogação, e o tempo regulamentar vem no num_6.
const HOCKEY_PERIOD: Partial<Record<Scope, string>> = {
  REGULATION: 'num_6',
  FULL_GAME: 'num_0',
};

/**
 * Probabilidade justa de uma seleção, pelos preços da Pinnacle no mesmo
 * mercado e na mesma linha. Null quando ela não tem a linha exata ou o mercado
 * não está mapeado: linha vizinha nunca é usada como aproximação.
 *
 * A condição tem que ter sido lida com os times do `match`, na ordem dele.
 *
 * Linha inteira ou de quarto (2, -0.75) pode devolver a aposta. A odd justa
 * sai certa, porque a Pinnacle devolve igual, mas o EV e a stake ficam um
 * pouco acima do real.
 *
 * Fora de propósito: cartões, tênis (sets ou games) e 1X2 de basquete e
 * futebol americano, que a Pinnacle pode medir diferente da casa.
 */
export function fairProbability(
  c: Condition,
  match: PinnacleMatch,
  hockey = false,
): number | null {
  if (c.part !== undefined) return null;
  const key = hockey ? HOCKEY_PERIOD[c.scope] : PERIOD[c.scope];
  if (!key) return null;
  const period = open(match.periods[key]);
  const corners = open(match.corners?.[key]);

  switch (c.normalizedMarket) {
    case 'RESULTADO_FINAL':
    case 'RESULTADO_1T':
      return c.pick ? threeWay(period, [c.pick]) : null;
    case 'DUPLA_CHANCE':
      return c.picks ? threeWay(period, c.picks) : null;
    case 'CLASSIFICA':
      return c.side && !hockey
        ? twoWay(open(match.periods[TO_QUALIFY]), c.side)
        : null;
    case 'BB_VENCEDOR':
    case 'AF_VENCEDOR':
    case 'SETS_VENCEDOR':
      return c.side ? twoWay(period, c.side) : null;
    case 'BB_HANDICAP':
      // Handicap 0 é o vencedor com o empate devolvido.
      return (
        spread(period, c) ??
        (c.side && c.line === 0 ? twoWay(period, c.side) : null)
      );
    case 'HANDICAP':
    case 'AF_HANDICAP':
    case 'SETS_HANDICAP':
      return spread(period, c);
    case 'HANDICAP_ESCANTEIOS':
      return spread(corners, c);
    case 'TOTAL_GOLS':
    case 'TOTAL_GOLS_HT':
    case 'BB_TOTAL_PONTOS':
    case 'AF_TOTAL':
    case 'GOLS_TOTAL':
    case 'SETS_TOTAL':
      return overUnder(period?.totals, c);
    case 'TOTAL_ESCANTEIOS':
      return overUnder(corners?.totals, c);
    case 'TIME_TOTAL_GOLS':
      return teamTotal(period, c) ?? teamToScore(match, c, key);
    case 'BB_TIME_TOTAL_PONTOS':
    case 'AF_TIME_TOTAL':
    case 'GOLS_TIME':
      return teamTotal(period, c);
    case 'TIME_TOTAL_ESCANTEIOS':
      return teamTotal(corners, c);
    case 'RESULTADO_CORRETO':
      return c.scope === 'REGULATION' && !hockey
        ? correctScore(match, c)
        : null;
    case 'AMBAS_MARCAM':
      return c.expected === undefined
        ? null
        : yesNo(
            match.specials.get(
              `Both Teams To Score?${key === 'num_1' ? ' 1st Half' : ''}`,
            ),
            key,
            c.expected,
          );
    case 'BB_JOGADOR':
    case 'AF_JOGADOR':
      return key === 'num_0' ? player(match, c) : null;
    default:
      return null;
  }
}

/**
 * Duas seleções do mesmo jogo não se multiplicam, porque andam juntas. Só dá
 * quando a Pinnacle precifica o par pronto ("vence e mais de 2,5").
 */
export function fairCombo(
  conditions: readonly Condition[],
  match: PinnacleMatch,
): number | null {
  if (
    conditions.length !== 2 ||
    conditions.some((c) => c.scope !== 'REGULATION')
  )
    return null;
  const of = (market: string) =>
    conditions.find((c) => c.normalizedMarket === market);
  const result = of('RESULTADO_FINAL');
  const both = of('AMBAS_MARCAM');
  const total = of('TOTAL_GOLS');

  const winner =
    result?.pick === 'HOME'
      ? match.home
      : result?.pick === 'AWAY'
        ? match.away
        : result?.pick === 'DRAW'
          ? 'Draw'
          : null;
  const btts =
    both?.expected === undefined ? null : both.expected ? 'Yes' : 'No';
  const line = total && normalizedLine(total);
  const goals = line ? `${line.over ? 'Over' : 'Under'} ${line.points}` : null;

  if (winner && goals)
    return named(match, 'Moneyline and Total Goals', `${winner} & ${goals}`);
  if (btts && winner)
    return named(
      match,
      'Both Teams To Score and Moneyline',
      `${btts} & ${winner}`,
    );
  if (btts && goals)
    return named(
      match,
      'Both Teams To Score and Total Goals',
      `${btts} & ${goals}`,
    );
  return null;
}

/**
 * Múltipla de jogos diferentes: o produto das pernas. Uma perna sem preço
 * derruba a múltipla inteira.
 */
export function parlayProbability(
  legs: readonly (number | null)[],
): number | null {
  if (!legs.length) return null;
  return legs.reduce<number | null>(
    (acc, p) => (acc === null || p === null ? null : acc * p),
    1,
  );
}

// Nome do mercado de jogador na Pinnacle, depois do nome do jogador.
const PLAYER_MARKETS: Record<string, string> = {
  points: 'Total Points',
  rebounds: 'Total Rebounds',
  assists: 'Total Assists',
  threes: 'Total Threes Made',
  'assists+points+rebounds': 'Total Pts & Rebs & Asts',
  receivingYards: 'Total Receiving Yards',
  receptions: 'Total Receptions',
  rushingYards: 'Total Rushing Yards',
  rushingAttempts: 'Total Rush Attempts',
  passingCompletions: 'Total Pass Completions',
  passingYards: 'Total Passing Yards',
  passingAttempts: 'Total Pass Attempts',
  passingTouchdowns: 'Total Touchdown Passes',
  touchdowns: 'Total Touchdowns',
  fieldGoals: 'Total Field Goals',
};

export const playerKey = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // "Moussa Diabate (CHA)": a sigla do time não é do nome.
    .replace(/\s*\([A-Za-z]{2,4}\)\s*$/, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/ (?:jr|sr|ii|iii|iv)$/, '')
    .trim();

/** O mercado de um jogador: a Pinnacle só dá uma linha por estatística. */
export function playerLine(
  match: PinnacleMatch,
  c: Condition,
): OverUnder | null {
  const suffix = PLAYER_MARKETS[(c.metric ?? '').split('+').sort().join('+')];
  if (!suffix || !c.participant) return null;
  const wanted = playerKey(c.participant);
  for (const [title, special] of match.specials) {
    if (!title.endsWith(` ${suffix}`)) continue;
    if (playerKey(title.slice(0, -suffix.length)) !== wanted) continue;
    const prices = special.special_markets?.num_0?.[0]?.prices;
    const over = prices?.find((p) => p.name === 'Over');
    const under = prices?.find((p) => p.name === 'Under');
    if (!over || !under || over.points === null || over.points !== under.points)
      return null;
    return { points: over.points, over: over.price, under: under.price };
  }
  return null;
}

function player(match: PinnacleMatch, c: Condition): number | null {
  const row = playerLine(match, c);
  return row ? overUnder({ row }, c) : null;
}

const open = (period: PinnaclePeriod | undefined) =>
  period && (period.status === undefined || period.status === 'open')
    ? period
    : undefined;

function named(match: PinnacleMatch, title: string, outcome: string) {
  const prices = match.specials.get(title)?.special_markets?.num_0?.[0]?.prices;
  const index = prices?.findIndex((p) => p.name === outcome) ?? -1;
  if (!prices || index < 0) return null;
  return removeMargin(prices.map((p) => p.price))?.[index] ?? null;
}

// Quanto a justa do placar exato pode errar: em 24 jogos de liga com limite
// (19/12/2026), a do 1-1 ficou até 7% longe da de "ambas marcam e menos de 2,5".
export const CORRECT_SCORE_ERROR = 0.07;
// Com limite de 100 a lista de placares é solta: a mesma conta errou até 33%.
const MIN_SCORE_LIMIT = 101;

/**
 * 1-1 e 0-0 têm mercado igual com muito menos opções, e menos margem para
 * tirar: "ambas marcam e menos de 2,5" e "ninguém marca". Os outros placares
 * saem da lista completa.
 */
function correctScore(match: PinnacleMatch, c: Condition): number | null {
  const { home, away } = c;
  if (home === undefined || away === undefined) return null;
  const same =
    home === 1 && away === 1
      ? named(match, 'Both Teams To Score and Total Goals', 'Yes & Under 2.5')
      : home === 0 && away === 0
        ? named(match, 'First Team To Score', 'Neither')
        : null;
  if (same !== null) return same;
  const title = 'Correct Score';
  const list = match.specials.get(title)?.special_markets?.num_0?.[0];
  if ((list?.max_risk ?? 0) < MIN_SCORE_LIMIT) return null;
  return named(match, title, `${match.home} ${home}, ${match.away} ${away}`);
}

// "Ambas marcam" do jogo vem no money_line (home = sim); a do 1º tempo e
// "time marca?" vêm com as opções nomeadas.
function yesNo(
  special: PinnacleEvent | undefined,
  key: string,
  expected: boolean,
): number | null {
  if (!special) return null;
  const prices = special.special_markets?.[key]?.[0]?.prices;
  const ml = open(special.periods?.[key])?.money_line;
  const yes = prices?.find((p) => p.name === 'Yes')?.price ?? ml?.home;
  const no = prices?.find((p) => p.name === 'No')?.price ?? ml?.away;
  if (!yes || !no) return null;
  return removeMargin([yes, no])?.[expected ? 0 : 1] ?? null;
}

// Time marca pelo menos um: a linha 0,5 quase nunca está no total do time.
function teamToScore(match: PinnacleMatch, c: Condition, key: string) {
  const line = normalizedLine(c);
  if (!c.side || line?.points !== 0.5 || (key !== 'num_0' && key !== 'num_1'))
    return null;
  const team = c.side === 'HOME' ? match.home : match.away;
  const title = `${team} To Score?${key === 'num_1' ? ' 1st Half' : ''}`;
  return yesNo(match.specials.get(title), key, line.over);
}

function threeWay(
  period: PinnaclePeriod | undefined,
  picks: readonly Pick[],
): number | null {
  const ml = period?.money_line;
  if (!ml?.home || !ml.away || !ml.draw) return null;
  const fair = removeMargin([ml.home, ml.draw, ml.away]);
  if (!fair) return null;
  const order: readonly Pick[] = ['HOME', 'DRAW', 'AWAY'];
  if (
    picks.some((p) => !order.includes(p)) ||
    new Set(picks).size !== picks.length
  )
    return null;
  return picks.reduce((acc, p) => acc + fair[order.indexOf(p)], 0);
}

function twoWay(period: PinnaclePeriod | undefined, side: Side): number | null {
  const ml = period?.money_line;
  // Com empate na lista é outro mercado: aqui o empate não existe.
  if (!ml?.home || !ml.away || ml.draw) return null;
  return removeMargin([ml.home, ml.away])?.[side === 'HOME' ? 0 : 1] ?? null;
}

function spread(period: PinnaclePeriod | undefined, c: Condition) {
  if (!c.side || c.line === undefined) return null;
  const hdp = c.side === 'HOME' ? c.line : -c.line;
  const row = Object.values(period?.spreads ?? {}).find((s) => s.hdp === hdp);
  if (!row) return null;
  return (
    removeMargin([row.home, row.away])?.[c.side === 'HOME' ? 0 : 1] ?? null
  );
}

const teamTotal = (period: PinnaclePeriod | undefined, c: Condition) =>
  c.side
    ? overUnder(period?.team_totals?.[c.side === 'HOME' ? 'home' : 'away'], c)
    : null;

/** "3+" é mais de 2,5. */
export function normalizedLine(c: Condition) {
  if (!c.operator || c.line === undefined) return null;
  return {
    points: c.operator === 'AT_LEAST' ? c.line - 0.5 : c.line,
    over: c.operator !== 'UNDER',
  };
}

function overUnder(
  rows: Record<string, OverUnder> | null | undefined,
  c: Condition,
): number | null {
  const line = normalizedLine(c);
  if (!line) return null;
  const row = Object.values(rows ?? {}).find((r) => r.points === line.points);
  if (!row) return null;
  return removeMargin([row.over, row.under])?.[line.over ? 0 : 1] ?? null;
}
