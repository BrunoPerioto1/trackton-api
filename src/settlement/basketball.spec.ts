import { ResultIdEnum } from '../bet/dto/result-id.enum';
import { settleBet } from './settle';
import { parseBasketball } from './basketball';
import { PlayerStat, SettlementContext } from './settlement.types';

// Formato real do coletor, conferido em 2026-12-07 (Raptors 108 x 112 Knicks, com prorrogação).
const TIMES = { home: 'Toronto Raptors', away: 'New York Knicks' };
const jogador = (name: string, id: string, v: Record<string, number>): PlayerStat[] =>
  Object.entries(v).map(([metric, value]) => ({ scope: 'FULL_GAME', name, participantId: id, played: true, metric, value }));
const ctx = (over: Partial<SettlementContext> = {}): SettlementContext => ({
  sport: 'basketball', scoreScope: 'FULL_GAME',
  regulation: { home: 95, away: 95 }, overtime: true,
  periods: { FIRST_HALF: { home: 43, away: 47 }, SECOND_HALF: { home: 52, away: 48 } },
  playerStats: { complete: true, items: [
    ...jogador('Jalen Brunson', '1', { points: 28, rebounds: 1, assists: 9, threes: 3, steals: 1, blocks: 0 }),
    ...jogador('Domantas Sabonis', '2', { points: 12, rebounds: 14, assists: 11, threes: 0, steals: 0, blocks: 1 }),
    ...jogador('Shai Gilgeous-Alexander', '3', { points: 30, rebounds: 4, assists: 6, threes: 2, steals: 2, blocks: 1 }),
    ...jogador("Kel'el Ware", '4', { points: 15, rebounds: 8 }),
    { scope: 'FULL_GAME', name: 'OG Anunoby', participantId: '5', played: false, metric: 'played', value: 0 },
  ] },
  ...over,
});
const liquida = (market: string, c = ctx()) => settleBet(market, TIMES, { home: 108, away: 112 }, 'finished', c);

describe('basquete', () => {
  it.each([
    ['New York Knicks - Vencedor', ResultIdEnum.WON],
    ['Vencedor (incluindo prorrogação) - Toronto Raptors', ResultIdEnum.LOST],
    ['NY Knicks - Vencedor (sem empate) (c/ prorrog.)', ResultIdEnum.WON],
    ['Mais de 219.5 - Total de pontos', ResultIdEnum.WON], // 220 com a prorrogação
    ['Menos de 190.5 - Total de pontos do jogo - 1º tempo', ResultIdEnum.WON], // 90 no 1º tempo
    ['NY Knicks menos de 109.5 - Total de pontos do time (c/ prorrog.)', ResultIdEnum.LOST],
    ['Toronto Raptors Pontos Totais (incluindo Prorrogação) - Mais de 105,5', ResultIdEnum.WON],
    ['Toronto Raptors +3.5 - Handicap de pontos (c/ prorrog.)', ResultIdEnum.LOST],
    ['Toronto Raptors +4 - Handicap', ResultIdEnum.CANCELED],
    ['Jalen Brunson mais de 25.5 - Pontos', ResultIdEnum.WON],
    ['Jalen Brunson menos de 2.5 - Cestas de 3', ResultIdEnum.LOST],
    ['Jalen Brunson mais de 37,5 - Pontos + rebotes + assistências', ResultIdEnum.WON], // 38
    ['Jalen Brunson · Mais de 9,5 (Assistências)', ResultIdEnum.LOST],
    ['Sabonis mais de 24.5 - Total de assistências + rebotes', ResultIdEnum.WON], // só sobrenome
    ['Domantas Sabonis - Duplo-duplo', ResultIdEnum.WON],
    ['Shai Gilgeous-Alexander mais de 1.5 - Roubos de bola', ResultIdEnum.WON],
    ['Jalen Brunson mais de 25.5 - Pontos / Sabonis menos de 0.5 - Tocos', ResultIdEnum.LOST],
    ['Empate - Resultado final', ResultIdEnum.WON], // 95x95 no regulamentar
    ['OG Anunoby mais de 0.5 - 3pt conseguidos', ResultIdEnum.CANCELED], // desfalque
    ['Kelel Ware mais de 19.5 - Pontos + Rebotes', ResultIdEnum.WON], // apóstrofo na súmula
    ['Jalen Brunson +1.5 - Cestas de 3', ResultIdEnum.WON],
  ])('%s', (market, result) => {
    expect(liquida(market).resultId).toBe(result);
  });

  it('time no "Resultado final" com regulamentar empatado fica para conferência', () => {
    expect(liquida('NY Knicks - Resultado final')).toMatchObject({ resultId: null, reason: 'REGRA_NAO_SUPORTADA' });
  });

  it('sem dado não decide: jogador ausente, escalação incompleta, placar não verificado', () => {
    expect(liquida('LeBron James mais de 20.5 - Pontos').resultId).toBeNull();
    expect(liquida('Jalen Brunson mais de 25.5 - Pontos', ctx({ playerStats: { complete: false, items: [] } })).resultId).toBeNull();
    expect(liquida('Mais de 219.5 - Total de pontos', ctx({ scoreScope: 'UNKNOWN' })).resultId).toBeNull();
  });

  it('nome que bate em dois jogadores fica indefinido', () => {
    const dois = ctx({ playerStats: { complete: true, items: [...jogador('Jalen Williams', '7', { points: 10 }), ...jogador('Jaylin Williams', '8', { points: 3 })] } });
    expect(liquida('Williams mais de 5.5 - Pontos', dois).resultId).toBeNull();
  });

  it('não lê quarto nem prop de jogador por tempo', () => {
    expect(parseBasketball('Mais de 50.5 - Total de pontos 1º quarto', TIMES).ok).toBe(false);
    expect(parseBasketball('Jalen Brunson mais de 10.5 - Pontos 1º tempo', TIMES).ok).toBe(false);
  });

  it('futebol continua no caminho antigo', () => {
    expect(settleBet('Mais de 2.5 - Total de gols', { home: 'Flamengo', away: 'Palmeiras' }, { home: 2, away: 1 }, 'finished').resultId).toBe(ResultIdEnum.WON);
  });
});
