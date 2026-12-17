import { ResultIdEnum } from '../bet/dto/result-id.enum';
import { decodeFacts } from './event-facts';
import { settleBet } from './settle';
import { FinalScore, PlayerStat, SettlementContext, Teams } from './settlement.types';

// Futebol americano, tênis, e-sports e lutas. Placares e números são de jogos
// reais conferidos no SofaScore em 2026-12-17.
const { WON, LOST, CANCELED } = ResultIdEnum;

describe('futebol americano', () => {
  const teams: Teams = { home: 'Washington Commanders', away: 'Houston Texans' };
  const jogador = (name: string, metric: string, value: number, played = true): PlayerStat => ({
    scope: 'FULL_GAME', name, participantId: name, played, metric, value,
  });
  // Commanders 22 x 19 Texans, 19 x 19 no tempo normal.
  const base: SettlementContext = {
    sport: 'american football', scoreScope: 'FULL_GAME', overtime: true,
    regulation: { home: 19, away: 19 },
    periods: { FIRST_HALF: { home: 6, away: 13 }, SECOND_HALF: { home: 13, away: 6 } },
    parts: [{ home: 3, away: 7 }, { home: 3, away: 6 }, { home: 7, away: 3 }, { home: 6, away: 3 }],
    playerStats: {
      complete: true,
      metrics: ['receptions', 'receivingYards', 'rushingYards', 'touchdowns', 'tackles'],
      items: [
        jogador('Kyle Pitts Sr.', 'played', 1), jogador('Kyle Pitts Sr.', 'receivingYards', 28),
        jogador('T.J. Hockenson', 'played', 1), jogador('T.J. Hockenson', 'receivingYards', 41),
        jogador('Tucker Kraft', 'played', 1), jogador('Tucker Kraft', 'receptions', 4),
        jogador('Jacoby Brissett', 'played', 1), jogador('Jacoby Brissett', 'rushingYards', -6),
        jogador('Trey Hendrickson', 'played', 0, false),
      ],
    },
  };
  const liquida = (market: string, ctx: Partial<SettlementContext> = {}) =>
    settleBet(market, teams, { home: 22, away: 19 }, 'finished', { ...base, ...ctx });

  it.each([
    ['Washington Commanders - Vencedor (sem empate) (c/ prorrog.)', WON],
    ['Vencedor (incluindo prorrogação) - Houston Texans', LOST],
    ['HOU Texans (+3,5) - Handicap de pontos (c/ prorrog.)', WON],
    ['HOU Texans (+3) - Handicap de pontos', CANCELED],
    ['Menos de 41,5 - Total de pontos', WON],
    ['HOU Texans mais de 19,5 - Total de pontos do time (c/ prorrog.)', LOST],
    ['Houston Texans - Empate anula - 1º tempo', WON],
    ['Empate - Resultado final', WON],
    ['Empate - Resultado final (1X2) - 1º quarto', LOST],
    ['HOU Texans menos de 6,5 - Total de pontos do time - 1º quarto', LOST],
  ])('placar: %s', (market, esperado) => expect(liquida(market).resultId).toBe(esperado));

  it.each([
    ['Kyle Pitts menos de 24,5 - Jardas recebidas', LOST],
    ['Tj Hockenson menos de 44,5 - Jardas recebidas', WON],
    ['Kraft, Tucker mais de 0.5 - Total de touchdowns', LOST], // jogou e não marcou: zero conferido
    ['Tucker Kraft 4+ - Recepções', WON],
    ['Jacoby Brissett menos de 4,5 - Jardas corridas', WON], // jardas negativas
    ['Trey Hendrickson mais de 2.5 - Total de tackles + assistências', CANCELED], // cortado
  ])('jogador: %s', (market, esperado) => expect(liquida(market).resultId).toBe(esperado));

  it('não inventa quando o dado não prova', () => {
    // Regulamentar empatado: a casa pode ter contado a prorrogação.
    expect(liquida('Houston Texans - Resultado final')).toMatchObject({ resultId: null, reason: 'REGRA_NAO_SUPORTADA' });
    // Relacionado sem registrar nada não aparece no dado: pode nem ter entrado.
    expect(liquida('Dyami Brown menos de 19,5 - Jardas recebidas')).toMatchObject({ resultId: null, reason: 'DADO_INDISPONIVEL' });
    // Métrica que não fechou no coletor não vale zero.
    expect(liquida('Tucker Kraft mais de 0,5 - Field goals').resultId).toBeNull();
    expect(liquida('Tucker Kraft mais de 2,5 - Tackles').reason).toBe('MERCADO_NAO_RECONHECIDO');
    expect(liquida('Kyle Pitts mais de 5,5 - Jardas recebidas - 1º tempo').reason).toBe('MERCADO_NAO_RECONHECIDO');
    expect(liquida('Empate - Resultado final 1º quarto', { parts: undefined }).resultId).toBeNull();
  });

  it('nome de jogador que é também nome de time não vira o time', () => {
    const cowboys = { home: 'Dallas Cowboys', away: 'Philadelphia Eagles' };
    const ctx: SettlementContext = { ...base, playerStats: { complete: true, metrics: ['receptions'], items: [jogador('Dallas Goedert', 'played', 1), jogador('Dallas Goedert', 'receptions', 5)] } };
    expect(settleBet('Dallas Goedert mais de 4,5 - Recepções', cowboys, { home: 10, away: 3 }, 'finished', ctx).resultId).toBe(WON);
  });
});

