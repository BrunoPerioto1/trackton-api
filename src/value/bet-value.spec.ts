import { checkBetValue, type BetToCheck } from './bet-value';
import { removeMargin } from './odds-math';
import { groupMatches, type PinnacleEvent } from './pinnacle-price';
import { PinnoddsClient, pinnoddsSportId } from './pinnodds.client';
import { sourceFailureText, valueMessage } from './value-message.util';
import { isValueCaption } from './value-photo.service';

const jogo = (
  event_id: number,
  home: string,
  away: string,
  extra: Partial<PinnacleEvent> = {},
): PinnacleEvent => ({
  event_id,
  home,
  away,
  starts: '2026-12-20T16:30:00Z',
  periods: {
    num_0: {
      status: 'open',
      money_line: { home: 2.45, draw: 3.3, away: 2.9 },
      totals: {
        '2.5': { points: 2.5, over: 1.9, under: 1.98 },
        '2.25': { points: 2.25, over: 1.7, under: 2.2 },
      },
    },
  },
  ...extra,
});
// Quadro de escanteios e especiais vêm como linhas à parte, ligadas ao jogo.
const especial = (
  parent_id: number,
  special: string,
  opcoes: [string, number, number?][],
  campo = 'num_0',
): PinnacleEvent =>
  jogo(900, '-', '-', {
    parent_id,
    special,
    periods: {},
    special_markets: {
      [campo]: [
        {
          prices: opcoes.map(([name, price, points]) => ({
            name,
            price,
            points: points ?? null,
          })),
        },
      ],
    },
  });
const VENCE_E_AMBAS: [string, number][] = [
  ['Yes & Cremonese', 5.5],
  ['Yes & Draw', 4.4],
  ['Yes & Lazio', 5],
  ['No & Cremonese', 4.4],
  ['No & Draw', 8],
  ['No & Lazio', 3.6],
];
const eventos: PinnacleEvent[] = [
  jogo(1, 'Cremonese', 'Lazio'),
  jogo(2, 'Napoli', 'Torino'),
  jogo(4, 'West Bromwich Albion', 'Sheffield United'),
  jogo(3, 'Cremonese (Corners)', 'Lazio (Corners)', {
    parent_id: 1,
    periods: {
      num_0: {
        status: 'open',
        totals: { '9.5': { points: 9.5, over: 1.67, under: 2.21 } },
      },
    },
  }),
  especial(1, 'Both Teams To Score and Moneyline', VENCE_E_AMBAS),
  // "Ambas marcam" do jogo vem no money_line: home = sim.
  jogo(5, 'Cremonese', 'Lazio', {
    parent_id: 1,
    special: 'Both Teams To Score?',
    periods: {
      num_0: {
        status: 'open',
        money_line: { home: 1.96, away: 1.89, draw: null },
      },
    },
  }),
];
const quadro = groupMatches(eventos);
const nba = groupMatches([
  jogo(10, 'Minnesota Timberwolves', 'Los Angeles Lakers'),
  especial(10, "De'Aaron Fox Total Points", [
    ['Over', 1.909, 24.5],
    ['Under', 1.833, 24.5],
  ]),
  especial(10, 'Walker Kessler Total Pts & Rebs & Asts', [
    ['Over', 1.85, 25.5],
    ['Under', 1.9, 25.5],
  ]),
]);
const agora = new Date('2026-12-20T12:00:00Z');
const aposta = (extra: Partial<BetToCheck> = {}): BetToCheck => ({
  game: 'Cremonese x Lazio',
  sport: 'Futebol',
  market: 'Mais de 2.5 - Total de gols',
  odd: 2.1,
  ...extra,
});
const checa = (extra: Partial<BetToCheck> = {}) =>
  checkBetValue(aposta(extra), quadro, agora);

