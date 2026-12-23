import {
  dataDoJogoNaTip,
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

  it('e-sports, tênis e lutas casam com o nome de esporte do provider', () => {
    const multi = [
      evento('cs', 'BBL', '9INE', '2026-12-16T19:00:00Z', { sport: 'E-sports' }),
      evento('tn', 'Lisa Pigato', 'Aneta Laboutkova', '2026-12-14T16:00:00Z', { sport: 'Tennis' }),
      evento('bx', 'Tyson Fury', 'Anthony Joshua', '2026-12-12T22:00:00Z', { sport: 'Mixed Martial Arts' }),
    ];
    expect(matchEvent('9INE x BBL', '', multi, 'E-sports')?.externalId).toBe('cs');
    expect(matchEvent('9INE x BBL', '', multi, 'Counter-strike')?.externalId).toBe('cs');
    expect(matchEvent('Lisa Pigato x Aneta Laboutkova', '', multi, 'Tênis')?.externalId).toBe('tn');
    expect(matchEvent('Anthony Joshua x Tyson Fury', '', multi, 'Boxe')?.externalId).toBe('bx');
    expect(matchEvent('9INE x BBL', '', multi, 'Tênis')).toBeNull();
  });

  it('mesmos times em outro dia e outra cidade: vale a data da tip', () => {
    const nba = { sport: 'Basketball' };
    const cands = [
      evento('casa', 'Philadelphia 76ers', 'Orlando Magic', '2026-12-13T00:30:00Z', nba),
      evento('volta', 'Orlando Magic', 'Philadelphia 76ers', '2026-12-15T00:00:00Z', nba),
      evento('c1', 'Boston Celtics', 'Washington Wizards', '2026-12-15T00:30:00Z', nba),
      evento('c2', 'Boston Celtics', 'Washington Wizards', '2026-12-17T00:00:00Z', nba),
    ];
    const casa = (game: string, hora: string, tip?: string) =>
      matchEvent(game, '', cands, 'Basquete', undefined, { hora: new Date(hora), jogo: dataDoJogoNaTip(tip) })?.externalId;
    // A tela de Tips traz os jogos dos ultimos 5 dias junto.
    expect(casa('Boston Celtics x Washington Wizards', '2026-12-16T14:23:00Z', '📆 16/12/2026 21h10')).toBe('c2');
    expect(casa('Boston Celtics x Washington Wizards', '2026-12-14T13:08:00Z', '📆 14/12/2026 21h30')).toBe('c1');
    // Mando escrito ao contrario: a data vence o mando.
    expect(casa('Philadelphia 76ers x Orlando Magic', '2026-12-14T16:00:00Z', '📆 14/12/2026 21h10')).toBe('volta');
    // Sem data na tip: o jogo que ja' acabou sai, mesmo com o mando igual ao texto.
    expect(casa('Philadelphia 76ers x Orlando Magic', '2026-12-13T20:00:00Z')).toBe('volta');
    expect(casa('Boston Celtics x Washington Wizards', '2026-12-16T15:50:00Z', '🏆 NBA')).toBe('c2');
  });

  it('data da tip: só a da própria mensagem, em horário de Brasília', () => {
    expect(dataDoJogoNaTip('🆚 A x B\n📆 16/12/2026 21h10\n🏆 NBA')?.toISOString()).toBe('2026-12-17T00:10:00.000Z');
    expect(dataDoJogoNaTip('🆚 A x B\n📌 RESPONDENDO A:\n📆 14/12/2026 21h10')).toBeNull();
    expect(dataDoJogoNaTip('📆 \n🏆 NBA')).toBeNull();
    expect(dataDoJogoNaTip(null)).toBeNull();
  });

  it('confronto repetido em dias seguidos: vale a hora da aposta', () => {
    const cands = [
      evento('1', 'Alvark Tokyo', 'Levanga Hokkaido', '2026-12-12T08:05:00Z', { sport: 'Basketball' }),
      evento('2', 'Alvark Tokyo', 'Levanga Hokkaido', '2026-12-13T06:05:00Z', { sport: 'Basketball' }),
    ];
    const casa = (hora: string) =>
      matchEvent('Alvark Tokyo x Levanga Hokkaido', '', cands, 'Basquete', undefined, { hora: new Date(hora) })?.externalId;
    expect(casa('2026-12-12T02:00:00Z')).toBe('1');
    expect(casa('2026-12-12T09:00:00Z')).toBe('1'); // ao vivo
    expect(casa('2026-12-13T02:00:00Z')).toBe('2');
    expect(casa('2026-12-14T02:00:00Z')).toBe('2'); // os dois passaram: o mais recente
  });

  it('apelidos das tips que não casaram em dez/2026', () => {
    const cands = [
      evento('k', '1. FSV Mainz 05', '1. FC Köln', '2026-12-19T14:30:00Z'),
      evento('q', 'Qarabağ FK', 'Kəpəz PFK', '2026-12-17T14:30:00Z'),
      evento('l', 'OL Lyonnes (F)', 'BK Häcken FF (F)', '2026-12-16T20:00:00Z'),
      evento('m', 'Olympique Lyonnais', 'Olympique de Marseille', '2026-12-13T19:45:00Z'),
      evento('e', 'Beşiktaş JK', 'EA7 Emporio Armani Milano', '2026-12-16T17:00:00Z', { sport: 'Basketball' }),
    ];
    const casa = (jogo: string, esporte = 'Futebol') => matchEvent(jogo, '', cands, esporte)?.externalId;
    expect(casa('Mainz 05 x Cologne')).toBe('k');
    expect(casa('Qarabag x Kapaz')).toBe('q');
    expect(casa('Lyon (F) x Hacken (F)')).toBe('l');
    expect(casa('Lyon x Marseille')).toBe('m'); // o apelido feminino não vaza pro masculino
    expect(casa('Besiktas x Olímpia Milano', 'Basquete')).toBe('e');
  });
});

describe('"Bilbao" sozinho', () => {
  const jogos = [
    evento('20', 'Athletic Club', 'Real Betis', '2026-12-21T20:00:00Z'),
    evento('21', 'Surne Bilbao Basket', 'Real Betis Baloncesto', '2026-12-21T18:00:00Z', { sport: 'Basketball', homeShort: 'Bilbao Basket' }),
  ];

  it('e o Athletic no futebol e o Bilbao Basket no basquete', () => {
    expect(matchEvent('Bilbao x Betis', '', jogos, 'Futebol')?.externalId).toBe('20');
    expect(matchEvent('Betis x Bilbao', '', jogos, 'Futebol')?.externalId).toBe('20');
    expect(matchEvent('Bilbao x Betis', '', jogos, 'Basquete')?.externalId).toBe('21');
  });

  it('a busca no banco traz os dois nomes', () => {
    expect(paresDeBusca([{ game: 'Bilbao x Betis' }])).toEqual([[['bil', 'ath'], ['bet']]]);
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
