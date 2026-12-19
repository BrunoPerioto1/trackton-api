import { parseBasketball } from '../settlement/basketball';
import { removeMargin } from './odds-math';
import {
  consensus,
  marketPrice,
  ProplineClient,
  proplineMarket,
} from './propline.client';

const jogo = {
  home: 'Los Angeles Clippers',
  away: 'Miami Heat',
  starts: '2026-12-19T01:00:00Z',
};
const le = (mercado: string) => {
  const r = parseBasketball(mercado, jogo);
  if (!r.ok) throw new Error(r.detail);
  return r.conditions[0];
};
const casa = (
  key: string,
  over: number,
  under: number | null,
  point = 1.5,
) => ({
  key,
  markets: [
    {
      key: 'player_steals',
      outcomes: [
        { name: 'Over', description: 'Kris Dunn', price: over, point },
        ...(under === null
          ? []
          : [{ name: 'Under', description: 'Kris Dunn', price: under, point }]),
      ],
    },
  ],
});
const evento = (...bookmakers: ReturnType<typeof casa>[]) => ({
  id: '10',
  home_team: 'LA Clippers',
  away_team: 'Miami Heat',
  commence_time: '2026-12-19T01:10:00Z',
  bookmakers,
});
const roubos = le('Kris Dunn mais de 1,5 - Roubos de bola');

it.each([
  ['Kris Dunn mais de 10,5 - Pontos + rebotes', 'player_points_rebounds'],
  ['Kris Dunn mais de 10,5 - Pontos + assistências', 'player_points_assists'],
  ['Kris Dunn mais de 6,5 - Rebotes + assistências', 'player_rebounds_assists'],
  ['Kris Dunn mais de 6,5 - Assistências + rebotes', 'player_rebounds_assists'],
  ['Kris Dunn mais de 1,5 - Roubos de bola', 'player_steals'],
  ['Kris Dunn mais de 0,5 - Tocos', 'player_blocks'],
])('%s', (mercado, esperado) => {
  expect(proplineMarket(le(mercado))).toBe(esperado);
});

describe('consensus', () => {
  it('mediana sem margem, ignorando DFS, lado único e preço repetido', () => {
    const r = consensus(
      evento(
        casa('draftkings', 120, -150),
        casa('fanduel', 130, -160),
        casa('betmgm', 110, -140),
        casa('borgata', 110, -140),
        casa('prizepicks', 100, 100),
        casa('hardrock', 900, null),
        casa('betrivers', 100, -120, 2.5),
      ),
      'player_steals',
      roubos,
    );
    expect(r?.quotes).toBe(3);
    expect(r?.probability).toBeCloseTo(
      removeMargin([2.2, 1 + 100 / 150])![0],
      10,
    );
  });

  // "2+ Steals": só o lado de cima, e 2+ é mais de 1,5.
  const marco = (key: string, price: number, extra = {}) => ({
    key,
    markets: [
      {
        key: 'player_steals',
        line_type: 'milestone',
        outcomes: [
          {
            name: 'To Record 2+ Steals',
            description: 'Kris Dunn (LAC)',
            price,
            point: null as unknown as number,
          },
        ],
        ...extra,
      },
    ],
  });

  it('linha sem os dois lados usa os preços "N+", com a margem estimada', () => {
    const e = evento(
      marco('draftkings', -300),
      marco('fanduel', -280),
      marco('betmgm', -320),
    );
    const r = consensus(e, 'player_steals', roubos);
    expect(r).toMatchObject({ quotes: 3 });
    expect(r?.probability).toBeCloseTo(0.75 * 0.93, 10);
    // O lado de baixo e outra linha não saem daí.
    expect(
      consensus(e, 'player_steals', { ...roubos, operator: 'UNDER' }),
    ).toBeNull();
    expect(consensus(e, 'player_steals', { ...roubos, line: 2.5 })).toBeNull();
  });

  it('"N+" de azarão, repetido ou suspenso não vira justa', () => {
    const de = (...b: ReturnType<typeof marco>[]) =>
      consensus(evento(...b), 'player_steals', roubos);
    expect(de(marco('draftkings', 200), marco('fanduel', 210))).toBeNull();
    expect(de(marco('betrivers', -300), marco('unibet', -300))).toBeNull();
    expect(
      de(
        marco('draftkings', -300),
        marco('fanduel', -280, { suspended_at: '2026-12-19T00:00:00Z' }),
      ),
    ).toBeNull();
  });

  it('duplo-duplo: sim contra não, sem linha', () => {
    const dd = (key: string, sim: number, nao: number | null) => ({
      key,
      markets: [
        {
          key: 'player_double_double',
          outcomes: [
            { name: 'Yes', price: sim },
            ...(nao === null ? [] : [{ name: 'No', price: nao }]),
          ].map((o) => ({
            ...o,
            description: 'Kris Dunn',
            point: null as unknown as number,
          })),
        },
      ],
    });
    const e = evento(
      dd('hardrock', 190, -260),
      dd('kalshi', 233, -257),
      dd('draftkings', 186, null),
    );
    const c = le('Kris Dunn - Para fazer um Duplo Duplo');
    const market = proplineMarket(c)!;
    const r = consensus(e, market, c);
    const [a, b] = [
      removeMargin([2.9, 1 + 100 / 260])![0],
      removeMargin([3.33, 1 + 100 / 257])![0],
    ];
    expect(r?.quotes).toBe(2);
    expect(r?.probability).toBeCloseTo((a + b) / 2, 10);
    const nao = consensus(e, market, { ...c, expected: false });
    expect(nao?.probability).toBeCloseTo(1 - (a + b) / 2, 10);
  });

  it('dois lados com margem absurda ficam fora', () => {
    const r = consensus(
      evento(
        casa('draftkings', 120, -150),
        casa('fanduel', 130, -160),
        casa('prophetx', -130, -530),
      ),
      'player_steals',
      roubos,
    );
    expect(r?.quotes).toBe(2);
  });

  it('uma casa só não basta', () => {
    const um = evento(casa('draftkings', 120, -150));
    expect(consensus(um, 'player_steals', roubos)).toBeNull();
  });
});

