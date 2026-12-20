import { ResultIdEnum } from '../bet/dto/result-id.enum';
import { settleBet } from './settle';
import { selecoesDaMultipla, settleMultiEvent } from './multi-event';
import type { SettlementContext, Stat } from './settlement.types';

// Mercados do motor v7, com o texto como veio nas tips.
const TIMES = { home: 'Ajax', away: 'Twente' };
const FUTEBOL: SettlementContext = { sport: 'football', scoreScope: 'REGULATION' };
const liquida = (market: string, home: number, away: number, ctx: Partial<SettlementContext> = {}) =>
  settleBet(market, TIMES, { home, away }, 'finished', { ...FUTEBOL, ...ctx }).resultId;
const { WON, LOST, CANCELED, HALF_WON, HALF_LOST } = ResultIdEnum;

describe('linha asiática de quarto', () => {
  it.each([
    // Mais de 2.25 = metade em 2.0 + metade em 2.5.
    ['Mais de 2,25 - Total de gols', 2, 0, HALF_LOST],
    ['Mais de 2,25 - Total de gols', 2, 1, WON],
    ['Mais de 2,25 - Total de gols', 1, 0, LOST],
    // Mais de 2.75 = metade em 2.5 + metade em 3.0.
    ['Mais de 2,75 - Total de gols', 2, 1, HALF_WON],
    ['Mais de 2,75 - Total de gols', 3, 1, WON],
    ['Menos de 2,75 - Total de gols', 2, 1, HALF_LOST],
    ['Menos de 2,25 - Total de gols', 2, 0, HALF_WON],
    // Handicap -0.25 = metade em 0 (devolve no empate) + metade em -0.5.
    ['Ajax -0.25 - Handicap', 1, 1, HALF_LOST],
    ['Ajax -0.25 - Handicap', 2, 1, WON],
    ['Twente +0.25 - Handicap', 1, 1, HALF_WON],
    // Handicap -0.75 = metade em -0.5 + metade em -1.0.
    ['Ajax -0.75 - Handicap', 2, 1, HALF_WON],
    ['Ajax -0.75 - Handicap', 3, 1, WON],
    ['1º tempo - total - Menos de 1,25', 1, 0, HALF_WON, { periods: { FIRST_HALF: { home: 1, away: 0 }, SECOND_HALF: { home: 0, away: 0 } } }],
  ] as [string, number, number, ResultIdEnum, Partial<SettlementContext>?][])('%s em %ix%i', (...[market, home, away, result, ctx]) => {
    expect(liquida(market, home, away, ctx ?? {})).toBe(result);
  });

  it('meia numa combinada fica para conferencia', () => {
    const r = settleBet('Ajax - Resultado final / Mais de 2,25 - Total de gols', TIMES, { home: 2, away: 0 }, 'finished', FUTEBOL);
    expect(r.resultId).toBeNull();
    expect(r.reason).toBe('PERNA_ANULADA');
  });
});

describe('escanteios', () => {
  const cantos = (home: number, away: number, scope: Stat['scope'] = 'REGULATION') => ({ teamStats: [{ scope, metric: 'corners', home, away }] });
  it.each([
    ['Ajax (-1,5) - Handicap de escanteios', 7, 5, WON],
    ['Ajax (-1,5) - Handicap de escanteios', 6, 5, LOST],
    ['Twente +2.5 - Cantos handicap', 7, 5, WON],
    ['Ajax -1.25 - Handicap de escanteios', 6, 5, HALF_LOST],
    ['Twente - 1X2 de escanteios', 3, 5, WON],
    ['Twente - 1X2 de escanteios', 5, 5, LOST],
  ])('%s com %i x %i escanteios', (market, home, away, result) => {
    expect(liquida(market, 0, 0, cantos(home, away))).toBe(result);
  });
});