describe('checkBetValue', () => {
  it('acha o jogo e diz que vale', () => {
    const r = checa();
    if (!r.ok) throw new Error(r.reason);
    expect(r.matches.map((m) => m.event_id)).toEqual([1]);
    expect(r.value.ev).toBeGreaterThan(0.06);
    expect(r.canPush).toBe(false);
    const texto = valueMessage(aposta(), r, 10000);
    expect(texto).toContain('✅ Vale · EV +');
    expect(texto).toContain('20/12');
    expect(texto).toMatch(/🎯 R\$ \d+,\d{2} · \d,\d{2}% da banca/);
  });

  it('a stake desconta 2% da justa da Pinnacle, e o EV não', () => {
    const r = checa();
    if (!r.ok) throw new Error(r.reason);
    const limpa = { ...r, value: { fairOdd: 2, ev: 0.05, kelly: 0.0113636 } };
    const texto = valueMessage(aposta(), limpa, 1000);
    expect(texto).toContain('✅ Vale · EV +5,0%');
    expect(texto).toContain('🎯 R$ 6,68');
    expect(texto).toContain('já desconta 2% de erro');
  });

  it('vantagem menor que a folga sai no limite e sem stake', () => {
    const r = checa();
    if (!r.ok) throw new Error(r.reason);
    const bet = aposta({ odd: r.value.fairOdd * 1.01 });
    const texto = valueMessage(bet, checa(bet), 1000);
    expect(texto).toContain('🟡 No limite · EV +1,0%');
    expect(texto).toContain('Sem stake');
    expect(texto).not.toContain('🎯');
  });

  it('abaixo da justa não vale e não recomenda stake', () => {
    const r = checa({ odd: 1.85 });
    const texto = valueMessage(aposta({ odd: 1.85 }), r, 10000);
    expect(texto).toContain('❌ Não vale · EV -');
    expect(texto).not.toContain('🎯');
  });

  it('mando invertido no print continua no time certo', () => {
    const a = checa({ market: 'Lazio - Resultado final', odd: 3 });
    const b = checa({
      game: 'Lazio x Cremonese',
      market: 'Lazio - Resultado final',
      odd: 3,
    });
    if (!a.ok || !b.ok) throw new Error('sem cálculo');
    expect(b.value).toEqual(a.value);
  });

  it('linha de quarto avisa que pode devolver', () => {
    const r = checa({ market: 'Mais de 2.25 - Total de gols', odd: 1.9 });
    expect(r).toMatchObject({ ok: true, canPush: true });
    expect(valueMessage(aposta(), r, null)).toContain('pode devolver');
  });

  it.each([
    ['JOGO', { game: 'Santos x Bahia' }],
    [
      'COMBINADA',
      { market: 'Lazio - Resultado final / Mais de 3.5 - Total de cartões' },
    ],
    ['SEM_PRECO', { market: 'Mais de 4.5 - Total de gols' }],
    ['MERCADO', { market: 'Primeiro lateral do jogo' }],
  ])('%s: explica o motivo em vez de chutar', (reason, extra) => {
    const r = checa(extra);
    expect(r).toMatchObject({ ok: false, reason });
    expect(valueMessage(aposta(extra), r, 10000)).toContain('🤷');
  });

  const justa = (extra: Partial<BetToCheck>, board = quadro) => {
    const r = checkBetValue(aposta(extra), board, agora);
    if (!r.ok) throw new Error(r.reason);
    return 1 / r.value.fairOdd;
  };

  it('ambas marcam e escanteios saem do quadro próprio', () => {
    expect(justa({ market: 'Não - Ambas marcam' })).toBeCloseTo(
      removeMargin([1.96, 1.89])![1],
      10,
    );
    expect(
      justa({ market: 'Menos de 9.5 - Total de escanteios do jogo' }),
    ).toBeCloseTo(removeMargin([1.67, 2.21])![1], 10);
  });

  it('combinada do mesmo jogo usa o par pronto, não o produto', () => {
    expect(
      justa({ market: 'Lazio e não ambas marcam - Resultado e ambas marcam' }),
    ).toBeCloseTo(removeMargin(VENCE_E_AMBAS.map(([, o]) => o))![5], 10);
  });

  describe('combinada do mesmo jogo sem par pronto', () => {
    // Odds reais de Celta x Atlético em 20/12/2026.
    const celta = (max: number) =>
      groupMatches([
        jogo(20, 'Celta Vigo', 'Atletico Madrid', {
          periods: {
            num_0: {
              status: 'open',
              money_line: { home: 3.73, draw: 3.37, away: 2.14 },
              totals: {
                '2.5': { points: 2.5, over: 2.13, under: 1.787, max },
                '3.5': { points: 3.5, over: 3.74, under: 1.293, max },
              },
            },
          },
        }),
        jogo(21, 'Celta Vigo (Corners)', 'Atletico Madrid (Corners)', {
          parent_id: 20,
          periods: {
            num_0: {
              status: 'open',
              totals: { '7.5': { points: 7.5, over: 1.487, under: 2.55 } },
            },
          },
        }),
      ]);
    const vence = 'Atlético de Madrid - Resultado final';
    const menos = 'Menos de 3.5 - Total de gols';
    const bet = (market: string, odd = 4.2) =>
      aposta({ game: 'Celta vs. Atlético de Madrid', market, odd });
    const calcula = (market: string, odd?: number, max = 5000) =>
      checkBetValue(bet(market, odd), celta(max), agora);
    const tres = `${vence} / ${menos} / Mais de 7.5 - Total de escanteios`;

    it('estima a justa das três pernas e mostra a faixa', () => {
      const r = calcula(tres);
      if (!r.ok) throw new Error(r.reason);
      expect(r.estimated).toBe(true);
      expect(r.margin).toBeCloseTo(0.085, 10);
      // Multiplicar as pernas direto daria 4,48.
      expect(r.value.fairOdd).toBeGreaterThan(4.6);
      expect(r.value.fairOdd).toBeLessThan(4.75);
      const texto = valueMessage(bet(tres), r, 10000);
      expect(texto).toContain('❌ Não vale');
      expect(texto).toContain('justa entre');
    });

    it('perto da justa é inconclusivo e não recomenda stake', () => {
      for (const odd of [4.5, 4.9]) {
        const texto = valueMessage(bet(tres, odd), calcula(tres, odd), 10000);
        expect(texto).toContain('🟡 Inconclusivo');
        expect(texto).not.toContain('🎯');
      }
      const vale = valueMessage(bet(tres, 5.3), calcula(tres, 5.3), 10000);
      expect(vale).toContain('✅ Vale');
      expect(vale).toContain('🎯');
    });

    it('seleção repetida na leitura conta uma vez', () => {
      expect(calcula(`${vence} / ${tres}`)).toEqual(calcula(tres));
    });

    it('liga pequena tem margem maior e recusa linha alta', () => {
      expect(calcula(`${vence} / ${menos}`, 4, 200)).toMatchObject({
        margin: 0.085,
      });
      const mais = `${vence} / Mais de 3.5 - Total de gols`;
      expect(calcula(mais, 4, 200)).toMatchObject({ reason: 'COMBINADA' });
      expect(calcula(mais, 4).ok).toBe(true);
    });

    it.each([
      [
        'par em que o modelo erra muito',
        'Empate - Resultado final / Mais de 2.5 - Total de gols',
      ],
      ['linha sem preço', `${vence} / Menos de 4.5 - Total de gols`],
      ['seleções que se contradizem', `${vence} / Celta - Resultado final`],
    ])('%s: não calcula', (_, market) => {
      expect(calcula(market)).toMatchObject({ ok: false, reason: 'COMBINADA' });
    });
  });

  it('múltipla multiplica as pernas e para na que não tem preço', () => {
    const dupla = {
      game: 'Cremonese x Lazio / Napoli x Torino',
      market: 'Lazio / Torino - Resultado final',
      odd: 9,
    };
    const perna = removeMargin([2.45, 3.3, 2.9])![2];
    expect(justa(dupla)).toBeCloseTo(perna * perna, 10);
    const r = checa({ ...dupla, market: 'Lazio / Torino (-3.5) - Handicap' });
    expect(r.ok).toBe(false);
    const semJogo = checa({
      ...dupla,
      game: 'Cremonese x Lazio / Santos x Bahia',
    });
    expect(semJogo).toMatchObject({ reason: 'JOGO', game: 'Santos x Bahia' });
    expect(valueMessage(aposta(), semJogo, null)).toContain('Santos x Bahia');
  });

  it('jogador: acha pelo nome e mostra a linha que existe', () => {
    const base = {
      game: 'Minnesota Timberwolves x LA Lakers',
      sport: 'Basquete',
    };
    expect(
      justa({ ...base, market: 'DeAaron Fox 25+ - Pontos' }, nba),
    ).toBeCloseTo(removeMargin([1.909, 1.833])![0], 10);
    const r = checkBetValue(
      aposta({
        ...base,
        market: 'Walker Kessler mais de 22,5 - Pontos + rebotes + assistências',
      }),
      nba,
      agora,
    );
    expect(r).toMatchObject({
      reason: 'SEM_PRECO',
      otherLine: { points: 25.5 },
    });
    expect(valueMessage(aposta(), r, null)).toContain('só tem a linha 25,5');
  });

  it('mercado com 100 caracteres justos não é tip cortada', () => {
    const market =
      'Walker Kessler (UTA) mais 25,5 - Pontos - Rebotes- Assistências (incluindo Prorrogação)';
    const game = 'Minnesota Timberwolves x LA Lakers';
    const cheio = market.padEnd(100);
    expect(justa({ game, sport: 'Basquete', market: cheio }, nba)).toBeCloseTo(
      justa({ game, sport: 'Basquete', market }, nba),
      10,
    );
  });

  it('apelido acha o jogo, mas não troca um time por outro parecido', () => {
    expect(checa({ game: 'West Brom x Sheffield Utd' }).ok).toBe(true);
    expect(checa({ game: 'West Brom x Sheffield Wednesday' })).toMatchObject({
      reason: 'JOGO',
    });
  });

  describe('placar exato', () => {
    const placares = (max_risk: number) => {
      const e = especial(1, 'Correct Score', [
        ['Cremonese 1, Lazio 1', 2.8],
        ['Cremonese 2, Lazio 1', 3.5],
        ['Cremonese 1, Lazio 2', 2.6],
      ]);
      e.special_markets!.num_0[0].max_risk = max_risk;
      return e;
    };
    const lista = removeMargin([2.8, 3.5, 2.6])!;
    const board = (...extra: PinnacleEvent[]) =>
      groupMatches([...eventos, ...extra]);

    it('segue a ordem dos times no print', () => {
      const b = board(placares(750));
      const market = '2:1 - Resultado Correto';
      expect(justa({ market }, b)).toBeCloseTo(lista[1], 10);
      expect(justa({ market, game: 'Lazio x Cremonese' }, b)).toBeCloseTo(
        lista[2],
        10,
      );
    });

    it('1-1 prefere "ambas marcam e menos de 2,5"', () => {
      const par: [string, number][] = [
        ['Yes & Over 2.5', 2.2],
        ['Yes & Under 2.5', 7],
        ['No & Over 2.5', 6],
        ['No & Under 2.5', 2.5],
      ];
      const b = board(
        placares(750),
        especial(1, 'Both Teams To Score and Total Goals', par),
      );
      expect(justa({ market: '1:1 - Resultado Correto' }, b)).toBeCloseTo(
        removeMargin(par.map(([, o]) => o))![1],
        10,
      );
    });

    it('lista solta, de liga pequena, não vira justa', () => {
      const bet = aposta({ market: '2:1 - Resultado Correto' });
      expect(checkBetValue(bet, board(placares(100)), agora)).toMatchObject({
        ok: false,
        reason: 'SEM_PRECO',
      });
    });

    it('EV dentro do erro sai como no limite', () => {
      const odd = 1.05 / lista[1];
      const bet = aposta({ market: '2:1 - Resultado Correto', odd });
      const r = checkBetValue(bet, board(placares(750)), agora);
      const texto = valueMessage(bet, r, 1000);
      expect(texto).toContain('🟡 No limite');
      expect(texto).not.toContain('🎯');
    });
  });

  it('EV alto demais pede conferência', () => {
    expect(
      valueMessage(aposta({ odd: 3 }), checa({ odd: 3 }), 10000),
    ).toContain('Confira jogo');
  });
});

