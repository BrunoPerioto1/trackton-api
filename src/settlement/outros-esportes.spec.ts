import { ResultIdEnum } from '../bet/dto/result-id.enum';
import { settleBet } from './settle';
import { EventLeg, settleMultiEvent } from './multi-event';
import { FinalScore, SettlementContext, Teams } from './settlement.types';

// Mercados reais que ficavam "Na mão" com ESPORTE_FORA_ESCOPO (2026-12-10..12).
// O coletor grava hóquei e handebol com o placar do jogo inteiro (prorrogação
// e, no hóquei, +1 pro vencedor dos pênaltis) e o regulamentar em `regulation`;
// vôlei com os sets vencidos.
const liquida = (market: string, teams: Teams, score: FinalScore | null, ctx: SettlementContext, status = 'finished') =>
  settleBet(market, teams, score, status, ctx);

describe('hóquei no gelo', () => {
  const TIMES = { home: 'San Jose Sharks', away: 'Los Angeles Kings' };
  // 2x2 no regulamentar, Sharks fazem o gol da prorrogação: 3x2.
  const ctx = (over: Partial<SettlementContext> = {}): SettlementContext => ({
    sport: 'hockey', scoreScope: 'FULL_GAME', regulation: { home: 2, away: 2 }, overtime: true, ...over,
  });
  const hoquei = (market: string, c = ctx(), score: FinalScore | null = { home: 3, away: 2 }) => liquida(market, TIMES, score, c);

  it.each([
    ['San Jose Sharks menos de 3,5 - Total de gols do time (c/ prorrog.)', ResultIdEnum.WON], // 3
    ['San Jose Sharks menos de 2,5 - Total de gols do time (c/ prorrog.)', ResultIdEnum.LOST], // o gol da prorrogação conta
    ['Los Angeles Kings mais de 1,5 - Total de gols do time (c/ prorrog.)', ResultIdEnum.WON],
    ['Mais de 4,5 - Total de gols (c/ prorrog.)', ResultIdEnum.WON], // 5
    ['Mais de 4,5 - Total de gols do jogo', ResultIdEnum.LOST], // sem marca: só os 60 minutos (4)
    ['San Jose Sharks menos de 2,5 - Total de gols do time', ResultIdEnum.WON], // 2 no regulamentar
    ['Total de gols (incluindo prorrogação) - Menos de 5,5', ResultIdEnum.WON],
    ['Mais de 4 - Total de gols', ResultIdEnum.CANCELED], // exatamente a linha
  ])('%s', (market, result) => {
    expect(hoquei(market).resultId).toBe(result);
  });

  it('sem dado não decide: placar não verificado, jogo não encerrado, sem regulamentar', () => {
    const m = 'San Jose Sharks menos de 3,5 - Total de gols do time (c/ prorrog.)';
    expect(hoquei(m, ctx({ scoreScope: 'UNKNOWN' }), null)).toMatchObject({ resultId: null, reason: 'DADO_INDISPONIVEL' });
    expect(liquida(m, TIMES, null, ctx(), 'inprogress')).toMatchObject({ resultId: null, reason: 'JOGO_NAO_FINALIZADO' });
    expect(hoquei('Mais de 4,5 - Total de gols', ctx({ regulation: undefined })).resultId).toBeNull();
  });

  it('período e mercado desconhecido não viram chute', () => {
    expect(hoquei('Mais de 1,5 - Total de gols 1º período')).toMatchObject({ resultId: null, reason: 'MERCADO_NAO_RECONHECIDO' });
    expect(hoquei('San Jose Sharks - Vencedor')).toMatchObject({ resultId: null, reason: 'MERCADO_NAO_RECONHECIDO' });
  });

  it('esporte com o nome do provider também entra', () => {
    expect(hoquei('Mais de 4,5 - Total de gols (c/ prorrog.)', ctx({ sport: 'Ice Hockey' })).resultId).toBe(ResultIdEnum.WON);
  });
});

