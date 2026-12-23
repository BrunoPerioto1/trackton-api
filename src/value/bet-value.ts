import { extractConfrontos } from '../bet/event-matching';
import { isBasketball, parseBasketball } from '../settlement/basketball';
import { parseMarket } from '../settlement/market-conditions';
import { selecoesDaMultipla } from '../settlement/multi-event';
import { outroEsporte, parseOutroEsporte } from '../settlement/outros-esportes';
import type { Condition, Teams } from '../settlement/settlement.types';
import { findMatches, type FoundMatch } from './find-match';
import { evaluateValue, type Value } from './odds-math';
import {
  CORRECT_SCORE_ERROR,
  fairCombo,
  fairProbability,
  parlayProbability,
  playerLine,
  type PinnacleMatch,
} from './pinnacle-price';
import { sameGameCombo } from './same-game';

export interface BetToCheck {
  game: string;
  sport: string;
  market: string;
  odd: number;
}
export type ValueFailure =
  | 'ESPORTE'
  | 'JOGO'
  | 'MERCADO'
  | 'COMBINADA'
  | 'SEM_PRECO';
export type BetValue =
  | {
      ok: true;
      matches: PinnacleMatch[];
      value: Value;
      canPush: boolean;
      /** Sem a Pinnacle: de quantos preços de outras casas saiu a justa. */
      quotes?: number;
      /** Quanto a justa pode errar. A stake desconta; EV abaixo disso não vale stake. */
      margin: number;
      /** Combinada do mesmo jogo sem preço pronto: a justa é estimada. */
      estimated?: boolean;
    }
  | {
      ok: false;
      reason: ValueFailure;
      /** Na múltipla, o jogo que impediu o cálculo. */
      game?: string;
      /** A linha que a Pinnacle tem pro jogador, quando não é a do print. */
      otherLine?: { points: number; over: number; under: number };
      /** Sem justa possível: o que as outras casas pagam, com a margem. */
      market?: { median: number; quotes: number };
      /** Aposta simples sem preço: o que procurar em outra fonte. */
      missing?: { condition: Condition; match: PinnacleMatch };
    };

/**
 * A odd da casa vale? Acha cada jogo entre os da Pinnacle, lê o mercado e
 * compara com a odd justa. Qualquer dúvida vira um motivo, nunca um número
 * chutado: uma perna sem preço derruba a múltipla inteira.
 */
export function checkBetValue(
  printed: BetToCheck,
  board: readonly PinnacleMatch[],
  now = new Date(),
): BetValue {
  const bet = { ...printed, game: withVersus(printed) };
  const confrontos = extractConfrontos(bet.game, bet.market);
  const multi = confrontos.length > 1;
  const found = findMatches(confrontos, board, now);
  const missing = found.findIndex((f) => !f);
  if (!found.length || missing >= 0)
    return {
      ok: false,
      reason: 'JOGO',
      game: multi ? confrontos[missing] : undefined,
    };
  const games = found as FoundMatch[];
  // O mesmo jogo duas vezes não são pernas independentes.
  if (new Set(games.map((g) => g.match.event_id)).size !== games.length)
    return { ok: false, reason: 'COMBINADA' };

  const perGame = multi
    ? linkSelections(selecoesDaMultipla(bet.game, bet.market), games, bet.sport)
    : [parse(bet.market, games[0], bet.sport)];
  if (!perGame) return { ok: false, reason: 'MERCADO' };

  const hockey = outroEsporte(bet.sport) === 'hockey';
  const soccer = !isBasketball(bet.sport) && !outroEsporte(bet.sport);
  const legs: number[] = [];
  let comboMargin = 0;
  for (const [i, conditions] of perGame.entries()) {
    const { match } = games[i];
    const game = multi ? `${match.home} x ${match.away}` : undefined;
    if (!conditions) return { ok: false, reason: 'MERCADO', game };
    const combo = conditions.length > 1;
    const price = combo && soccer ? sameGameCombo(conditions, match) : null;
    const probability = combo
      ? soccer
        ? (price?.probability ?? null)
        : fairCombo(conditions, match)
      : fairProbability(conditions[0], match, hockey);
    if (probability === null)
      return combo
        ? { ok: false, reason: 'COMBINADA', game }
        : {
            ok: false,
            reason: 'SEM_PRECO',
            game,
            otherLine: playerLine(match, conditions[0]) ?? undefined,
            missing: multi ? undefined : { condition: conditions[0], match },
          };
    legs.push(probability);
    comboMargin += price?.margin ?? 0;
  }

  const exactScore = perGame.some((conditions) =>
    conditions?.some((c) => c.normalizedMarket === 'RESULTADO_CORRETO'),
  );
  const value = evaluateValue(bet.odd, parlayProbability(legs) ?? 0);
  if (!value) return { ok: false, reason: 'SEM_PRECO' };
  return {
    ok: true,
    matches: games.map((g) => g.match),
    value,
    canPush: perGame.some((conditions) => conditions?.some(canPush)),
    margin:
      comboMargin + (exactScore ? CORRECT_SCORE_ERROR : 0) || PINNACLE_ERROR,
    estimated: comboMargin > 0,
  };
}