it('futebol: mediana do "sim", um preço por casa, sem o "não"', () => {
  const casas: [string, string, string | null, number, number?][] = [
    ['bet99', '1+ Goals+Assists', 'Matias Soule', 105],
    ['draftkings', '2+ Goals+Assists', 'Matias Soule', 850],
    ['draftkings', '1+ Goals+Assists', 'Matias Soule', 140],
    ['ballybet', 'Yes', 'Matías Soulé', 115],
    ['ballybet', 'No', 'Matías Soulé', -300],
    ['novig', '1+ Goals+Assists', 'Matías Soulé', 125],
    ['novig', '1+ Goals+Assists', 'Matías Soulé', 365],
    ['bovada', 'Matías Soulé (ROM)', '', -110],
    ['underdog', 'Over', 'Matias Soule', 138, 0.5],
    ['fanduel', 'Matias Soule', 'Outro Jogador', 100],
  ];
  const e = evento();
  const bookmakers = [...new Set(casas.map(([k]) => k))].map((key) => ({
    key,
    markets: [
      {
        key: 'goal_or_assist',
        outcomes: casas
          .filter(([k]) => k === key)
          .map(([, name, description, price, point]) => ({
            name,
            description,
            price,
            point: point ?? null,
          })),
      },
    ],
  }));
  const c = {
    normalizedMarket: 'JOGADOR_GOL_OU_ASSISTENCIA',
    scope: 'REGULATION' as const,
    participant: 'matias soule',
    operator: 'OVER' as const,
    line: 0.5,
  };
  const r = marketPrice({ ...e, bookmakers }, 'goal_or_assist', c);
  expect(r).toEqual({ median: 2.15, quotes: 5 });
  expect(
    marketPrice({ ...e, bookmakers }, 'goal_or_assist', { ...c, line: 1.5 }),
  ).toBeNull();
});

describe('ProplineClient', () => {
  let busca: jest.SpyInstance;
  beforeEach(() => {
    process.env.PROPLINE_API_KEY = 'teste';
    busca = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    delete process.env.PROPLINE_API_KEY;
    busca.mockRestore();
  });
  const json = (body: unknown) => new Response(JSON.stringify(body));

  it('acha o jogo pelo apelido do time e pede só o mercado', async () => {
    const cheio = evento(
      casa('draftkings', 120, -150),
      casa('fanduel', 130, -160),
    );
    busca
      .mockResolvedValueOnce(
        json([
          { ...evento(), id: '9', commence_time: '2026-12-21T01:10:00Z' },
          evento(),
        ]),
      )
      .mockResolvedValueOnce(json(cheio));
    const r = await new ProplineClient().playerConsensus(roubos, jogo);
    expect(r?.quotes).toBe(2);
    expect(String(busca.mock.calls[1][0])).toContain(
      '/events/10/odds?markets=player_steals',
    );
  });

  it('fonte fora do ar ou sem chave: null, sem derrubar a resposta', async () => {
    busca.mockResolvedValue(new Response('', { status: 429 }));
    const client = new ProplineClient();
    expect(await client.playerConsensus(roubos, jogo)).toBeNull();
    busca.mockClear();
    delete process.env.PROPLINE_API_KEY;
    expect(await client.playerConsensus(roubos, jogo)).toBeNull();
    expect(busca).not.toHaveBeenCalled();
  });
});
