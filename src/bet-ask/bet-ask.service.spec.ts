import type { BetAsk } from '../db_types/BetAsks';
import { AskBotController } from './ask-bot.controller';
import { BetAskService } from './bet-ask.service';

const DONO = 111;
const USER = 7;
const TIP = '🏠 99play\n🆚 Braga x Egnatia\n⚽️ Futebol\n📌 Braga mais de 1,5 gols\n🏷 1.50\n';
const pergunta = { tipId: 5, kind: 'apostar' as const, odd: 1.5, tipOdd: 1.5, stake: 100, ttlSeconds: 600 };

/** Mesmas condições do WHERE de cada UPDATE do BetAskRepository. */
function fakeRepo() {
  const rows: BetAsk[] = [];
  const set = (r: BetAsk | undefined, v: Partial<BetAsk>) => Promise.resolve(r && { ...Object.assign(r, v) });
  return {
    rows,
    countForTip: () => Promise.resolve(rows.length),
    create: (v: object) => {
      const now = new Date();
      const r = { id: rows.length + 1, messageId: null, status: 'aguardando', seenAt: now, answeredAt: null, ...v } as BetAsk;
      rows.push(r);
      return Promise.resolve({ ...r });
    },
    setMessage: (id: number, messageId: number) => set(rows.find((r) => r.id === id), { messageId }),
    findForTelegram: (id: number, t: number) => Promise.resolve(rows.find((r) => r.id === id && r.telegramUserId === t)),
    answer: (id: number, t: number, status: 'sim' | 'nao', now: Date, alive: Date) =>
      set(
        rows.find((r) => r.id === id && r.telegramUserId === t && r.status === 'aguardando' && r.expiresAt > now && r.seenAt > alive),
        { status, answeredAt: now },
      ),
    touch: (id: number, u: number, now: Date) => set(rows.find((r) => r.id === id && Number(r.userId) === u), { seenAt: now }),
    takeYes: (id: number, since: Date) =>
      set(rows.find((r) => r.id === id && r.status === 'sim' && r.answeredAt! > since), { status: 'enviada' }),
    close: (id: number, u: number) =>
      set(rows.find((r) => r.id === id && Number(r.userId) === u && r.status !== 'encerrada'), { status: 'encerrada' }),
    closeOpenForTip: () => {
      const abertas = rows.filter((r) => r.status !== 'encerrada');
      abertas.forEach((r) => (r.status = 'encerrada'));
      return Promise.resolve(abertas.map((r) => ({ ...r })));
    },
  };
}

function montar({ bet = null as object | null, linked = true, comBot = true } = {}) {
  const repo = fakeRepo();
  let msg = 900;
  const telegram = {
    sendMessage: jest.fn((..._: unknown[]) => Promise.resolve({ message_id: ++msg })),
    editMessageText: jest.fn((..._: unknown[]) => Promise.resolve(true)),
    answerCbQuery: jest.fn((..._: unknown[]) => Promise.resolve(true)),
  };
  const bot = comBot ? { telegram } : null;
  const users = {
    findById: () => Promise.resolve({ telegramUserId: linked ? DONO : null }),
    findByTelegramUserId: (id: number) => Promise.resolve(id === DONO ? { id: USER } : undefined),
  };
  const findBetByTip = jest.fn(() => Promise.resolve(bet));
  const service = new BetAskService(
    bot as any,
    repo as any,
    users as any,
    { findDelivery: () => Promise.resolve({ text: TIP }) } as any,
    { findBetByTip } as any,
  );
  const editado = () => String(telegram.editMessageText.mock.calls.at(-1)?.[3]);
  return { repo, telegram, bot, service, editado, findBetByTip };
}