describe('combinadas e jogador', () => {
  it.each([
    ['Empate e ambas marcam - Resultado e ambas marcam', 1, 1, WON],
    ['Empate e ambas marcam - Resultado e ambas marcam', 0, 0, LOST],
    ['1x2 e ambas equipes marcam - Twente e não', 0, 2, WON],
    ['1x2 e ambas equipes marcam - Twente e não', 1, 2, LOST],
    ['Total e ambas equipes marcam - Menos de 3,5 e não', 2, 0, WON],
    ['Resultado Final - Ajax / Gols Mais/Menos - Mais de 2,5', 2, 1, WON],
    ['Ajax - Empate anula a aposta', 1, 1, CANCELED],
  ])('%s em %ix%i', (market, home, away, result) => {
    expect(liquida(market, home, away)).toBe(result);
  });

  it('gols de jogador conta pela linha', () => {
    const stats = (goals: number) => ({ playerStats: { complete: true, items: [{ scope: 'REGULATION' as const, name: 'Lamine Yamal', participantId: '1', played: true, metric: 'goals', value: goals }] } });
    expect(liquida('Lamine Yamal mais de 0.5 - Gols', 1, 0, stats(1))).toBe(WON);
    expect(liquida('Lamine Yamal mais de 1.5 - Gols', 1, 0, stats(1))).toBe(LOST);
    expect(liquida('Lamine Yamal mais de 1.5 - Gols', 2, 0, stats(2))).toBe(WON);
  });
});

describe('multipla com o rotulo so na ultima selecao', () => {
  const leg = (position: number, home: string, away: string, h: number, a: number) =>
    ({ position, teams: { home, away }, score: { home: h, away: a }, eventStatus: 'finished', context: FUTEBOL });
  const game = 'Chelsea x Liverpool / AZ Alkmaar x PSV';
  it('Sim / Sim - Ambas marcam', () => {
    expect(settleMultiEvent(game, 'Sim / Sim - Ambas marcam', [leg(0, 'Chelsea', 'Liverpool', 1, 1), leg(1, 'AZ Alkmaar', 'PSV', 2, 1)]).resultId).toBe(WON);
    expect(settleMultiEvent(game, 'Sim / Sim - Ambas marcam', [leg(0, 'Chelsea', 'Liverpool', 1, 0), leg(1, 'AZ Alkmaar', 'PSV', 2, 1)]).resultId).toBe(LOST);
  });
  // "(1X2)" é o nome do mercado, não o jogo entre parênteses: antes o bot
  // procurava um jogo "1 x 2" e mandava a múltipla pra conferir na mão.
  it('Juventus / Milan - Resultado final (1X2)', () => {
    const market = 'H. Beer Sheva x Juventus / AC Milan x Sunderland · Juventus / Milan - Resultado final (1X2)';
    const legs = (milanHome: number) => [leg(0, 'Hapoel Beer Sheva', 'Juventus', 0, 2), leg(1, 'AC Milan', 'Sunderland', milanHome, 1)];
    expect(settleMultiEvent('Múltipla (2 jogos)', market, legs(2)).resultId).toBe(WON);
    expect(settleMultiEvent('Múltipla (2 jogos)', market, legs(1)).resultId).toBe(LOST);
  });
  // Tipos diferentes: todos os palpites e depois todos os rótulos, na mesma ordem.
  describe('palpites e depois os tipos', () => {
    const dois = 'Milizac x PSG / River Plate x Belgrano · Mais de 4,5 / CA River Plate (Arg) - Total de gols do jogo / Resultado final (1X2)';
    it.each([
      [0, 5, 1, 0, WON],
      [0, 4, 1, 0, LOST],
      [0, 5, 1, 1, LOST],
    ])('2 jogos: %ix%i e %ix%i', (h1, a1, h2, a2, result) => {
      const legs = [leg(0, 'Milizac', 'Paris Saint-Germain', h1, a1), leg(1, 'River Plate', 'Belgrano', h2, a2)];
      expect(settleMultiEvent('Múltipla (2 jogos)', dois, legs).resultId).toBe(result);
    });

    const tres = 'Chelsea x Liverpool / AZ Alkmaar x PSV / Ajax x Twente · Chelsea / Mais de 2,5 / Sim - Resultado final (1X2) / Total de gols do jogo / Ambas marcam';
    it.each([
      [1, 0, 2, 1, 1, 1, WON],
      [0, 0, 2, 1, 1, 1, LOST],
      [1, 0, 1, 1, 1, 1, LOST],
      [1, 0, 2, 1, 1, 0, LOST],
    ])('3 jogos: %ix%i, %ix%i e %ix%i', (h1, a1, h2, a2, h3, a3, result) => {
      const legs = [leg(0, 'Chelsea', 'Liverpool', h1, a1), leg(1, 'AZ Alkmaar', 'PSV', h2, a2), leg(2, 'Ajax', 'Twente', h3, a3)];
      expect(settleMultiEvent('Múltipla (3 jogos)', tres, legs).resultId).toBe(result);
    });

    // Mesma forma, mas a última parte é um palpite: são três pernas em dois jogos.
    it('palpite no fim nao vira tipo', () => {
      const market = 'Chelsea x Liverpool / AZ Alkmaar x PSV · Mais de 2,5 / AZ Alkmaar - Total de gols / Mais de 1.5 gols';
      expect(selecoesDaMultipla('Múltipla (2 jogos)', market)).toEqual(['Mais de 2,5', 'AZ Alkmaar - Total de gols', 'Mais de 1.5 gols']);
    });

    it('sem placar de um jogo nao propoe', () => {
      expect(settleMultiEvent('Múltipla (2 jogos)', dois, [leg(0, 'Milizac', 'Paris Saint-Germain', 0, 5)]).resultId).toBeNull();
    });
  });
});