/**
 * Tem casa que imprime "Time A - Time B". Só troca o traço por "x" quando nada
 * ali foi lido como confronto e cada jogo tem um traço só: com dois, não dá
 * pra saber qual separa os times.
 */
function withVersus({ game, market }: BetToCheck): string {
  if (extractConfrontos(game, market).length) return game;
  const games = game.split(/\s+\/\s+/).map((g) => g.split(/\s+[-–—]\s+/));
  return games.every((sides) => sides.length === 2)
    ? games.map((sides) => sides.join(' x ')).join(' / ')
    : game;
}

// Folga no preço direto da Pinnacle. É escolha de cautela, não medida.
export const PINNACLE_ERROR = 0.02;
// Quanto o consenso de outras casas costuma errar contra a Pinnacle (p90).
const CONSENSUS_ERROR = 0.04;

/** O mesmo cálculo, com a probabilidade vinda do consenso de outras casas. */
export function valueFromConsensus(
  odd: number,
  missing: { condition: Condition; match: PinnacleMatch },
  consensus: { probability: number; quotes: number },
): BetValue {
  const value = evaluateValue(odd, consensus.probability);
  if (!value) return { ok: false, reason: 'SEM_PRECO' };
  return {
    ok: true,
    matches: [missing.match],
    value,
    canPush: canPush(missing.condition),
    quotes: consensus.quotes,
    margin: CONSENSUS_ERROR,
  };
}

// Linha inteira ou de quarto devolve tudo ou metade em algum placar.
const canPush = (c: Condition) =>
  c.line !== undefined &&
  c.operator !== 'AT_LEAST' &&
  Math.abs(c.line % 1) !== 0.5;

/** Lê com os nomes da Pinnacle e, se não der, com os do próprio print. */
function parse(
  market: string,
  { match, printed, inverted }: FoundMatch,
  sport: string,
): Condition[] | null {
  // Texto com 100 caracteres justos é tip cortada pelo canal, e o leitor
  // recusa. Print não é cortado: o espaço no fim tira a coincidência.
  const text = `${market} `;
  const read = (teams: Teams) => {
    if (isBasketball(sport)) return parseBasketball(text, teams);
    const other = outroEsporte(sport);
    return other
      ? parseOutroEsporte(text, teams, other)
      : parseMarket(text, teams);
  };
  for (const teams of [{ home: match.home, away: match.away }, printed]) {
    const result = read(teams);
    if (result.ok)
      return inverted ? result.conditions.map(flipScore) : result.conditions;
  }
  return null;
}

// "2-1" segue a ordem dos times no print, e não a da Pinnacle.
const flipScore = (c: Condition): Condition =>
  c.normalizedMarket === 'RESULTADO_CORRETO'
    ? { ...c, home: c.away, away: c.home }
    : c;

const isSide = (value: unknown) => value === 'HOME' || value === 'AWAY';
const namesTeam = (c: Condition) =>
  isSide(c.side) || isSide(c.pick) || !!c.picks?.some(isSide);

/**
 * Liga cada seleção da múltipla ao jogo dela: pelo time citado ou, sem time,
 * pela posição quando há uma seleção por jogo. Null quando alguma não se liga
 * a um jogo só, ou quando sobra jogo sem seleção.
 */
function linkSelections(
  selections: readonly string[],
  games: readonly FoundMatch[],
  sport: string,
): Condition[][] | null {
  const perGame: Condition[][] = games.map(() => []);
  for (const [i, raw] of selections.entries()) {
    // "(Time A x Time B)" no fim diz qual é o jogo da seleção.
    const hint = /\s*\(([^()]+\s(?:x|vs\.?)\s[^()]+)\)\s*$/i.exec(raw);
    const text = hint ? raw.slice(0, hint.index) : raw;
    const reads = games.map((g) => parse(text, g, sport));
    const named = reads.flatMap((r, k) => (r?.some(namesTeam) ? [k] : []));
    let target: number | undefined;
    if (hint) {
      const hinted = findMatches(
        [hint[1]],
        games.map((g) => g.match),
        new Date(),
      );
      target = games.findIndex((g) => g.match === hinted[0]?.match);
    } else if (named.length) target = named.length === 1 ? named[0] : undefined;
    else if (selections.length === games.length) target = i;

    const conditions = target === undefined ? null : reads[target];
    if (!conditions) return null;
    perGame[target!].push(...conditions);
  }
  return perGame.every((c) => c.length) ? perGame : null;
}