describe('PinnoddsClient', () => {
  const resposta = (
    status: number,
    body: unknown,
    headers: Record<string, string> = {},
  ) => new Response(JSON.stringify(body), { status, headers });
  let busca: jest.SpyInstance;
  beforeEach(() => {
    process.env.PINNODDS_API_KEY = 'teste';
    busca = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    delete process.env.PINNODDS_API_KEY;
    busca.mockRestore();
  });

  it('tira os quadros de escanteios e reaproveita a lista por um minuto', async () => {
    busca.mockResolvedValue(
      resposta(200, {
        events: [...eventos, jogo(3, 'Cremonese', 'Lazio', { parent_id: 1 })],
      }),
    );
    const client = new PinnoddsClient();
    expect(await client.upcoming(1)).toHaveLength(3);
    await client.upcoming(1);
    expect(busca).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['CHAVE_RECUSADA', () => resposta(401, {})],
    ['SEM_COTA', () => resposta(429, {})],
    [
      'ODDS_PARADAS',
      () => resposta(200, { events: [] }, { 'x-data-status': 'stale' }),
    ],
    ['INDISPONIVEL', () => resposta(500, {})],
  ])('%s', async (reason, r) => {
    busca.mockResolvedValue(r());
    await expect(new PinnoddsClient().upcoming(1)).rejects.toMatchObject({
      reason,
    });
  });

  it('sem chave não chama a rede', async () => {
    delete process.env.PINNODDS_API_KEY;
    await expect(new PinnoddsClient().upcoming(1)).rejects.toMatchObject({
      reason: 'SEM_CHAVE',
    });
    expect(busca).not.toHaveBeenCalled();
    expect(sourceFailureText('SEM_CHAVE')).toContain('chave');
  });
});

