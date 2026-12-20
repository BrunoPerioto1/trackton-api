import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Telegraf } from 'telegraf';
import { BetService } from '../bet/bet.service';
import { errorArgs } from '../common/utils/log';
import type { BetAsk } from '../db_types/BetAsks';
import type { TipId } from '../db_types/Tips';
import type { UserId } from '../db_types/Users';
import { BetAskRepository } from '../infra/repository/bet-ask.repository';
import { UsersRepository } from '../infra/repository/users.repository';
import {
  extractGameFromText,
  extractHouseFromText,
  extractMarketFromText,
} from '../telegram/utils/tip-extractors.util';
import { TipsService } from '../tips/tips.service';
import { ASK_BOT } from './ask-bot.provider';
import { askKeyboard, askText, noticeText, outcomeText } from './bet-ask-text.util';
import type { BetNoticeDto, CloseBetAskDto, CreateBetAskDto } from './dto/bet-ask.dto';

// O computador consulta a cada 5 s ('apostar') ou 15 s ('entrou'). Calado há
// mais que isto, o Sim é recusado na hora em vez de ficar sem resposta.
const ALIVE_MS = 60 * 1000;
// Sim que o computador demorou a buscar (dormiu, caiu a rede) não vale: a
// aposta sairia quando você já não espera.
const YES_MS = 60 * 1000;
// "Entrou?" não tem pressa, mas a casa fica presa até a resposta.
const DOUBT_MS = 12 * 60 * 60 * 1000;
const MAX_ASKS_PER_TIP = 8;

export type AskAnswer = 'aguardando' | 'sim' | 'nao' | 'fim';

/**
 * "Deseja apostar?" no celular. Aqui ninguém aposta: a API só leva a pergunta
 * do computador ao Telegram e o toque de volta. Quem confere o bilhete e fala
 * com a casa é a extensão, pelo mesmo caminho do Sim clicado na tela.
 */
@Injectable()
export class BetAskService {
  private readonly logger = new Logger(BetAskService.name);

  constructor(
    @Inject(ASK_BOT) private readonly bot: Telegraf | null,
    private readonly asks: BetAskRepository,
    private readonly users: UsersRepository,
    private readonly tips: TipsService,
    private readonly bets: BetService,
  ) {}

  /** id null = não há como perguntar no celular; a extensão não insiste. */
  async create(userId: number, dto: CreateBetAskDto): Promise<{ id: number | null }> {
    const user = this.bot && (await this.users.findById(userId as UserId));
    if (!this.bot || !user?.telegramUserId) return { id: null };
    const delivery = await this.tips.findDelivery(dto.tipId, userId);
    if (!delivery) throw new NotFoundException('Tip não encontrada.');
    if (await this.bets.findBetByTip(dto.tipId, userId)) return { id: null };
    if ((await this.asks.countForTip(userId, dto.tipId)) >= MAX_ASKS_PER_TIP) return { id: null };

    for (const old of await this.asks.closeOpenForTip(userId, dto.tipId)) {
      await this.edit(old, '↪️ Vale a pergunta mais nova.');
    }

    const body = askText({
      kind: dto.kind,
      house: extractHouseFromText(delivery.text),
      game: extractGameFromText(delivery.text),
      market: extractMarketFromText(delivery.text),
      odd: dto.odd,
      tipOdd: dto.tipOdd,
      stake: dto.stake,
      note: dto.note,
    });
    const ttl = dto.kind === 'entrou' ? DOUBT_MS : dto.ttlSeconds * 1000;
    const ask = await this.asks.create({
      userId: userId as UserId,
      tipId: dto.tipId as TipId,
      telegramUserId: Number(user.telegramUserId),
      kind: dto.kind,
      body,
      expiresAt: new Date(Date.now() + ttl),
    });
    const id = Number(ask.id);
    try {
      const sent = await this.bot.telegram.sendMessage(Number(user.telegramUserId), body, {
        reply_markup: askKeyboard(id, dto.kind, dto.stake),
      });
      await this.asks.setMessage(id, sent.message_id);
      return { id };
    } catch (err) {
      // 403: ainda não mandou /start pro bot. Não é erro, é quem não quis.
      this.logger.warn(`[BET_ASK] result=not_sent ask_id=${id} ${(err as Error).message}`);
      await this.asks.close(id, userId);
      return { id: null };
    }
  }