describe('handicap europeu e de cartões', () => {
  it.each([
    // Ajax +1: o empate ajustado é a terceira saída.
    ['Empate (Ajax +1) - Handicap de 3 vias (europeu)', 0, 1, WON],
    ['Empate (Ajax +1) - Handicap de 3 vias (europeu)', 1, 1, LOST],
    ['Ajax (+1) - Handicap de 3 vias (europeu)', 1, 1, WON],
    ['Ajax (+1) - Handicap de 3 vias (europeu)', 0, 1, LOST],
    ['Twente (-1) - Handicap de 3 vias (europeu)', 0, 2, WON],
    ['Twente (-1) - Handicap de 3 vias (europeu)', 0, 1, LOST],
    ['Ajax -1 - Handicap europeu', 2, 1, LOST],
  ])('%s em %ix%i', (market, home, away, result) => {
    expect(liquida(market, home, away)).toBe(result);
  });

  const cartoes = (home: number, away: number) => ({ cardCounting: 'RED_COUNTS_TWO' as const, teamStats: [{ scope: 'REGULATION' as const, metric: 'cardPoints', home, away }] });
  it.each([
    // Cartões: ganha quem leva mais cartões depois da linha.
    ['Twente (+1) - Handicap de 3 vias (europeu) de cartões', 2, 3, WON],
    ['Twente (+1) - Handicap de 3 vias (europeu) de cartões', 3, 2, LOST],
    ['Ajax (+0,5) - Handicap de cartões', 3, 3, WON],
    ['Ajax (+0,5) - Handicap de cartões', 2, 3, LOST],
  ])('%s com %i x %i cartões', (market, home, away, result) => {
    expect(liquida(market, 0, 0, cartoes(home, away))).toBe(result);
  });

  it('linha inteira sem "europeu" continua fora', () => {
    expect(liquida('Ajax -1 - Handicap', 2, 1)).toBeNull();
  });

  it('escanteios na 1ª parte', () => {
    const ctx = { teamStats: [{ scope: 'FIRST_HALF' as const, metric: 'corners', home: 4, away: 1 }] };
    expect(liquida('Ajax -1.5 - Handicap de cantos 1ª parte', 0, 0, ctx)).toBe(WON);
  });
});