describe('handebol', () => {
  const TIMES = { home: 'Skkp Hanball Brno', away: 'HCB Karvina' };
  const ctx = (over: Partial<SettlementContext> = {}): SettlementContext => ({
    sport: 'handball', scoreScope: 'FULL_GAME', regulation: { home: 30, away: 29 }, overtime: false, ...over,
  });
  const handebol = (market: string, c = ctx(), score: FinalScore = { home: 30, away: 29 }) => liquida(market, TIMES, score, c);

  it.each([
    ['Menos de 61,5 - Total de gols do jogo', ResultIdEnum.WON], // 59
    ['Mais de 61,5 - Total de gols do jogo', ResultIdEnum.LOST],
    ['HCB Karvina mais de 28,5 - Total de gols do time', ResultIdEnum.WON],
    ['Skkp Hanball Brno menos de 29,5 - Total de gols do time', ResultIdEnum.LOST],
  ])('%s', (market, result) => {
    expect(handebol(market).resultId).toBe(result);
  });

  it('decisão por pênaltis não entra no "c/ prorrog." do handebol', () => {
    const c = ctx({ regulation: { home: 30, away: 30 }, overtime: true, shootout: true });
    expect(handebol('Menos de 61,5 - Total de gols do jogo', c, { home: 35, away: 35 }).resultId).toBe(ResultIdEnum.WON);
    expect(handebol('Menos de 71,5 - Total de gols (c/ prorrog.)', c, { home: 35, away: 35 })).toMatchObject({ resultId: null, reason: 'REGRA_NAO_SUPORTADA' });
  });
});

describe('vôlei', () => {
  // O provider grava time feminino sem o "(F)" do canal.
  const TIMES = { home: 'Al Ahly', away: 'Zhetysu' };
  const ctx: SettlementContext = { sport: 'volleyball', scoreScope: 'FULL_GAME' };
  const volei = (market: string, sets: FinalScore, teams: Teams = TIMES) => liquida(market, teams, sets, ctx);

  it.each([
    [{ home: 3, away: 1 }, ResultIdEnum.LOST],
    [{ home: 1, away: 3 }, ResultIdEnum.WON],
    [{ home: 2, away: 3 }, ResultIdEnum.LOST], // venceu por 1 set
    [{ home: 0, away: 3 }, ResultIdEnum.WON],
  ])('Zhetysu (F) (-1,5) - Handicap de sets com %o', (sets, result) => {
    expect(volei('Zhetysu (F) (-1,5) - Handicap de sets', sets).resultId).toBe(result);
  });

  it('nome com o "(F)" do texto da aposta, quando o cache não tem o jogo', () => {
    expect(volei('Zhetysu (F) (-1,5) - Handicap de sets', { home: 1, away: 3 }, { home: 'Al Ahly (F)', away: 'Zhetysu (F)' }).resultId).toBe(ResultIdEnum.WON);
  });

  it.each([
    ['Al Ahly (F) +1,5 - Handicap de sets', ResultIdEnum.WON],
    ['Al Ahly (F) - Vencedor', ResultIdEnum.LOST],
    ['Zhetysu (F) - Vencedor da partida', ResultIdEnum.WON],
    ['Zhetysu (F) - Vencedor (sem empate)', ResultIdEnum.WON],
    ['Mais de 3,5 - Total de sets', ResultIdEnum.WON],
    ['Menos de 4,5 - Total de sets do jogo', ResultIdEnum.LOST],
    ['Menos de 4,5 - Total de sets', ResultIdEnum.LOST], // 5 sets
  ])('%s (2x3)', (market, result) => {
    expect(volei(market, { home: 2, away: 3 }).resultId).toBe(result);
  });

  it.each([
    ['Haverá o 5º set: Não - Haverá o set', 2, 3, ResultIdEnum.LOST], // aposta #13308
    ['Haverá o 5º set: Não - jogo_tem_set', 1, 3, ResultIdEnum.WON],
    ['Haverá o 5º set: Sim - Haverá o set', 3, 2, ResultIdEnum.WON],
    ['Haverá o 4º set: Não - Haverá o set', 3, 0, ResultIdEnum.WON],
    ['Haverá o 4º set: Não - Haverá o set', 3, 1, ResultIdEnum.LOST],
    ['Haverá o 4º set: Sim - Haverá o set', 2, 3, ResultIdEnum.WON],
    ['Exatamente 3 sets - Total exato de sets', 3, 0, ResultIdEnum.WON],
    ['Exatamente 3 sets - Total exato de sets', 3, 1, ResultIdEnum.LOST],
    ['3 - Sets exatos', 0, 3, ResultIdEnum.WON],
    ['Al Ahly (F) 0 x 3 Zhetysu (F) - Placar em sets', 0, 3, ResultIdEnum.WON],
    ['Al Ahly (F) 0 x 3 Zhetysu (F) - Placar em sets', 3, 0, ResultIdEnum.LOST],
    ['Zhetysu (F) 3 x 0 Al Ahly (F) - Placar em sets', 0, 3, ResultIdEnum.WON], // ordem trocada
  ])('%s (%ix%i)', (market, home, away, result) => {
    expect(volei(market, { home, away }).resultId).toBe(result);
  });

  it.each(['Haverá o 5º set - Haverá o set', 'Haverá o 6º set: Não - Haverá o set', 'Exatamente 3 sets - Total de sets', 'Al Ahly (F) 0 x 3 Outro Time - Placar em sets'])('%s não é lido', (market) => {
    expect(volei(market, { home: 3, away: 0 }).resultId).toBeNull();
  });

  it('placar de sets impossível ou não verificado não decide', () => {
    expect(volei('Zhetysu (F) (-1,5) - Handicap de sets', { home: 2, away: 2 }).resultId).toBeNull();
    expect(settleBet('Zhetysu (F) (-1,5) - Handicap de sets', TIMES, null, 'finished', { ...ctx, scoreScope: 'UNKNOWN' }).resultId).toBeNull();
  });
});

