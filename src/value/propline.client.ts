import { Injectable, Logger } from '@nestjs/common';
import type { Condition } from '../settlement/settlement.types';
import { removeMargin } from './odds-math';
import { findMatches } from './find-match';
import {
  normalizedLine,
  playerKey,
  type PinnacleMatch,
} from './pinnacle-price';

const BASE_URL = 'https://api.prop-line.com/v1/sports';
const NBA = 'basketball_nba';
const TIMEOUT_MS = 15_000;
// Uma casa só não é consenso: a margem dela sai, o erro dela fica.
const MIN_QUOTES = 2;
const MIN_PRICES = 3;
// Acima disso (soma das probabilidades) é oferta parada de bolsa, não preço: a
// ProphetX passa de 1,4 nas linhas sem negócio, contra 1,07 das casas.
const MAX_OVERROUND = 1.12;
// "8+ rebotes" só tem um lado, então a margem não sai pela conta de sempre. Nas
// linhas que também tinham os dois lados (698 em 4 jogos, 19/12/2026), a justa
// foi 0,93 do preço bruto, igual em todas as estatísticas. Calibrado em dois
// jogos e medido nos outros dois: sem viés, erro de 1,2% na mediana e 3,2% no
// p90. Abaixo de 50% a margem do azarão dispara e o fator deixa de valer.
const ONE_SIDED_FACTOR = 0.93;
const ONE_SIDED_RANGE = [0.5, 0.95] as const;
// Fantasy paga por bilhete, não por odd: o preço é fictício ou de multiplicador.
const FANTASY = new Set([
  'prizepicks',
  'underdog',
  'pick6',
  'sleeper',
  'parlayplay',
  'dabble',
  'courtside',
  'dst_propbuilder',
]);

/** Estatísticas somadas, em ordem alfabética -> mercado do PropLine. */
const MARKETS: Record<string, string> = {
  points: 'player_points',
  rebounds: 'player_rebounds',
  assists: 'player_assists',
  threes: 'player_threes',
  steals: 'player_steals',
  blocks: 'player_blocks',
  'points+rebounds': 'player_points_rebounds',
  'assists+points': 'player_points_assists',
  'assists+rebounds': 'player_rebounds_assists',
  'assists+points+rebounds': 'player_points_rebounds_assists',
  'blocks+steals': 'player_blocks_steals',
  turnovers: 'player_turnovers',
  threesAttempted: 'player_threes_attempted',
  twosAttempted: 'player_twos_attempted',
  twosMade: 'player_twos_made',
  fieldGoalsMade: 'player_field_goals_made',
  freeThrowsMade: 'player_free_throws_made',
  freeThrowsAttempted: 'player_free_throws_attempted',
};

/** Liga na Pinnacle -> no PropLine. */
const SOCCER_LEAGUES: Record<string, string> = {
  'England - Premier League': 'soccer_epl',
  'England - Championship': 'soccer_championship',
  'Spain - La Liga': 'soccer_la_liga',
  'Spain - Segunda Division': 'soccer_spain_segunda_division',
  'Italy - Serie A': 'soccer_serie_a',
  'Italy - Serie B': 'soccer_italy_serie_b',
  'Germany - Bundesliga': 'soccer_bundesliga',
  'Germany - Bundesliga 2': 'soccer_germany_bundesliga2',
  'France - Ligue 1': 'soccer_ligue_1',
  'Portugal - Primeira Liga': 'soccer_primeira_liga',
  'Netherlands - Eredivisie': 'soccer_eredivisie',
  'Belgium - Pro League': 'soccer_belgium_pro_league',
  'Scotland - Premiership': 'soccer_scottish_premiership',
  'Turkey - Super League': 'soccer_turkey_super_lig',
  'Greece - Super League': 'soccer_greek_super_league',
  'Switzerland - Super League': 'soccer_swiss_super_league',
  'Saudi Arabia - Pro League': 'soccer_saudi_pro',
  'Brazil - Serie A': 'soccer_brasileirao',
  'UEFA - Champions League': 'soccer_uefa_champions_league',
  'UEFA - Europa League': 'soccer_uefa_europa_league',
  'UEFA - Conference League': 'soccer_uefa_conference_league',
};
const SOCCER_MARKETS: Record<string, string> = {
  JOGADOR_MARCA: 'anytime_goal_scorer',
  JOGADOR_GOL_OU_ASSISTENCIA: 'goal_or_assist',
  JOGADOR_CHUTE_A_GOL: 'player_shots_on_target',
  TOTAL_CHUTES_JOGADOR: 'player_shots',
};

