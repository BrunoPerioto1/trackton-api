import { Injectable } from '@nestjs/common';
import {
  groupMatches,
  type PinnacleEvent,
  type PinnacleMatch,
} from './pinnacle-price';

const BASE_URL = 'https://pinnodds.com';
const TIMEOUT_MS = 20_000;
// A chave grátis dá 100 consultas por dia: dois prints seguidos do mesmo
// esporte usam a mesma lista. Mais que isso e a odd já pode ter andado.
const CACHE_MS = 60_000;

/** Id do esporte no PinnOdds, só dos que fairProbability sabe ler. */
const SPORT_IDS: Record<string, number> = {
  futebol: 1,
  football: 1,
  soccer: 1,
  basquete: 3,
  basketball: 3,
  basquetebol: 3,
  'futebol americano': 5,
  'american football': 5,
  nfl: 5,
  hoquei: 4,
  'hoquei no gelo': 4,
  hockey: 4,
  'ice hockey': 4,
  nhl: 4,
  handebol: 15,
  andebol: 15,
  handball: 15,
  volei: 14,
  voleibol: 14,
  volleyball: 14,
};

export function pinnoddsSportId(sport: string): number | null {
  const key = sport
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  return SPORT_IDS[key] ?? null;
}

export type SharpOddsFailure =
  | 'SEM_CHAVE'
  | 'CHAVE_RECUSADA'
  | 'SEM_COTA'
  | 'ODDS_PARADAS'
  | 'INDISPONIVEL';
export class SharpOddsError extends Error {
  constructor(readonly reason: SharpOddsFailure) {
    super(reason);
  }
}

/** Odds da Pinnacle antes do jogo, pelo revendedor PinnOdds (não é oficial). */
@Injectable()
export class PinnoddsClient {
  private readonly cache = new Map<
    number,
    { at: number; matches: PinnacleMatch[] }
  >();

  /** Todos os jogos que ainda não começaram, com as odds. Gasta 1 consulta. */
  async upcoming(sportId: number): Promise<PinnacleMatch[]> {
    const cached = this.cache.get(sportId);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.matches;

    const key = process.env.PINNODDS_API_KEY;
    if (!key) throw new SharpOddsError('SEM_CHAVE');

    let body: { events?: PinnacleEvent[] };
    try {
      const res = await fetch(
        `${BASE_URL}/kit/v1/prematch/fixtures?sport_id=${sportId}&include_specials=1`,
        {
          headers: { 'x-portal-apikey': key, 'user-agent': 'odds-client' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (res.status === 401 || res.status === 403)
        throw new SharpOddsError('CHAVE_RECUSADA');
      if (res.status === 429) throw new SharpOddsError('SEM_COTA');
      if (!res.ok) throw new SharpOddsError('INDISPONIVEL');
      // Lista vazia com "stale" é fonte parada, não falta de jogo.
      if (res.headers.get('x-data-status') === 'stale')
        throw new SharpOddsError('ODDS_PARADAS');
      body = (await res.json()) as typeof body;
    } catch (err) {
      throw err instanceof SharpOddsError
        ? err
        : new SharpOddsError('INDISPONIVEL');
    }
    if (!Array.isArray(body?.events)) throw new SharpOddsError('INDISPONIVEL');
    // Guarda só o esporte da vez: a lista do futebol passa de 13 MB.
    const matches = groupMatches(body.events);
    this.cache.clear();
    this.cache.set(sportId, { at: Date.now(), matches });
    return matches;
  }
}