describe('pergunta no celular', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-17T15:00:00Z') }));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => jest.setSystemTime(Date.now() + ms);

  it('manda jogo, mercado, odd e valor com os dois botões', async () => {
    const { service, telegram } = montar();
    expect(await service.create(USER, pergunta)).toEqual({ id: 1 });
    const [chat, texto, extra] = telegram.sendMessage.mock.calls[0] as [number, string, any];
    expect(chat).toBe(DONO);
    expect(texto).toBe('🖥 Deseja apostar na 99play?\n\n🆚 Braga x Egnatia\n📌 Braga mais de 1,5 gols\n🏷 Odd 1,50\n💰 R$ 100,00');
    expect(extra.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data)).toEqual(['sim:1', 'nao:1']);
  });

  it('o Sim chega ao computador uma vez só', async () => {
    const { service } = montar();
    await service.create(USER, pergunta);
    expect(await service.poll(USER, 1)).toEqual({ answer: 'aguardando' });
    expect((await service.answer(DONO, 1, 'sim')).alert).toBe(false);
    expect(await Promise.all([service.poll(USER, 1), service.poll(USER, 1)])).toEqual([{ answer: 'sim' }, { answer: 'fim' }]);
    expect((await service.answer(DONO, 1, 'sim')).text).toMatch(/não vale mais/);
  });

  it('só o dono responde, e só o dono consulta', async () => {
    const { service, repo } = montar();
    await service.create(USER, pergunta);
    expect((await service.answer(222, 1, 'sim')).alert).toBe(true);
    expect(await service.poll(8, 1)).toEqual({ answer: 'fim' });
    await service.close(8, 1, { outcome: 'apostada' });
    expect(repo.rows[0].status).toBe('aguardando');
  });

  it('computador calado: o Sim é recusado na hora', async () => {
    const { service, repo } = montar();
    await service.create(USER, pergunta);
    passar(61_000);
    expect((await service.answer(DONO, 1, 'sim')).text).toMatch(/não está respondendo/);
    expect(repo.rows[0].status).toBe('aguardando');
  });

  it('Sim que o computador demorou a buscar não vale', async () => {
    const { service, editado } = montar();
    await service.create(USER, pergunta);
    await service.answer(DONO, 1, 'sim');
    passar(61_000);
    expect(await service.poll(USER, 1)).toEqual({ answer: 'fim' });
    expect(editado()).toMatch(/Nada foi apostado/);
  });

  it('tip planilhada por outro caminho antes do Sim não é apostada', async () => {
    const { service, editado, findBetByTip } = montar();
    await service.create(USER, pergunta);
    await service.answer(DONO, 1, 'sim');
    findBetByTip.mockResolvedValue({});
    expect(await service.poll(USER, 1)).toEqual({ answer: 'fim' });
    expect(editado()).toMatch(/já está planilhada/);
  });

  it('vencida não aceita resposta', async () => {
    const { service, editado } = montar();
    await service.create(USER, { ...pergunta, ttlSeconds: 30 });
    passar(31_000);
    expect((await service.answer(DONO, 1, 'sim')).text).toMatch(/não vale mais/);
    expect(await service.poll(USER, 1)).toEqual({ answer: 'fim' });
    expect(editado()).toMatch(/Passou do tempo/);
  });

  it('odd nova: a pergunta velha perde o valor', async () => {
    const { service, telegram } = montar();
    await service.create(USER, pergunta);
    await service.create(USER, { ...pergunta, odd: 1.4, note: 'A odd caiu antes de enviar.' });
    expect((await service.answer(DONO, 1, 'sim')).text).toMatch(/não vale mais/);
    expect(String(telegram.sendMessage.mock.calls[1][1])).toMatch(/odd caiu[\s\S]*Odd 1,40 \(tip: 1,50\)/);
    expect((await service.answer(DONO, 2, 'sim')).alert).toBe(false);
  });

  it('Não encerra sem apostar', async () => {
    const { service, editado } = montar();
    await service.create(USER, pergunta);
    await service.answer(DONO, 1, 'nao');
    expect(editado()).toMatch(/Você disse não/);
    expect(await service.poll(USER, 1)).toEqual({ answer: 'nao' });
    expect(await service.poll(USER, 1)).toEqual({ answer: 'fim' });
  });

  it('resultado avisa com mensagem nova só quem respondeu pelo celular', async () => {
    const a = montar();
    await a.service.create(USER, pergunta);
    await a.service.answer(DONO, 1, 'sim');
    await a.service.poll(USER, 1);
    await a.service.close(USER, 1, { outcome: 'apostada' });
    await a.service.close(USER, 1, { outcome: 'apostada' });
    expect(a.telegram.sendMessage).toHaveBeenCalledTimes(2);
    const b = montar();
    await b.service.create(USER, pergunta);
    await b.service.close(USER, 1, { outcome: 'apostada' });
    expect(b.telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(b.editado()).toMatch(/Aposta feita e planilhada/);
  });

  it('sem bot, sem Telegram, já planilhada ou bloqueado: segue só no computador', async () => {
    expect(await montar({ comBot: false }).service.create(USER, pergunta)).toEqual({ id: null });
    expect(await montar({ linked: false }).service.create(USER, pergunta)).toEqual({ id: null });
    expect(await montar({ bet: {} }).service.create(USER, pergunta)).toEqual({ id: null });
    const x = montar();
    x.telegram.sendMessage.mockRejectedValueOnce(new Error('403: bot was blocked by the user'));
    expect(await x.service.create(USER, pergunta)).toEqual({ id: null });
    expect(x.repo.rows[0].status).toBe('encerrada');
  });

  it('webhook: sem o segredo não responde nada', async () => {
    process.env.TELEGRAM_WEBHOOK_SECRET = 'segredo-de-teste-123';
    const { service, bot, repo, telegram } = montar();
    await service.create(USER, pergunta);
    const c = new AskBotController(bot as any, service);
    const toque = { callback_query: { id: 'q', data: 'sim:1', from: { id: DONO } } };
    await expect(c.handle(undefined, toque)).rejects.toThrow('Forbidden');
    await expect(c.handle('segredo-de-teste-124', toque)).rejects.toThrow('Forbidden');
    expect(repo.rows[0].status).toBe('aguardando');
    await c.handle('segredo-de-teste-123', toque);
    expect(repo.rows[0].status).toBe('sim');
    expect(telegram.answerCbQuery).toHaveBeenCalledTimes(1);
  });

  describe('aviso quando nem deu pra perguntar', () => {
    it('manda o motivo, sem botão', async () => {
      const { service, telegram } = montar();
      expect(await service.notice(USER, { tipId: 5, reason: 'Entre na sua conta da casa.' })).toEqual({ sent: true });
      const [chat, texto, extra] = telegram.sendMessage.mock.calls[0] as [number, string, unknown];
      expect(chat).toBe(DONO);
      expect(texto).toBe(
        '⛔ Não consegui apostar na 99play\n\n🆚 Braga x Egnatia\n📌 Braga mais de 1,5 gols\n\n⚠️ Entre na sua conta da casa.\n\nNada foi apostado. A tip continua pendente no bot do Trackton.',
      );
      expect(extra).toBeUndefined();
    });

    it('não avisa tip já planilhada, sem Telegram vinculado ou sem bot', async () => {
      for (const opcoes of [{ bet: {} }, { linked: false }, { comBot: false }]) {
        const { service, telegram } = montar(opcoes);
        expect(await service.notice(USER, { tipId: 5, reason: 'x' })).toEqual({ sent: false });
        expect(telegram.sendMessage).not.toHaveBeenCalled();
      }
    });

    it('Telegram recusou (sem /start): não é erro', async () => {
      const { service, telegram } = montar();
      telegram.sendMessage.mockRejectedValueOnce(new Error('403: Forbidden'));
      expect(await service.notice(USER, { tipId: 5, reason: 'x' })).toEqual({ sent: false });
    });
  });
});