interface ProplineEvent {
  id: string;
  home_team: string;
  away_team: string;
  commence_time: string;
  bookmakers?: {
    key: string;
    markets: {
      key: string;
      /** Preenchido em mercado de quarto ou tempo. */
      period?: string | null;
      /** "milestone" = "8+ Rebounds", só o lado de cima. */
      line_type?: string | null;
      suspended_at?: string | null;
      outcomes: {
        name: string;
        description?: string | null;
        price: number;
        point?: number | null;
      }[];
    }[];
  }[];
}
interface Game {
  home: string;
  away: string;
  starts: string;
}
export interface Consensus {
  probability: number;
  /** Quantos preços diferentes entraram na conta. */
  quotes: number;
}
/** O que as outras casas pagam, com a margem delas: a justa é maior que isso. */
export interface MarketPrice {
  median: number;
  quotes: number;
}

/**
 * Odd justa de jogador da NBA pelo consenso de várias casas (PropLine), pro que
 * a Pinnacle não tem: duplas, roubos, tocos ou outra linha. É uma referência
 * mais fraca que a Pinnacle, e a resposta do bot diz isso: em 107 linhas que as
 * duas tinham (18/12/2026), a justa diferiu 1,6% na mediana e 4,3% no p90.
 */
@Injectable()
export class ProplineClient {
  private readonly logger = new Logger(ProplineClient.name);