describe('tênis', () => {
  // Pigato 2 x 1 Laboutkova: 4-6, 6-3, 6-4.
  const teams: Teams = { home: 'Lisa Pigato', away: 'Aneta Laboutkova' };
  const parts = [{ home: 4, away: 6 }, { home: 6, away: 3 }, { home: 6, away: 4 }];
  const liquida = (market: string, ctx: Partial<SettlementContext> = {}, score: FinalScore | null = { home: 2, away: 1 }) =>
    settleBet(market, teams, score, 'finished', { sport: 'tennis', scoreScope: 'FULL_GAME', parts, ...ctx });

  it.each([
    ['Lisa Pigato - Vencedor (sem empate)', WON],
    ['Lisa Pigato - Vencedor (sem empate) - 1º set', LOST],
    ['Lisa Pigato 2 x 1 Aneta Laboutkova - Placar em sets', WON],
    ['Aneta Laboutkova 2-1 - Placar em sets', LOST],
    ['Mais de 2,5 - Total de sets do jogo', WON],
    ['Lisa Pigato (-1,5) - Handicap de sets', LOST],
    ['Laboutkova, Aneta +4.5 - Handicap', WON],
    ['Lisa Pigato (-2,5) - Handicap de games', WON],
    ['Aneta Laboutkova (-1,5) - Handicap de games - 1º set', WON],
    ['Mais de 29,5 - Total de games do jogo', LOST],
    ['Mais de 8,5 - Total de games do jogo - 1º set', WON],
    ['Lisa Pigato mais de 11,5 - Total de games do time', WON],
    ['Sim - Ambos os jogadores ganham um set', WON],
  ])('%s', (market, esperado) => expect(liquida(market).resultId).toBe(esperado));

  it('deixa pra conferência o que depende da regra da casa', () => {
    expect(liquida('Lisa Pigato - Vencedor', { interrupted: true, scoreScope: 'UNKNOWN' }, null)).toMatchObject({ resultId: null, reason: 'REGRA_NAO_SUPORTADA' });
    const superTie = [{ home: 4, away: 6 }, { home: 6, away: 3 }, { home: 10, away: 8 }];
    expect(liquida('Mais de 20,5 - Total de games do jogo', { parts: superTie }).resultId).toBeNull();
    expect(liquida('Lisa Pigato -1.5 - Handicap').reason).toBe('MERCADO_NAO_RECONHECIDO'); // sets ou games?
    expect(liquida('Mais de 8,5 - Total de games do jogo - 4º set').resultId).toBeNull();
  });
});