it('esporte e legenda', () => {
  expect(pinnoddsSportId('Vôlei')).toBe(14);
  expect(pinnoddsSportId('Tênis')).toBeNull();
  for (const legenda of ['vale', 'Vale?', '/vale', 'vale 99play'])
    expect(isValueCaption(legenda)).toBe(true);
  for (const legenda of ['valebet', '99play', 'Vai de Bet', undefined])
    expect(isValueCaption(legenda)).toBe(false);
});

describe('print da casa que separa os times com traço', () => {
  const AGORA = new Date('2026-12-20T12:00:00Z');
  const quadro = groupMatches([
    ...eventos,
    jogo(20, 'Bandirmaspor', 'Genclerbirligi', {
      periods: {
        num_0: {
          status: 'open',
          money_line: { home: 5.2, draw: 3.9, away: 1.6 },
        },
        num_8: {
          status: 'open',
          money_line: { home: 3.5, draw: null, away: 1.3 },
        },
      },
    }),
  ]);
  const aposta = (game: string, market: string) =>
    checkBetValue({ game, market, sport: 'Futebol', odd: 5.64 }, quadro, AGORA);
  const JOGO = 'Bandırmaspor - Gençlerbirliği SK';

  it('acha o jogo e usa o preço de quem se classifica', () => {
    const r = aposta(JOGO, 'Bandırmaspor se classifica');
    expect(r.ok && r.value.fairOdd).toBeCloseTo(
      1 / removeMargin([3.5, 1.3])![0],
      5,
    );
  });

  it('não confunde classificar com vencer no tempo normal', () => {
    const r = aposta(JOGO, 'Bandırmaspor - Resultado final');
    expect(r.ok && r.value.fairOdd).toBeCloseTo(
      1 / removeMargin([5.2, 3.9, 1.6])![0],
      5,
    );
  });

  it('jogo sem esse mercado fica sem preço, em vez de usar o do tempo normal', () => {
    expect(aposta('Napoli - Torino', 'Napoli se classifica')).toMatchObject({
      ok: false,
      reason: 'SEM_PRECO',
    });
  });

  it('com dois traços não adivinha onde separar', () => {
    expect(
      aposta(
        'Turquia - Bandirmaspor - Genclerbirligi',
        'Mais de 2.5 - Total de gols',
      ),
    ).toMatchObject({ ok: false, reason: 'JOGO' });
  });
});