  /**
   * A tip abriu no computador mas travou antes da pergunta (deslogado, seleção
   * fora do ar). Só avisa: quem limita quantos avisos saem por tip é a extensão.
   */
  async notice(userId: number, dto: BetNoticeDto): Promise<{ sent: boolean }> {
    const user = this.bot && (await this.users.findById(userId as UserId));
    if (!this.bot || !user?.telegramUserId) return { sent: false };
    const delivery = await this.tips.findDelivery(dto.tipId, userId);
    if (!delivery) throw new NotFoundException('Tip não encontrada.');
    if (await this.bets.findBetByTip(dto.tipId, userId)) return { sent: false };
    const body = noticeText({
      house: extractHouseFromText(delivery.text),
      game: extractGameFromText(delivery.text),
      market: extractMarketFromText(delivery.text),
      reason: dto.reason,
    });
    try {
      await this.bot.telegram.sendMessage(Number(user.telegramUserId), body);
      return { sent: true };
    } catch (err) {
      this.logger.warn(`[BET_ASK] result=notice_not_sent tip_id=${dto.tipId} ${(err as Error).message}`);
      return { sent: false };
    }
  }

  /** O computador buscando a resposta. 'sim' sai daqui uma única vez. */
  async poll(userId: number, id: number): Promise<{ answer: AskAnswer }> {
    const now = Date.now();
    const ask = await this.asks.touch(id, userId, new Date(now));
    if (!ask) return { answer: 'fim' };
    if (ask.status === 'aguardando') {
      if (new Date(ask.expiresAt).getTime() > now) return { answer: 'aguardando' };
      await this.close(userId, id, { outcome: 'venceu' });
      return { answer: 'fim' };
    }
    if (ask.status === 'nao') {
      await this.asks.close(id, userId);
      return { answer: 'nao' };
    }
    if (ask.status === 'sim') {
      // Entre a pergunta e o toque você pode ter feito a tip por outro caminho.
      if (await this.bets.findBetByTip(Number(ask.tipId), userId)) {
        await this.close(userId, id, { outcome: 'recusada', reason: 'Esta tip já está planilhada.' });
        return { answer: 'fim' };
      }
      if (await this.asks.takeYes(id, new Date(now - YES_MS))) return { answer: 'sim' };
      await this.close(userId, id, { outcome: 'recusada', reason: 'O computador demorou a responder.' });
    }
    return { answer: 'fim' };
  }

  /** Conta no celular como terminou. */
  async close(userId: number, id: number, { outcome, reason }: CloseBetAskDto): Promise<void> {
    const ask = await this.asks.close(id, userId);
    if (!ask) return;
    const text = outcomeText(outcome, reason);
    await this.edit(ask, text);
    // Editar não toca o celular. Quem respondeu por lá está esperando.
    if (!ask.answeredAt || ask.messageId === null) return;
    await this.bot?.telegram
      .sendMessage(Number(ask.telegramUserId), text, {
        reply_parameters: { message_id: Number(ask.messageId), allow_sending_without_reply: true },
      })
      .catch((err) => this.logger.warn(`[BET_ASK] result=reply_failed ask_id=${id} ${(err as Error).message}`));
  }

  /** Toque no botão. Devolve o que aparece no alerta do Telegram. */
  async answer(telegramUserId: number, id: number, status: 'sim' | 'nao'): Promise<{ text: string; alert: boolean }> {
    const now = Date.now();
    const ask = await this.asks.answer(id, telegramUserId, status, new Date(now), new Date(now - ALIVE_MS));
    if (ask) {
      const doubt = ask.kind === 'entrou';
      await this.edit(
        ask,
        status === 'nao'
          ? outcomeText(doubt ? 'nao_entrou' : 'nao')
          : doubt
            ? '⏳ Avisando o computador para planilhar…'
            : '⏳ Sim enviado ao computador. Só entrou quando aparecer ✅ aqui.',
      );
      return { text: status === 'sim' ? 'Enviado ao computador' : 'Ok', alert: false };
    }
    const old = await this.asks.findForTelegram(id, telegramUserId);
    if (old?.status === 'aguardando' && new Date(old.expiresAt).getTime() > now)
      return { text: 'O computador não está respondendo. Nada foi apostado.', alert: true };
    return { text: 'Esta pergunta não vale mais.', alert: true };
  }

  async welcome(telegramUserId: number): Promise<string> {
    const user = await this.users.findByTelegramUserId(telegramUserId);
    return user
      ? 'Pronto. Quando o computador abrir uma tip, eu pergunto aqui se você quer apostar.\n\nO navegador precisa estar aberto, com a chave "Abrir tips sozinho" ligada na extensão.'
      : 'Não achei sua conta. Vincule este Telegram no site do Trackton, em Perfil, e mande /start de novo.';
  }

  /** Troca os botões pelo resultado, mantendo a pergunta em cima. */
  private async edit(ask: BetAsk, result: string): Promise<void> {
    if (ask.messageId === null) return;
    try {
      await this.bot?.telegram.editMessageText(
        Number(ask.telegramUserId),
        Number(ask.messageId),
        undefined,
        `${ask.body}\n\n${result}`,
      );
    } catch (err) {
      if (!String(err).includes('message is not modified'))
        this.logger.warn(...errorArgs(`[BET_ASK] result=edit_failed ask_id=${ask.id}`, err));
    }
  }
}
