import type { Context } from 'telegraf';
import type { BetSlipParserService } from '../bet-slip/bet-slip-parser.service';
import type { UsersService } from '../users/users.service';
import { groupMatches } from './pinnacle-price';
import { SharpOddsError, type PinnoddsClient } from './pinnodds.client';
import type { ProplineClient } from './propline.client';
import { ValueController } from './value.controller';
import { ValuePhotoService } from './value-photo.service';
import { ValueService } from './value.service';

const quadro = groupMatches([
  {
    event_id: 1,
    home: 'Cremonese',
    away: 'Lazio',
    starts: '2099-12-20T16:30:00Z',
    periods: {
      num_0: { totals: { '2.5': { points: 2.5, over: 1.9, under: 1.98 } } },
    },
  },
]);
const bilhete = {
  evento: 'Cremonese x Lazio',
  esporte: 'Futebol',
  mercado: 'Mais de 2.5 - Total de gols',
  odd: 2.1 as number | null,
  oddOriginal: null,
  stake: null,
};

function monta({
  roleId = 1,
  slip = bilhete,
  upcoming = () => Promise.resolve(quadro),
  consenso = null as { probability: number; quotes: number } | null,
} = {}) {
  const odds = { upcoming: jest.fn(upcoming) };
  const editMessageText = jest.fn();
  const reply = jest.fn().mockResolvedValue({ chat: { id: 5 }, message_id: 9 });
  const value = new ValueService(
    odds as unknown as PinnoddsClient,
    {
      playerConsensus: () => Promise.resolve(consenso),
      soccerPlayerPrice: () => Promise.resolve(null),
    } as unknown as ProplineClient,
  );
  const service = new ValuePhotoService(
    {
      findByTelegramUserId: () =>
        Promise.resolve({ id: 1, roleId, stake: '10000.00' }),
    } as unknown as UsersService,
    {
      extractBetFromImage: () => Promise.resolve(slip),
    } as unknown as BetSlipParserService,
    value,
  );
  const ctx = {
    from: { id: 7 },
    reply,
    telegram: {
      editMessageText,
      getFileLink: () => Promise.resolve(new URL('https://exemplo.test/a.jpg')),
    },
  } as unknown as Context;
  const msg = {
    message_id: 3,
    photo: [{ file_id: 'a', width: 10, height: 10 }],
  };
  return {
    odds,
    reply,
    rota: new ValueController(value),
    manda: () => service.handle(ctx, msg),
    texto: () => String(editMessageText.mock.calls[0]?.[3]),
  };
}

describe('print com a legenda "vale"', () => {
  let busca: jest.SpyInstance;
  beforeEach(() => {
    busca = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(new Response('x')));
  });
  afterEach(() => busca.mockRestore());

  it('responde EV e stake pela banca, mesmo sem stake no print', async () => {
    const t = monta();
    expect(await t.manda()).toBe(true);
    expect(t.texto()).toMatch(/✅ Vale · EV \+\d,\d%/);
    expect(t.texto()).toMatch(/🎯 R\$ 1\d\d,\d\d/);
  });

  it('quem não é admin segue o fluxo de sempre, sem gastar consulta', async () => {
    const t = monta({ roleId: 2 });
    expect(await t.manda()).toBe(false);
    expect(t.reply).not.toHaveBeenCalled();
    expect(t.odds.upcoming).not.toHaveBeenCalled();
  });

  it('print incompleto não gasta consulta', async () => {
    const t = monta({ slip: { ...bilhete, odd: null } });
    await t.manda();
    expect(t.texto()).toContain('Não identifiquei: odd');
    expect(t.odds.upcoming).not.toHaveBeenCalled();
  });

  it('sem preço na Pinnacle, usa o consenso e diz que é mais fraco', async () => {
    const slip = { ...bilhete, mercado: 'Mais de 4.5 - Total de gols' };
    const com = monta({ slip, consenso: { probability: 0.5, quotes: 4 } });
    await com.manda();
    expect(com.texto()).toContain('✅ Vale · EV +5,0%');
    expect(com.texto()).toContain('4 preços de outras casas');
    expect(com.texto()).toContain('já desconta 4% de erro');
    const perto = monta({ slip, consenso: { probability: 0.49, quotes: 4 } });
    await perto.manda();
    expect(perto.texto()).toContain('🟡 No limite · EV +2,9%');
    expect(perto.texto()).not.toContain('🎯');
    const sem = monta({ slip });
    await sem.manda();
    expect(sem.texto()).toContain('🤷 Sem cálculo');
  });

  it('fonte fora do ar vira aviso, não erro', async () => {
    const t = monta({
      upcoming: () => Promise.reject(new SharpOddsError('SEM_COTA')),
    });
    await t.manda();
    expect(t.texto()).toContain('cota');
  });
});

describe('POST /value/check', () => {
  const aposta = {
    game: 'Cremonese x Lazio',
    sport: 'Futebol',
    market: 'Mais de 2.5 - Total de gols',
    odd: 2.1,
  };

  it('devolve a justa e os jogos achados', async () => {
    const r = await monta().rota.check(aposta);
    expect(r).toMatchObject({
      reason: null,
      quotes: null,
      marginOfError: 0.02,
      matches: [{ home: 'Cremonese', away: 'Lazio' }],
    });
    expect(r.fairOdd).toBeCloseTo(1.96, 2);
  });

  it('consenso leva a margem de erro junto', async () => {
    const r = await monta({
      consenso: { probability: 0.5, quotes: 4 },
    }).rota.check({ ...aposta, market: 'Mais de 4.5 - Total de gols' });
    expect(r).toMatchObject({ fairOdd: 2, quotes: 4, marginOfError: 0.04 });
  });

  it('sem cálculo traz o motivo, e esporte de fora não gasta consulta', async () => {
    const t = monta();
    const r = await t.rota.check({ ...aposta, sport: 'Tênis' });
    expect(r).toMatchObject({ fairOdd: null, matches: [] });
    expect(r.reason).toContain('esporte');
    expect(t.odds.upcoming).not.toHaveBeenCalled();
  });

  it('fonte fora do ar responde 503 com o motivo', async () => {
    const t = monta({
      upcoming: () => Promise.reject(new SharpOddsError('SEM_COTA')),
    });
    await expect(t.rota.check(aposta)).rejects.toMatchObject({ status: 503 });
  });
});