describe('perna de outro esporte na múltipla', () => {
  const legs: EventLeg[] = [
    { position: 0, teams: { home: 'San Jose Sharks', away: 'Los Angeles Kings' }, score: { home: 3, away: 2 }, eventStatus: 'finished',
      context: { sport: 'hockey', scoreScope: 'FULL_GAME', regulation: { home: 2, away: 2 }, overtime: true } },
    { position: 1, teams: { home: 'Al Ahly', away: 'Zhetysu' }, score: { home: 1, away: 3 }, eventStatus: 'finished',
      context: { sport: 'volleyball', scoreScope: 'FULL_GAME' } },
  ];
  const jogo = 'San Jose Sharks x Los Angeles Kings / Al Ahly (F) x Zhetysu (F)';

  it('cada perna liquida pelo placar do próprio jogo', () => {
    const r = settleMultiEvent(jogo, 'San Jose Sharks menos de 3,5 - Total de gols do time (c/ prorrog.) / Zhetysu (F) (-1,5) - Handicap de sets', legs);
    expect(r.resultId).toBe(ResultIdEnum.WON);
  });

  it('o "(c/ prorrog.)" no fim da perna não é tirado como se fosse o jogo', () => {
    // 2 no regulamentar, 3 com a prorrogação.
    const r = settleMultiEvent(jogo, 'San Jose Sharks menos de 2,5 - Total de gols do time (c/ prorrog.) / Zhetysu (F) (-1,5) - Handicap de sets', legs);
    expect(r.resultId).toBe(ResultIdEnum.LOST);
  });
});

// Placar e nomes reais do SofaScore, conferidos em 2026-12-12, com o que o
// coletor grava para cada jogo (ver HockeyHandballVolleyballTests no coletor).
describe('os quatro mercados que estavam na mão', () => {
  const sharks = { home: 'San Jose Sharks', away: 'Los Angeles Kings' };
  const hoquei: SettlementContext = { sport: 'Hockey', scoreScope: 'FULL_GAME', regulation: { home: 5, away: 2 }, overtime: false, shootout: false };
  it.each([
    ['San Jose Sharks menos de 3,5 - Total de gols do time (c/ prorrog.)', ResultIdEnum.LOST],
    ['San Jose Sharks menos de 2,5 - Total de gols do time (c/ prorrog.)', ResultIdEnum.LOST],
  ])('%s (Sharks 5x2 Kings, 2026-12-11)', (market, result) => {
    expect(settleBet(market, sharks, { home: 5, away: 2 }, 'finished', hoquei)).toMatchObject({ resultId: result, explanation: 'San Jose Sharks fez 5: San Jose Sharks 5 x 2 Los Angeles Kings' });
  });

  it('Menos de 61,5 - Total de gols do jogo (SKKP Handball Brno 28x30 HCB Karviná)', () => {
    const r = settleBet('Menos de 61,5 - Total de gols do jogo', { home: 'SKKP Handball Brno', away: 'HCB Karviná' }, { home: 28, away: 30 }, 'finished',
      { sport: 'Handball', scoreScope: 'FULL_GAME', regulation: { home: 28, away: 30 }, overtime: false, shootout: false });
    expect(r).toMatchObject({ resultId: ResultIdEnum.WON, explanation: '58 gols: SKKP Handball Brno 28 x 30 HCB Karviná no tempo regulamentar' });
  });

  it('Zhetysu (F) (-1,5) - Handicap de sets (Al Ahly 1x3 VC Zhetysu)', () => {
    const r = settleBet('Zhetysu (F) (-1,5) - Handicap de sets', { home: 'Al Ahly', away: 'VC Zhetysu' }, { home: 1, away: 3 }, 'finished', { sport: 'Volleyball', scoreScope: 'FULL_GAME' });
    expect(r.resultId).toBe(ResultIdEnum.WON);
  });
});
