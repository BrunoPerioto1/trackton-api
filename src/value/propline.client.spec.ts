import { parseBasketball } from '../settlement/basketball';
import { removeMargin } from './odds-math';
import { consensus, ProplineClient, proplineMarket } from './propline.client';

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

  it('uma casa só não basta', () => {
    const um = evento(casa('draftkings', 120, -150));
    expect(consensus(um, 'player_steals', roubos)).toBeNull();
  });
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