describe('e-sports', () => {
  // MOUZ NXT 1 x 2 Fire Flux: 3-13, 13-4, 7-13.
  const teams: Teams = { home: 'MOUZ NXT', away: 'Fire Flux Esports' };
  const ctx: SettlementContext = {
    sport: 'esports', scoreScope: 'FULL_GAME',
    parts: [{ home: 0, away: 1 }, { home: 1, away: 0 }, { home: 0, away: 1 }],
    rounds: [{ home: 3, away: 13 }, { home: 13, away: 4 }, { home: 7, away: 13 }],
  };
  const liquida = (market: string, extra: Partial<SettlementContext> = {}) =>
    settleBet(market, teams, { home: 1, away: 2 }, 'finished', { ...ctx, ...extra });

  it.each([
    ['Fire Flux - Vencedor (sem empate)', WON],
    ['MOUZ NXT - Vencedor (sem empate) - mapa 2', WON],
    ['MOUZ NXT (+1,5) - Handicap de mapas', WON],
    ['Menos de 2,5 - Total de mapas do jogo', LOST],
    ['Ímpar - Mapas par ou ímpar', WON],
    ['Fire Flux (-2,5) - Handicap de rounds - mapa 1', WON],
    ['MOUZ NXT mais de 10,5 - Total de rounds do time - mapa 1', LOST],
  ])('%s', (market, esperado) => expect(liquida(market).resultId).toBe(esperado));

  it('sem rounds (Dota, LoL) não lê mercado de rounds', () => {
    expect(liquida('Fire Flux (-2,5) - Handicap de rounds - mapa 1', { rounds: undefined }).resultId).toBeNull();
    expect(liquida('Primeiro Mapa - Vencedor do Pistol primeiro Round - Fire Flux').reason).toBe('MERCADO_NAO_RECONHECIDO');
  });
});

describe('lutas', () => {
  const teams: Teams = { home: 'Alex Pereira', away: 'Sergei Pavlovich' };
  const liquida = (market: string, fight?: SettlementContext['fight'], score: FinalScore | null = { home: 1, away: 0 }) =>
    settleBet(market, teams, score, 'finished', { sport: 'mma', scoreScope: score ? 'FULL_GAME' : 'UNKNOWN', fight });

  it('vencedor e total de rounds', () => {
    const ko2 = { round: 2, decision: false };
    expect(liquida('Alex Pereira - Vencedor (sem empate)', ko2).resultId).toBe(WON);
    expect(liquida('Pavlovich, Sergei - Vencedor', ko2).resultId).toBe(LOST);
    expect(liquida('Menos de 2,5 - Total de rounds do jogo', ko2).resultId).toBe(WON);
    expect(liquida('Mais de 0,5 - Total de rounds do jogo', ko2).resultId).toBe(WON);
    expect(liquida('Mais de 2,5 - Total de rounds do jogo', { round: 3, decision: true }).resultId).toBe(WON);
  });

  it('acabou no round da linha, empate ou sem resultado: conferência', () => {
    expect(liquida('Mais de 1,5 - Total de rounds do jogo', { round: 2, decision: false }).resultId).toBeNull();
    expect(liquida('Alex Pereira - Vencedor (sem empate)', undefined, null).resultId).toBeNull();
  });
});

describe('decodeFacts dos esportes novos', () => {
  it('aceita jardas negativas, mas não contagem negativa', () => {
    const item = (metric: string, value: number) => ({ scope: 'FULL_GAME', name: 'X', participantId: '1', played: true, metric, value });
    const com = (...items: unknown[]) => decodeFacts({ playerStats: { complete: true, metrics: ['rushingYards'], items } }).playerStats;
    expect(com(item('rushingYards', -6), item('longestRush', -1))?.metrics).toEqual(['rushingYards']);
    expect(com(item('receptions', -1))).toBeUndefined();
  });

  it('ignora trecho ou luta malformados', () => {
    expect(decodeFacts({ parts: [{ home: 6, away: null }], rounds: [], fight: { round: 0, decision: true }, interrupted: 'sim' })).toEqual({});
  });
});
