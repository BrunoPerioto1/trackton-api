import { ResultIdEnum } from '../bet/dto/result-id.enum';
import { FORMATOS_DE_BASQUETE } from '../bet/bet-normalization';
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

// Cada forma impressa no bilhete tem de ler o MESMO que a forma canônica.
describe('formas do bilhete', () => {
  const cond = (market: string) => {
    const r = parseBasketball(market, TIMES);
    if (!r.ok) throw new Error(r.detail);
    return r.conditions;
  };
  it.each([
    // Prints da Betaro de 19/12/2026.
    ['Wendell Carter — Wendell Carter (ORL) mais 5,5 - Rebotes (incluindo Prorrogação)', 'Wendell Carter mais de 5.5 - Rebotes'],
    ['Moussa Diabate (CHA) mais 9,5 - Reb.-Ast (incluindo Prorrogação)', 'Moussa Diabate mais de 9.5 - Rebotes + assistências'],
    ['Aday Mara — Aday Mara (OKC) mais 14,5 - Pts-Reb (incluindo Prorrogação)', 'Aday Mara mais de 14.5 - Pontos + rebotes'],
    ['Jalen Brunson menos de 39.5 - Pts-Reb-Ast', 'Jalen Brunson menos de 39.5 - Pontos + rebotes + assistências'],
    ['Jalen Brunson mais de 39.5 - PRA', 'Jalen Brunson mais de 39.5 - Pontos + rebotes + assistências'],
    ['Shai Gilgeous-Alexander (OKC) mais 24,5 - Pts-Ast', 'Shai Gilgeous-Alexander mais de 24.5 - Pontos + assistências'],
    ['LeBron James - Mais de 0,5 3 pontos conseguidos (incluindo prorrogação)', 'LeBron James mais de 0.5 - Cestas de 3'],
    ['New York Knicks - Vitória (incluindo prorrogação)', 'New York Knicks - Vencedor'],
    // Cupom da Betaro e da Br365. Na lista, a Betaro troca o time por "1" ou "2".
    ['Menos de 116,5 - Toronto Raptors Pontos Totais (incluindo Prorrogação)', 'Toronto Raptors menos de 116.5 - Total de pontos'],
    ['Mais de 106,5 - 2 Pontos Totais (incluindo Prorrogação)', 'New York Knicks mais de 106.5 - Total de pontos'],
    ['New York Knicks - Menos de 116,5 pontos totais', 'New York Knicks menos de 116.5 - Total de pontos'],
    ['New York Knicks - Menos de 116,5 pontos', 'New York Knicks menos de 116.5 - Total de pontos'],
    ['Deni Avdija (POR) - Para fazer um Duplo Duplo (incluindo Prorrogação)', 'Deni Avdija - Duplo-duplo'],
    ['Coby White (CHA) mais 21,5 - Pontos Mais de/Menos de (incluindo Prorrogação)', 'Coby White mais de 21.5 - Pontos'],
    ['Pontos Mais de/Menos de (incluindo Prorrogação) - Coby White (CHA) mais 21,5', 'Coby White mais de 21.5 - Pontos'],
    ['Naz Reid (CHA) mais 28,5 - Pontos - Rebotes- Assistências Mais de/Menos de (incluindo Prorrogação)', 'Naz Reid mais de 28.5 - Pontos + rebotes + assistências'],
    ['Naz Reid (CHA) mais 25,5 - Pontos-Rebotes Mais de/Menos de (incluindo Prorrogação)', 'Naz Reid mais de 25.5 - Pontos + rebotes'],
    ['Grayson Allen (CHA) mais 2,5 - 3pt conseguidos Mais de/Menos de  (incluindo Prorrogação)', 'Grayson Allen mais de 2.5 - Cestas de 3'],
    ['Mais de 108,5 - 1º tempo - total', 'Mais de 108.5 - Total de pontos 1º tempo'],
    ['Mais de 52,5 - 1º tempo - Toronto Raptors total', 'Toronto Raptors mais de 52.5 - Total de pontos do time 1º tempo'],
    ['Toronto Raptors (+2,5) - 1º tempo - handicap', 'Toronto Raptors +2.5 - Handicap 1º tempo'],
    ['New York Knicks - 1º tempo - 1x2', 'New York Knicks - Resultado final 1º tempo'],
  ])('%s', (impresso, canonico) => {
    expect(cond(impresso)).toEqual(cond(canonico));
  });

  it('mercado que o motor não mede não vira outro parecido', () => {
    for (const m of [
      'Mais de 208 - Total (mais-exatamente-menos)',
      'Mais de 46,5 - Total de Assistências (incluindo Prorrogação)',
      'Mais de 8,5 - Total de Roubos da equipe - Toronto Raptors (incluindo Prorrogação)',
      'Mais de 13,5 - Total Arremessos de três pontos marcados da equipe - Toronto Raptors (incluindo Prorrogação)',
      'Mais de 54,5 - Primeiro quarto - total',
      'Mais de 23,5 - Primeiro quarto - Toronto Raptors total',
      'Coby White (CHA) mais 1,5 - 1º Quarto - Assistências Mais de/Menos de',
      'Toronto Raptors - 1ª parte - corrida aos 20 pontos',
    ]) expect([m, parseBasketball(m, TIMES).ok]).toEqual([m, false]);
  });

  it('time com "mais de 3 pontos" não vira total: pode ser margem', () => {
    expect(parseBasketball('New York Knicks - Mais de 3 pontos', TIMES).ok).toBe(false);
  });

  it('a IA recebe só exemplos que o motor lê', () => {
    const times = { home: 'Lakers', away: 'Celtics' };
    for (const [tipo, exemplo] of FORMATOS_DE_BASQUETE) expect([tipo, parseBasketball(exemplo, times).ok]).toEqual([tipo, true]);
  });
});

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
    ['Domantas Sabonis mais de 0,5 - Duplo-duplo', ResultIdEnum.WON],
    ['Domantas Sabonis menos de 0,5 - Duplo-duplo', ResultIdEnum.LOST],
    ['Jalen Brunson mais de 0,5 - Duplo-duplo', ResultIdEnum.LOST],
    ['Jalen Brunson menos de 0,5 - Duplo-duplo', ResultIdEnum.WON],
    ['OG Anunoby mais de 0,5 - Duplo-duplo', ResultIdEnum.CANCELED], // desfalque
    ['Domantas Sabonis mais de 1,5 - Duplo-duplo', null],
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
