import {
  matchEvent,
  semAdiadosRemarcados,
  paresDeBusca,
  type CandidateEvent,
} from './event-matching';

// Só as travas contra casar a aposta com o jogo errado: data errada no
// dashboard e liquidação contra o placar de outro jogo.
const evento = (
  externalId: string,
  homeName: string,
  awayName: string,
  startAt: string,
  extra: Partial<CandidateEvent> = {},
): CandidateEvent => ({
  externalId,
  provider: 'sofascore',
  startAt: new Date(startAt),
  sport: 'Football',
  homeName,
  homeShort: null,
  homeCode: null,
  awayName,
  awayShort: null,
  awayCode: null,
  ...extra,
});

const CANDIDATOS: CandidateEvent[] = [
  evento('1', 'Manchester City', 'Arsenal', '2026-09-13T14:00:00Z', {
    homeShort: 'Man City',
    homeCode: 'MCI',
  }),
  evento('3', 'Botafogo-PB', 'Botafogo-SP', '2026-09-15T19:00:00Z'),
  evento('4', 'Botafogo', 'Fluminense', '2026-09-16T19:00:00Z'),
  evento('12', 'Atlanta Hawks', 'Boston Celtics', '2026-09-14T23:00:00Z', {
    sport: 'Basketball',
    awayShort: 'Celtics',
  }),
  evento('13', 'Atlanta United', 'Inter Miami', '2026-09-14T20:00:00Z'),
];

describe('matchEvent', () => {
  it('casa pelo nome e pelo apelido do provider', () => {
    expect(matchEvent('Man City vs Arsenal', '', CANDIDATOS)?.externalId).toBe(
      '1',
    );
  });

  it('o adversário separa homônimos', () => {
    expect(
      matchEvent('Botafogo x Fluminense', '', CANDIDATOS)?.externalId,
    ).toBe('4');
    expect(
      matchEvent('Botafogo-PB x Botafogo-SP', '', CANDIDATOS)?.externalId,
    ).toBe('3');
  });

  it('não casa com um lado só, nem com dois confrontos empatados', () => {
    expect(
      matchEvent('Manchester City x Fluminense', '', CANDIDATOS),
    ).toBeNull();
    const homonimos = [
      evento('a', 'Santos', 'Botafogo-PB', '2026-09-16T22:00:00Z'),
      evento('b', 'Santos', 'Botafogo-SP', '2026-09-17T22:00:00Z'),
    ];
    expect(matchEvent('Santos x Botafogo', '', homonimos)).toBeNull();
  });

  it('não cruza esportes', () => {
    expect(
      matchEvent('Atlanta x Boston Celtics', '', CANDIDATOS, 'Futebol'),
    ).toBeNull();
  });

  it('feminino só casa com feminino', () => {
    const cands = [
      evento('m', 'FC Barcelona', 'RCD Espanyol', '2026-12-06T20:00:00Z'),
      evento('f', 'FC Barcelona (F)', 'RCD Espanyol (F)', '2026-12-06T12:00:00Z'),
    ];
    expect(matchEvent('Barcelona (F) x Espanyol (F)', '', cands, 'Futebol')?.externalId).toBe('f');
    expect(matchEvent('Barcelona x Espanyol', '', cands, 'Futebol')?.externalId).toBe('m');
  });

  it('time de base não disputa com o principal no mesmo dia', () => {
    const cands = [
      evento('p', 'FC Bayern München', 'SK Slavia Praha', '2026-12-08T20:00:00Z'),
      evento('y', 'FC Bayern München U19', 'Slavia Praha U19', '2026-12-08T15:00:00Z'),
      evento('o', 'Osasuna B', 'Terrassa FC', '2026-12-06T15:00:00Z'),
    ];
    expect(matchEvent('Bayern München x Slavia Praha', '', cands, 'Futebol')?.externalId).toBe('p');
    expect(matchEvent('Bayern U19 x Slavia U19', '', cands, 'Futebol')?.externalId).toBe('y');
    expect(matchEvent('Osasuna II x Terrassa FC', '', cands, 'Futebol')?.externalId).toBe('o');
  });

  it('múltipla com apelido abreviado do canal', () => {
    const cands = [
      evento('g', 'Bayer 04 Leverkusen', "Borussia M'gladbach", '2026-12-05T17:30:00Z'),
      evento('m', 'AS Monaco', 'Angers SCO', '2026-12-05T20:00:00Z'),
    ];
    expect(
      matchEvent('Bayer Leverkusen x B. Monchengladbach / Monaco x Angers', '', cands, 'Futebol')
        ?.externalId,
    ).toBe('g');
  });

  it('vôlei e hóquei casam só no próprio esporte (nomes reais do SofaScore)', () => {
    const multi = [
      evento('f', 'Galatasaray', 'Panathinaikos', '2026-12-08T17:00:00Z'),
      evento('v', 'Galatasaray', 'Panathinaikos', '2026-12-08T15:00:00Z', {
        sport: 'Volleyball',
      }),
      evento('h', 'BYD Energie Karlovy Vary', 'HC Vítkovice Ridera', '2026-12-08T16:00:00Z', {
        sport: 'Hockey',
      }),
    ];
    expect(
      matchEvent('Galatasaray Istanbul x Panathinaikos', '', multi, 'Vôlei')?.externalId,
    ).toBe('v');
    expect(
      matchEvent('Energie Karlovy Vary x HC Vitkovice', '', multi, 'Hóquei')?.externalId,
    ).toBe('h');
    expect(
      matchEvent('Energie Karlovy Vary x HC Vitkovice', '', multi, 'Hóquei no gelo')?.externalId,
    ).toBe('h');
    expect(
      matchEvent('Galatasaray x Panathinaikos', '', multi, 'Handebol'),
    ).toBeNull();
  });
});

describe('paresDeBusca', () => {
  it('um par por confronto: inicio das palavras de cada lado, sem acento', () => {
    const pares = paresDeBusca([
      { game: 'Bayern München x Slavia Praha / AS Roma x Sporting CP', market: '' },
      { game: 'Bayern München x Slavia Praha', market: '' },
      { game: null },
    ]);
    expect(pares).toEqual([
      [['bay', 'mun'], ['sla', 'pra']],
      [['rom'], ['spo']],
    ]);
  });
});

describe('semAdiadosRemarcados', () => {
  const ev = (
    externalId: string,
    status: string,
    away = 'Humble Lions FC',
  ) => ({
    externalId,
    provider: 'sofascore',
    startAt: new Date('2026-12-07T16:05:00Z'),
    sport: 'Football',
    homeName: 'Molynes United FC',
    homeShort: null,
    homeCode: null,
    awayName: away,
    awayShort: null,
    awayCode: null,
    status,
  });

  it('tira o adiado quando o confronto foi remarcado', () => {
    const r = semAdiadosRemarcados([ev('1', 'postponed'), ev('2', 'finished')]);
    expect(r.map((e) => e.externalId)).toEqual(['2']);
  });

  it('mantem o adiado sem remarcacao', () => {
    const r = semAdiadosRemarcados([
      ev('1', 'postponed'),
      ev('3', 'notstarted', 'Outro'),
    ]);
    expect(r.map((e) => e.externalId)).toEqual(['1', '3']);
  });
});