  /** Null sem chave, sem o mercado ou com a fonte fora: nunca derruba o "vale". */
  async playerConsensus(c: Condition, game: Game): Promise<Consensus | null> {
    const key = process.env.PROPLINE_API_KEY;
    const market = proplineMarket(c);
    if (!key || !market) return null;
    try {
      const odds = await this.odds(NBA, market, key, (events) =>
        events.find((e) => sameGame(e, game)),
      );
      return odds && consensus(odds, market, c);
    } catch (err) {
      this.logger.warn(`PropLine indisponível: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Jogador no futebol: quase nenhuma casa dá o "não", então não há justa. Só o
   * preço do mercado, como piso. Null nas mesmas condições de cima.
   */
  async soccerPlayerPrice(
    c: Condition,
    match: PinnacleMatch,
  ): Promise<MarketPrice | null> {
    const key = process.env.PROPLINE_API_KEY;
    const league = SOCCER_LEAGUES[match.league ?? ''];
    const market =
      c.scope === 'REGULATION' && SOCCER_MARKETS[c.normalizedMarket];
    if (!key || !league || !market) return null;
    try {
      const odds = await this.odds(league, market, key, (events) =>
        sameSoccerGame(events, match),
      );
      return odds && marketPrice(odds, market, c);
    } catch (err) {
      this.logger.warn(`PropLine indisponível: ${(err as Error).message}`);
      return null;
    }
  }

  private async odds(
    sport: string,
    market: string,
    key: string,
    pick: (events: ProplineEvent[]) => ProplineEvent | undefined,
  ): Promise<ProplineEvent | null> {
    const event = pick(
      await this.get<ProplineEvent[]>(`/${sport}/events`, key),
    );
    return event
      ? this.get<ProplineEvent>(
          `/${sport}/events/${encodeURIComponent(event.id)}/odds?markets=${market}`,
          key,
        )
      : null;
  }

  private async get<T>(path: string, key: string): Promise<T> {
    const res = await fetch(`${BASE_URL}${path}`, {
      headers: { 'x-api-key': key, 'user-agent': 'odds-client' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`http ${res.status}`);
    return (await res.json()) as T;
  }
}

export function proplineMarket(c: Condition): string | null {
  if (c.scope !== 'FULL_GAME') return null;
  if (c.normalizedMarket === 'BB_DUPLO_DUPLO') return 'player_double_double';
  if (c.normalizedMarket !== 'BB_JOGADOR') return null;
  return MARKETS[(c.metric ?? '').split('+').sort().join('+')] ?? null;
}

/**
 * Mediana das probabilidades sem margem, de quem tem os dois lados. Na linha
 * baixa, a preferida dos boosts, quase ninguém tem: aí valem os preços "8+".
 */
export function consensus(
  event: ProplineEvent,
  market: string,
  c: Condition,
): Consensus | null {
  const line = normalizedLine(c);
  // Duplo-duplo é sim ou não, sem linha.
  const yes = line ? line.over : c.expected;
  if (yes === undefined || !c.participant) return null;
  const wanted = playerKey(c.participant);
  // Casas do mesmo grupo repetem o preço: par igual conta uma vez só.
  const quotes = new Map<string, number>();
  for (const book of event.bookmakers ?? []) {
    if (FANTASY.has(book.key)) continue;
    const outcomes = book.markets
      .filter((m) => m.key === market && !m.period && !m.suspended_at)
      .flatMap((m) => m.outcomes)
      .filter(
        (o) =>
          (o.point ?? undefined) === line?.points &&
          playerKey(o.description ?? '') === wanted,
      );
    const over = outcomes.find((o) => o.name === (line ? 'Over' : 'Yes'));
    const under = outcomes.find((o) => o.name === (line ? 'Under' : 'No'));
    if (!over || !under) continue;
    const odds = [decimal(over.price), decimal(under.price)];
    if (1 / odds[0] + 1 / odds[1] > MAX_OVERROUND) continue;
    const fair = removeMargin(odds);
    if (fair) quotes.set(`${over.price}/${under.price}`, fair[yes ? 0 : 1]);
  }
  if (quotes.size < MIN_QUOTES)
    return line?.over ? oneSided(event, market, wanted, line.points) : null;
  return { probability: median(quotes.values()), quotes: quotes.size };
}

function oneSided(
  event: ProplineEvent,
  market: string,
  wanted: string,
  points: number,
): Consensus | null {
  const prices = new Set<number>();
  for (const book of event.bookmakers ?? []) {
    if (FANTASY.has(book.key)) continue;
    for (const m of book.markets) {
      if (m.key !== market || m.line_type !== 'milestone') continue;
      if (m.period || m.suspended_at) continue;
      // "10+ Rebounds", "To Record 10+ Rebounds": 10+ é mais de 9,5.
      const o = m.outcomes.find(
        (o) =>
          Number(/(\d+)\+/.exec(o.name)?.[1]) - 0.5 === points &&
          playerKey(o.description ?? '') === wanted,
      );
      if (o) prices.add(o.price);
    }
  }
  if (prices.size < MIN_QUOTES) return null;
  const raw = median([...prices].map((p) => 1 / decimal(p)));
  const [min, max] = ONE_SIDED_RANGE;
  if (raw < min || raw > max) return null;
  return { probability: raw * ONE_SIDED_FACTOR, quotes: prices.size };
}

/** Mediana do "sim" de cada casa, sem tirar margem. */
export function marketPrice(
  event: ProplineEvent,
  market: string,
  c: Condition,
): MarketPrice | null {
  const line = normalizedLine(c);
  if (!line?.over || !c.participant) return null;
  const wanted = playerKey(c.participant);
  const prices = new Set<number>();
  for (const book of event.bookmakers ?? []) {
    if (FANTASY.has(book.key)) continue;
    const own = book.markets
      .filter((m) => m.key === market && !m.period && !m.suspended_at)
      .flatMap((m) => m.outcomes)
      .filter((o) => {
        if (/^(?:no|under)$/i.test(o.name)) return false;
        if (playerKey(o.description || o.name) !== wanted) return false;
        const plus = /(\d+)\+/.exec(o.name);
        // Sem linha escrita ("Yes", o nome do jogador) é pelo menos um.
        return (plus ? +plus[1] - 0.5 : (o.point ?? 0.5)) === line.points;
      })
      .map((o) => decimal(o.price));
    // A mesma casa às vezes repete o rótulo em outra linha, que paga mais.
    if (own.length) prices.add(Math.min(...own));
  }
  return prices.size < MIN_PRICES
    ? null
    : { median: median(prices), quotes: prices.size };
}

// O nome vem diferente ("AS Roma", "Liverpool FC"): usa o matcher do jogo.
function sameSoccerGame(events: ProplineEvent[], match: PinnacleMatch) {
  const near = events.filter(
    (e) =>
      Math.abs(Date.parse(e.commence_time) - Date.parse(match.starts)) <
      12 * 3_600_000,
  );
  const [found] = findMatches(
    [`${match.home} x ${match.away}`],
    near.map((e, i) => ({
      ...match,
      event_id: i,
      home: e.home_team,
      away: e.away_team,
      starts: e.commence_time,
    })),
    new Date(),
  );
  return found ? near[found.match.event_id] : undefined;
}

function median(values: Iterable<number>): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Odd americana: +150 paga 1,5 por 1; -150 paga 1 por 1,5.
const decimal = (american: number) =>
  american > 0 ? 1 + american / 100 : 1 + 100 / Math.abs(american);

// O apelido basta na NBA ("LA Clippers" e "Los Angeles Clippers"), e a data
// separa os dois jogos quando os times se repetem na semana.
const nickname = (team: string) => team.trim().toLowerCase().split(/\s+/).pop();
function sameGame(e: ProplineEvent, game: Game): boolean {
  const hours =
    Math.abs(Date.parse(e.commence_time) - Date.parse(game.starts)) / 3_600_000;
  return (
    hours < 12 &&
    nickname(e.home_team) === nickname(game.home) &&
    nickname(e.away_team) === nickname(game.away)
  );
}
