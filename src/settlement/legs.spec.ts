import { settleBet } from './settle';
import { settleMultiEvent } from './multi-event';
import { SettlementContext } from './settlement.types';

const TIMES = { home: 'Flamengo', away: 'Palmeiras' };
const FUTEBOL: SettlementContext = {
  sport: 'football',
  scoreScope: 'REGULATION',
  cardCounting: 'RED_COUNTS_TWO',
  teamStats: [
    { scope: 'REGULATION', metric: 'cardPoints', home: 3, away: 2 },
    { scope: 'REGULATION', metric: 'yellowCards', home: 1, away: 2 },
    { scope: 'REGULATION', metric: 'corners', home: 7, away: 6 },
  ],
};
const legs = (market: string, home = 2, away = 1, ctx = FUTEBOL) => settleBet(market, TIMES, { home, away }, 'finished', ctx).legs!;

describe('seleções pra Conferência desenhar', () => {
  it('contagem leva valor, linha e os vermelhos', () => {
    expect(legs('Mais de 3.5 - Total de cartões')[0]).toMatchObject({
      outcome: 'WON',
      title: 'Mais de 3,5 cartões',
      visual: { kind: 'count', unit: 'cards', value: 5, line: 3.5, operator: 'OVER', who: null, reds: 1 },
    });
  });

  it('múltipla devolve cada perna com o próprio resultado', () => {
    const r = legs('Flamengo - Resultado final / Mais de 4.5 - Total de gols / Mais de 9.5 - Escanteios');
    expect(r.map((l) => [l.title, l.outcome])).toEqual([
      ['Flamengo vence', 'WON'],
      ['Mais de 4,5 gols', 'LOST'],
      ['Mais de 9,5 escanteios', 'WON'],
    ]);
    expect(r[0].visual).toMatchObject({ kind: 'score', homeScore: 2, awayScore: 1 });
  });

  it('dado ausente fica sem desenho, nunca zero', () => {
    const semDado = legs('Mais de 9.5 - Escanteios', 2, 1, { ...FUTEBOL, teamStats: undefined });
    expect(semDado[0]).toMatchObject({ outcome: 'UNKNOWN', visual: null });
  });

  it('5º set do vôlei vira contagem de sets', () => {
    const r = settleBet('Haverá o 5º set: Não - Haverá o set', TIMES, { home: 2, away: 3 }, 'finished', { sport: 'volleyball', scoreScope: 'FULL_GAME' });
    expect(r.legs![0]).toMatchObject({ outcome: 'LOST', visual: { kind: 'count', unit: 'sets', value: 5, line: 4.5, operator: 'UNDER' } });
  });

  it('duplo-duplo do basquete leva as medidas do jogador', () => {
    const stat = (metric: string, value: number) => ({ scope: 'FULL_GAME' as const, name: 'Josh Hart', participantId: '1', played: true, metric, value });
    const r = settleBet('Josh Hart mais de 0,5 - Duplo-duplo', { home: 'Cavaliers', away: 'Knicks' }, { home: 107, away: 100 }, 'finished', {
      sport: 'basketball',
      scoreScope: 'FULL_GAME',
      playerStats: { complete: true, items: [stat('points', 12), stat('rebounds', 8), stat('assists', 3), stat('steals', 1), stat('blocks', 0)] },
    });
    expect(r.legs![0]).toMatchObject({ outcome: 'LOST', visual: { kind: 'double', who: 'Josh Hart' } });
  });

  it('jogos diferentes: cada seleção diz o jogo', () => {
    const leg = (position: number, home: string, away: string, h: number, a: number) => ({
      position, teams: { home, away }, score: { home: h, away: a }, eventStatus: 'finished', context: FUTEBOL,
    });
    const r = settleMultiEvent('Flamengo x Vasco / Santos x Grêmio', 'Flamengo - Resultado final / Santos - Resultado final', [
      leg(0, 'Flamengo', 'Vasco', 2, 0),
      leg(1, 'Santos', 'Grêmio', 0, 1),
    ]);
    expect(r.legs!.map((l) => [l.game, l.outcome])).toEqual([
      ['Flamengo x Vasco', 'WON'],
      ['Santos x Grêmio', 'LOST'],
    ]);
  });
});
