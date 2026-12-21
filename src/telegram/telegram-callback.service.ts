import { betSummaryAlert } from './utils/bet-summary-alert.util';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { TipsService } from '../tips/tips.service';
import { BetTextService } from './bet-text.service';
import { TipFanoutService } from './tip-fanout.service';
import { PendentesService } from './pendentes.service';
import { BetService, TipAlreadyPlanilhadaException } from '../bet/bet.service';
import { EDIT_PROMPT_INSTRUCTIONS } from './messages.const';
import type { InlineKeyboardMarkup, MessageEntity } from 'telegraf/types';
import {
  DISCARDED_BANNER,
  DISCARDED_BANNER_RE,
  escapeHtml,
  withPrefix,
  withoutPrefix,
  type Body,
} from './utils/tip-text.util';
import {
  extractGameFromText,
  extractHouseFromText,
  extractLimitFromText,
  extractOddFromText,
} from './utils/tip-extractors.util';
import { parseCallbackAction } from './utils/callback-parsing.util';
import { altHouseText, extractAltHouses } from './utils/alt-house.util';
import { callbackData, callbackMessage, senderId, type BotContext } from './utils/bot-context';
import { frontUrl } from '../common/utils/front-url';
import { errorArgs } from '../common/utils/log';
import { brl } from '../house/house-accounts.util';
import { accountsAlert, CONFIRM_RE, confirmPrefix } from './utils/accounts-confirm.util';
import { accountToast, PARTIAL_RE, plannedCard } from './utils/accounts-progress.util';
import { accountsInText } from './utils/tip-keyboard.util';
import { findPart, type AccountRef } from '../house/house-accounts.util';
import type { AccountStake } from '../db_types/Bet';
import type { BetOrigin } from '../bet/bet-normalization';


// Dispatcher de callback_query: os botões da cópia individual (Planilhar /
// Editar / Aposta Caiu / Voltar) e os da lista compacta do /pendentes
// (lista_planilhar / lista_caiu / lista_editar / lista_pagina).
@Injectable()
export class TelegramCallbackService {
  // Clique duplo no mesmo botao dispara dois callbacks antes do primeiro
  // gravar a aposta — a checagem no banco nao ve nada ainda e as duas passam.
  // Este lock cobre a corrida; a checagem de estado logo abaixo cobre o
  // clique tardio (mensagem antiga, item ja resolvido).
  private readonly inFlight = new Set<string>();
  private readonly logger = new Logger(TelegramCallbackService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly tipsService: TipsService,
    private readonly betTextService: BetTextService,
    private readonly tipFanoutService: TipFanoutService,
    private readonly pendentesService: PendentesService,
    private readonly betService: BetService,
  ) {}

  // Redesenha a mensagem-lista no lugar. `editMessageText` reclama quando o
  // conteudo nao mudou — nesse caso nao ha o que corrigir, so ignora.
  private async refreshList(
    ctx: BotContext,
    user: { id: number; minPercentFilter?: number | null },
    page: number,
    undo?: Parameters<PendentesService['buildMessage']>[2],
  ) {
    try {
      const { text, keyboard } = await this.pendentesService.buildMessage(
        user,
        page,
        undo,
      );
      await ctx.editMessageText(text, {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: keyboard,
      });
    } catch (err) {
      if (!String(err).includes('message is not modified'))
        this.logger.error(...errorArgs('Erro ao atualizar lista de pendentes', err));
    }
  }

  /**
   * Botão de uma conta só. A primeira conta cria a aposta com as outras
   * pendentes; as seguintes somam na mesma aposta. null = a tip já estava
   * planilhada por inteiro, sem divisão.
   */
  private async planOneAccount(
    ctx: BotContext,
    userId: number,
    tipId: number,
    tipText: string,
    ref: AccountRef,
    replyTo?: number,
    origin?: BetOrigin,
  ) {
    const existing = await this.betService.planAccounts(tipId, userId, [ref]);
    if (existing) return this.planned(existing, ref, false);
    try {
      const aposta = await this.betTextService.processBetText(
        ctx, tipText, replyTo, tipId, undefined, origin, true, true, ref,
      );
      return {
        ...this.planned({ bet: aposta, changed: true }, ref, true),
        duplicate: aposta.duplicate.isPotentialDuplicate,
      };
    } catch (err) {
      // Duas contas tocadas quase juntas: a outra criou a aposta primeiro.
      if (!(err instanceof TipAlreadyPlanilhadaException)) throw err;
      const again = await this.betService.planAccounts(tipId, userId, [ref]);
      if (!again) throw err;
      return this.planned(again, ref, false);
    }
  }

  private planned(
    { bet, changed }: { bet: { id: number; stake: number | string; accountStakes: AccountStake[] | null }; changed: boolean },
    ref: AccountRef,
    created: boolean,
  ) {
    const parts = bet.accountStakes;
    const part = findPart(parts ?? [], ref);
    const name = part?.name ?? ref.name ?? 'Conta';
    return {
      betId: Number(bet.id),
      parts,
      changed,
      created,
      duplicate: false,
      toast: changed ? accountToast(name, part?.stake ?? Number(bet.stake), parts) : `✅ ${name} já estava planilhada.`,
    };
  }

  async handle(ctx: BotContext) {
    const msg = callbackMessage(ctx);
    const text: string | undefined = msg?.text ?? msg?.caption;
    const isMedia = !!msg?.photo;
    const body: Body<MessageEntity> = {
      text: text ?? '',
      entities: msg?.entities ?? msg?.caption_entities,
    };
    // Reescreve a mensagem do clique mantendo links e negrito.
    const editBody = (b: Body<MessageEntity>, reply_markup: InlineKeyboardMarkup) =>
      isMedia
        ? ctx.editMessageCaption(b.text, { caption_entities: b.entities, reply_markup })
        : ctx.editMessageText(b.text, { entities: b.entities, reply_markup });
    const { action, args } = parseCallbackAction(callbackData(ctx) ?? '');
    const fromId = senderId(ctx);
    const tipId = args[0] ?? null;

    if (action === 'ver_aposta') {
      const user = await this.usersService.findByTelegramUserId(fromId);
      const bet =
        user && args[0] ? await this.betService.findBetSummary(args[0], user.id) : null;
      await ctx.answerCbQuery(
        bet ? betSummaryAlert(bet) : 'Essa aposta não está mais na planilha.',
        { show_alert: true },
      );
      return;
    }

    if (action === 'noop') {
      await ctx.answerCbQuery();
      return;
    }

    if (action === 'bet_image_deep') {
      await this.betTextService.handleDeepBetPhoto(ctx);
      return;
    }

    // "👥 Planilhar nas N contas": a cópia ganha por cima quanto vai em cada
    // conta, com Registrar e Voltar. Nada é gravado aqui.
    if (action === 'contas' || action === 'contas_voltar') {
      if (!text || tipId === null) {
        await ctx.answerCbQuery('❌ Não consegui ler o texto da mensagem.');
        return;
      }
      const limpo = withoutPrefix(body, CONFIRM_RE);
      try {
        if (action === 'contas_voltar') {
          await editBody(limpo, this.tipFanoutService.tipsCopyKeyboard(tipId, limpo.text));
          await ctx.answerCbQuery('↩️ Voltando');
          return;
        }
        const preview = await this.betTextService.previewAccounts(fromId, limpo.text);
        if ('error' in preview) {
          await ctx.answerCbQuery(
            preview.error === 'UNLINKED'
              ? '❌ Conta não vinculada.'
              : preview.error === 'SEM_CONTAS'
                ? '❌ Essa casa não tem conta ativa. Confira em Casas no app.'
                : '❌ Não deu pra calcular a stake. Defina a banca com /stake.',
            { show_alert: true },
          );
          return;
        }
        const n = preview.parts.length;
        await editBody(withPrefix(limpo, confirmPrefix(preview.parts, preview.total)), {
          inline_keyboard: [
            [
              {
                text: `✅ Registrar R$ ${brl(preview.total)} em ${n} ${n === 1 ? 'conta' : 'contas'}`,
                callback_data: `contas_ok:${tipId}`,
              },
            ],
            [{ text: '↩️ Voltar', callback_data: `contas_voltar:${tipId}` }],
          ],
        });
        await ctx.answerCbQuery();
      } catch (err) {
        this.logger.error(...errorArgs('❌ Erro na confirmação por conta', err));
        await ctx.answerCbQuery('❌ Erro ao montar a confirmação.');
      }
      return;
    }

    // conta:<tipId>:<posição>:<accountId> planilha uma conta só e deixa as
    // outras pendentes no próprio card; conta_fim encerra as que faltam.
    if (action === 'conta' || action === 'conta_fim') {
      if (!text || tipId === null) {
        await ctx.answerCbQuery('❌ Não consegui ler o texto da mensagem.');
        return;
      }
      const user = await this.usersService.findByTelegramUserId(fromId);
      if (!user) {
        await ctx.answerCbQuery('❌ Conta não vinculada.');
        return;
      }
      const lock = `${user.id}:${tipId}`;
      if (this.inFlight.has(lock)) {
        await ctx.answerCbQuery('⏳ Ainda gravando a outra conta. Toque de novo.');
        return;
      }
      this.inFlight.add(lock);
      try {
        const limpo = withoutPrefix(withoutPrefix(body, PARTIAL_RE), CONFIRM_RE);
        let card: { betId: number; parts: AccountStake[] | null; toast: string; duplicate: boolean };
        if (action === 'conta_fim') {
          const closed = await this.betService.closePendingAccounts(tipId, user.id);
          if (!closed) {
            await ctx.answerCbQuery('❌ Essa aposta não está mais na planilha.');
            return;
          }
          card = {
            betId: Number(closed.bet.id),
            parts: closed.bet.accountStakes,
            toast: closed.changed ? '✅ Fechada só com as contas planilhadas.' : 'Nenhuma conta pendente.',
            duplicate: false,
          };
        } else {
          const index = args[1] ?? 0;
          card = await this.planOneAccount(
            ctx,
            user.id,
            tipId,
            limpo.text,
            { accountId: args[2] || undefined, name: accountsInText(limpo.text)[index]?.name, index },
            msg!.message_id,
            {
              source: 'telegram',
              sourceType: 'text',
              telegramMessageId: msg!.message_id,
              telegramChatId: String(msg!.chat.id),
            },
          );
        }
        const { prefix, keyboard } = plannedCard(tipId, card);
        await Promise.all([
          editBody(withPrefix(limpo, prefix), keyboard).catch((err) => {
            // Clique repetido num card que já estava certo.
            if (!String(err).includes('message is not modified')) throw err;
          }),
          ctx.answerCbQuery(
            card.duplicate ? `⚠️ Parece duplicada: você planilhou uma igual há pouco.\n${card.toast}` : card.toast,
            card.duplicate ? { show_alert: true } : undefined,
          ),
        ]);
      } catch (err) {
        this.logger.error(...errorArgs('❌ Erro ao planilhar uma conta', err));
        await ctx.answerCbQuery(
          err instanceof BadRequestException
            ? `❌ ${err.message}`
            : '❌ Não deu pra planilhar. Veja o chat ou tente de novo.',
          { show_alert: true },
        );
      } finally {
        this.inFlight.delete(lock);
      }
      return;
    }

    // planilhar_ts é o mesmo Planilhar, só que o arg não é tipId e sim o
    // horário (unix) da mensagem que originou o card — usado pelo fluxo de
    // print, onde a aposta deve ficar com a hora da foto e não a do clique.
    // planilhar_alt:<tipId>:<i> é o Planilhar da casa alternativa da tip
    // ("🔗 Abrir na Stake · 🏷 1,92 …"): grava com a casa, a odd e a stake
    // dela, pra quem recusou a principal ou pegou em outra casa.
    // contas_ok:<tipId> é o Registrar da confirmação por conta: o mesmo
    // Planilhar, sem a confirmação por cima.
    if (
      action === 'planilhar' ||
      action === 'planilhar_ts' ||
      action === 'planilhar_alt' ||
      action === 'contas_ok'
    ) {
      if (!text) {
        await ctx.answerCbQuery('❌ Não consegui ler o texto da mensagem.');
        return;
      }
      const isTs = action === 'planilhar_ts';
      const isAlt = action === 'planilhar_alt';
      // Tip do canal na casa principal: divide entre as contas ativas.
      const splitAccounts = action === 'planilhar' || action === 'contas_ok';
      const tipBody = splitAccounts ? withoutPrefix(body, CONFIRM_RE) : body;
      const tipText = tipBody.text;
      const alt = isAlt ? extractAltHouses(tipText)[args[1] ?? -1] : undefined;
      const betText = isAlt ? altHouseText(tipText, args[1] ?? -1) : tipText;
      if (!betText || (isAlt && !alt)) {
        await ctx.answerCbQuery('❌ Não achei essa casa na mensagem.');
        return;
      }
      // No card de print o args[0] é o timestamp da foto; o tipId (quando o
      // usuário confirmou que é a mesma aposta de uma pendência) vem em
      // args[2]. No card de tip o tipId continua sendo o args[0].
      const linkTipId = isTs ? (args[2] ?? undefined) : (tipId ?? undefined);
      // Com texto, a mensagem existe (o texto saiu dela).
      const previewMessage = msg!;
      const original = previewMessage.reply_to_message;
      const isAudio = original && ('voice' in original || 'audio' in original);
      // Clique duplo no mesmo card criaria duas apostas: a checagem por tip
      // ainda não vê nada gravado quando o segundo callback entra.
      const lock = `planilhar:${previewMessage.chat.id}:${previewMessage.message_id}`;
      if (this.inFlight.has(lock)) {
        await ctx.answerCbQuery('⏳ Já estou planilhando essa aposta.');
        return;
      }
      this.inFlight.add(lock);
      try {
        const user =
          isTs && linkTipId
            ? await this.usersService.findByTelegramUserId(fromId)
            : null;
        if (isTs && linkTipId) {
          const existing =
            user && (await this.betService.findBetByTip(linkTipId, user.id));
          if (existing) {
            await ctx.answerCbQuery('✅ Essa pendência já está planilhada.');
            return;
          }
        }
        const aposta = await this.betTextService.processBetText(
          ctx,
          betText,
          previewMessage.message_id,
          linkTipId,
          isTs && tipId ? new Date(tipId * 1000) : undefined,
          {
            source: 'telegram',
            sourceType: isTs
              ? args[1] === 2 || isAudio
                ? 'audio'
                : 'image'
              : 'text',
            telegramMessageId:
              (isTs ? original?.message_id : undefined) ??
              previewMessage.message_id,
            telegramChatId: String(previewMessage.chat.id),
          },
          !(isTs && !!linkTipId),
          splitAccounts,
        );
        const contas = aposta?.accountStakes?.length ?? 0;
        // Só o caminho "print vinculado a uma pendência" ganha Ver aposta /
        // Desfazer — é o único onde a confirmação do usuário tirou algo do
        // /pendentes e pode precisar ser revertida.
        const vinculado = isTs && !!linkTipId;
        // A tip original ainda aparece como pendente na cópia que o usuário
        // recebeu antes do print — mesmo banner que o /pendentes já marca.
        if (vinculado && user)
          await this.tipFanoutService.markDeliveredMessage(
            user,
            linkTipId,
            'planilhado',
          );
        const novo = withPrefix(
          tipBody,
          vinculado
            ? '✅ PLANILHADO (pendência vinculada)\n\n'
            : alt
              ? `✅ PLANILHADO na ${alt.name}\n\n`
              : contas >= 2
                ? `✅ PLANILHADO · ${contas} contas\n\n`
                : '✅ PLANILHADO\n\n',
        );
        const doneKeyboard = vinculado
          ? {
              inline_keyboard: [
                [{ text: '📊 Ver aposta', url: frontUrl('/bets') }],
                [
                  {
                    text: '↩️ Desfazer',
                    callback_data: `img_desfazer:${tipId ?? 0}:${args[1] ?? 1}:${linkTipId}`,
                  },
                ],
              ],
            }
          : {
              inline_keyboard: [
                [
                  { text: '✅ Planilhado', callback_data: 'done' },
                  ...(aposta?.id
                    ? [{ text: '👁 Ver resposta', callback_data: `ver_aposta:${aposta.id}` }]
                    : []),
                ],
              ],
            };
        // A aposta já está gravada: editar o card e responder o clique são
        // duas idas independentes ao Telegram, então vão juntas.
        if (contas >= 2 && doneKeyboard.inline_keyboard[0]?.[0]?.text === '✅ Planilhado')
          doneKeyboard.inline_keyboard[0][0].text = `✅ Planilhado (${contas})`;
        await Promise.all([
          editBody(novo, doneKeyboard),
          ctx.answerCbQuery(
            aposta?.duplicate.isPotentialDuplicate
              ? '⚠️ Planilhado, mas parece duplicada: você planilhou uma igual há pouco.'
              : contas >= 2 && aposta
                ? accountsAlert(aposta.accountStakes!, aposta, aposta.houseName ?? '')
                : '✅ Planilhado!',
            aposta?.duplicate.isPotentialDuplicate || contas >= 2 ? { show_alert: true } : undefined,
          ),
        ]);
      } catch (err) {
        // O outro clique (em outra instância) já gravou e vai marcar o card.
        if (err instanceof TipAlreadyPlanilhadaException) {
          await ctx.answerCbQuery('✅ Essa aposta já está planilhada.');
          return;
        }
        this.logger.error(...errorArgs('❌ Erro ao planilhar via callback', err));
        await ctx.answerCbQuery(
          '❌ Erro ao planilhar. Veja o chat para detalhes.',
        );
      } finally {
        this.inFlight.delete(lock);
      }
      return;
    }

    // Desfazer do card de print vinculado: apaga a aposta criada, a tip volta
    // pro /pendentes e o card volta a oferecer as duas opções.
    if (action === 'img_desfazer') {
      const [timestamp, sourceType, linkTipId] = args;
      if (!linkTipId || !text) {
        await ctx.answerCbQuery('❌ Referência inválida.');
        return;
      }
      const user = await this.usersService.findByTelegramUserId(fromId);
      if (!user) {
        await ctx.answerCbQuery('❌ Conta não vinculada.');
        return;
      }
      const lock = `img_desfazer:${msg!.chat.id}:${msg!.message_id}`;
      if (this.inFlight.has(lock)) {
        await ctx.answerCbQuery('⏳ Já estou desfazendo.');
        return;
      }
      this.inFlight.add(lock);
      try {
        const removed = await this.betService.deleteBetByTip(
          linkTipId,
          user.id,
        );
        const restaurado = withoutPrefix(body, /^✅ PLANILHADO[^\n]*\n\n/);
        const keyboard = {
          inline_keyboard: [
            [
              {
                text: '🔁 Sim — vincular à pendência',
                callback_data: `planilhar_ts:${timestamp}:${sourceType}:${linkTipId}`,
              },
            ],
            [
              {
                text: '🆕 Não — planilhar como nova',
                callback_data: `planilhar_ts:${timestamp}:${sourceType}`,
              },
            ],
          ],
        };
        await editBody(restaurado, keyboard);
        await ctx.answerCbQuery(
          removed
            ? '↩️ Aposta removida e pendência de volta.'
            : '❌ A aposta não está mais lá — talvez já tenha sido apagada.',
        );
      } catch (err) {
        this.logger.error(...errorArgs('❌ Erro ao desfazer print vinculado', err));
        await ctx.answerCbQuery('❌ Não deu pra desfazer.');
      } finally {
        this.inFlight.delete(lock);
      }
      return;
    }

    if (action === 'editar') {
      if (!text) {
        await ctx.answerCbQuery('❌ Não consegui ler o texto da mensagem.');
        return;
      }
      const currentOdd = extractOddFromText(text);
      const currentLimit = extractLimitFromText(text);
      const currentHouse = extractHouseFromText(text);
      const header = `✏️ Editar aposta #${msg!.message_id}|${isMedia ? 'p' : 't'}|${tipId ?? ''}`;
      const preamble = `${header}\n🏠 ${currentHouse ?? '?'}  ·  🏷 ${currentOdd ?? '?'}  ·  🚦 ${currentLimit ?? 'sem limite'}\n${EDIT_PROMPT_INSTRUCTIONS}\n\n`;
      await ctx.answerCbQuery();
      try {
        await ctx.reply(
          `${preamble}<blockquote expandable>${escapeHtml(text)}</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: { force_reply: true, input_field_placeholder: 'ex.: 3.50 ou limite 60' },
            link_preview_options: { is_disabled: true },
          },
        );
      } catch (err) {
        this.logger.error(...errorArgs('⚠️ Falha ao mandar prompt de edição com blockquote, caindo pra texto simples', err));
        await ctx.reply(`${preamble}${text}`, {
          reply_markup: { force_reply: true, input_field_placeholder: 'ex.: 3.50 ou limite 60' },
          link_preview_options: { is_disabled: true },
        });
      }
      return;
    }

    if (action === 'aposta_caiu') {
      if (!text) {
        await ctx.answerCbQuery('❌ Não consegui ler o texto da mensagem.');
        return;
      }
      if (DISCARDED_BANNER_RE.test(text)) {
        await ctx.answerCbQuery('Já marcado.');
        return;
      }
      const voltarData = tipId !== null ? `voltar:${tipId}` : 'voltar';
      try {
        // Editar o card (Telegram) e tirar a tip do /pendentes (banco) não
        // dependem um do outro: em paralelo, o clique espera a mais lenta das
        // duas em vez da soma.
        await Promise.all([
          editBody(withPrefix(body, DISCARDED_BANNER), {
            inline_keyboard: [[{ text: '↩️ Voltar', callback_data: voltarData }]],
          }),
          tipId !== null
            ? this.usersService
                .findByTelegramUserId(fromId)
                .then((user) => (user ? this.tipsService.dismissTip(tipId, user.id) : undefined))
            : undefined,
        ]);
        await ctx.answerCbQuery('❌ Tip descartada!');
      } catch (err) {
        this.logger.error(...errorArgs('❌ Erro ao descartar tip', err));
        await ctx.answerCbQuery('❌ Erro ao marcar.');
      }
      return;
    }

    if (action === 'voltar') {
      if (!text) {
        await ctx.answerCbQuery();
        return;
      }
      try {
        const restaurado = withoutPrefix(body, DISCARDED_BANNER_RE);
        await editBody(
          restaurado,
          this.tipFanoutService.tipsCopyKeyboard(tipId ?? undefined, restaurado.text),
        );
        if (tipId !== null) {
          const user = await this.usersService.findByTelegramUserId(
            fromId,
          );
          if (user) await this.tipsService.undismissTip(tipId, user.id);
        }
        await ctx.answerCbQuery('↩️ Voltando');
      } catch (err) {
        this.logger.error(...errorArgs('❌ Erro ao voltar', err));
        await ctx.answerCbQuery('❌ Erro ao voltar.');
      }
      return;
    }

    // Paginação da lista do /pendentes: só troca de página, sem mexer em
    // nenhuma tip.
    if (action === 'lista_pagina') {
      const page = args[0] ?? 0;
      const user = await this.usersService.findByTelegramUserId(fromId);
      if (!user) {
        await ctx.answerCbQuery('❌ Conta não vinculada.');
        return;
      }
      try {
        const { text: summaryText, keyboard } =
          await this.pendentesService.buildMessage(user, page);
        await ctx.editMessageText(summaryText, {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          reply_markup: keyboard,
        });
        await ctx.answerCbQuery();
      } catch (err) {
        this.logger.error(...errorArgs('❌ Erro ao trocar página de pendentes', err));
        await ctx.answerCbQuery('❌ Erro ao trocar página.');
      }
      return;
    }

    // Botões da lista compacta do /pendentes — cada linha da lista tem seu
    // próprio Planilhar/Caiu/Editar (com a página atual embutida em
    // args[1], pra continuar na mesma página depois de resolver um item),
    // e resolver um item atualiza a própria mensagem-lista em vez de gerar
    // mensagem nova (é isso que evita poluir o chat de novo).
    if (
      action === 'lista_planilhar' ||
      action === 'lista_conta' ||
      action === 'lista_caiu' ||
      action === 'lista_editar'
    ) {
      if (tipId === null || !Number.isInteger(tipId) || tipId <= 0) {
        await ctx.answerCbQuery('❌ Referência inválida.');
        return;
      }
      const page = args[1] ?? 0;
      const user = await this.usersService.findByTelegramUserId(fromId);
      if (!user) {
        await ctx.answerCbQuery('❌ Conta não vinculada.');
        return;
      }

      if (action === 'lista_editar') {
        const sent = await this.tipFanoutService.resendTipCard(user, tipId);
        await ctx.answerCbQuery(
          sent ? '📤 Reenviado! Edita por lá.' : '❌ Tip não encontrada.',
        );
        return;
      }

      const lock = `${user.id}:${tipId}`;
      if (this.inFlight.has(lock)) {
        await ctx.answerCbQuery('⏳ Já estou processando esse item.');
        return;
      }
      this.inFlight.add(lock);
      let undo: Parameters<PendentesService['buildMessage']>[2];
      try {
        const tip = await this.tipsService.findById(tipId);
        if (!tip) {
          await ctx.answerCbQuery('❌ Tip não encontrada.');
          return;
        }
        const label = extractGameFromText(tip.text) ?? `#${tipId}`;

        // Uma conta só: a tip continua na lista enquanto faltar alguma.
        if (action === 'lista_conta') {
          const delivery = await this.tipsService.findDelivery(tipId, user.id);
          const tipText = delivery?.text ?? tip.text;
          const index = args[2] ?? 0;
          try {
            const r = await this.planOneAccount(
              ctx,
              user.id,
              tipId,
              tipText,
              { accountId: args[3] || undefined, name: accountsInText(tipText)[index]?.name, index },
              delivery?.messageId ?? msg?.message_id,
            );
            await this.tipFanoutService.markDeliveredMessage(user, tipId, 'planilhado', r.betId, r.parts);
            await ctx.answerCbQuery(r.toast);
            // Desfazer apaga a aposta inteira: só na conta que a criou.
            if (r.created) undo = { tipId, kind: 'planilhar', label };
          } catch (err) {
            this.logger.error(...errorArgs('❌ Erro ao planilhar uma conta do /pendentes', err));
            await ctx.answerCbQuery(`❌ ${label}: não deu pra planilhar. Veja a resposta no chat.`);
            return;
          }
          await this.refreshList(ctx, user, page, undo);
          return;
        }

        // Descartar com parte das contas já planilhada: a aposta fica só com elas.
        if (action === 'lista_caiu') {
          const closed = await this.betService.closePendingAccounts(tipId, user.id);
          if (closed?.changed) {
            await this.tipFanoutService.markDeliveredMessage(
              user, tipId, 'planilhado', Number(closed.bet.id), closed.bet.accountStakes,
            );
            await ctx.answerCbQuery(`✅ ${label}: fechada só com as contas planilhadas.`);
            await this.refreshList(ctx, user, page);
            return;
          }
        }

        // Item ja resolvido (clique numa lista antiga, ou segundo clique
        // depois do commit): nao cria nada de novo, so recarrega a lista.
        const existing = await this.betService.findBetByTip(tipId, user.id);
        if (existing) {
          await ctx.answerCbQuery(`✅ ${label} já está planilhada.`);
          await this.refreshList(ctx, user, page);
          return;
        }

        if (action === 'lista_caiu') {
          const marked = await this.tipsService.dismissTip(tipId, user.id);
          await this.tipFanoutService.markDeliveredMessage(user, tipId, 'caiu');
          await ctx.answerCbQuery(
            marked ? `❌ ${label}: descartada.` : 'Já estava descartada.',
          );
          if (marked) undo = { tipId, kind: 'caiu', label };
        } else {
          try {
            // msg aqui é a mensagem-lista do /pendentes, não a tip entregue no
            // DM do usuário — usa o messageId salvo em saveDelivery (a cópia
            // individual que o usuário recebeu) pra confirmação sair como
            // reply da aposta, e não da lista. Sem delivery salva (tip antiga),
            // cai pro comportamento anterior em vez de não responder nada.
            const delivery = await this.tipsService.findDelivery(
              tipId,
              user.id,
            );
            // Texto da entrega, não o do canal: é nele que está a
            // "🎯 Recomendação de aposta" que o usuário viu na DM.
            const aposta = await this.betTextService.processBetText(
              ctx,
              delivery?.text ?? tip.text,
              delivery?.messageId ?? msg?.message_id,
              tipId,
              undefined,
              undefined,
              false,
              true,
            );
            await this.tipFanoutService.markDeliveredMessage(
              user,
              tipId,
              'planilhado',
              aposta?.id,
              aposta?.accountStakes,
            );
            await ctx.answerCbQuery(`✅ ${label} planilhada!`);
            undo = { tipId, kind: 'planilhar', label };
          } catch (err) {
            if (err instanceof TipAlreadyPlanilhadaException) {
              await ctx.answerCbQuery(`✅ ${label} já está planilhada.`);
              await this.refreshList(ctx, user, page);
              return;
            }
            // processBetText ja respondeu no chat com o motivo; o toast so
            // aponta pra la, mas o log guarda a causa.
            this.logger.error(...errorArgs('❌ Erro ao planilhar do /pendentes', err));
            await ctx.answerCbQuery(
              `❌ ${label}: não deu pra planilhar. Veja a resposta no chat.`,
            );
            return;
          }
        }
      } finally {
        this.inFlight.delete(lock);
      }

      await this.refreshList(ctx, user, page, undo);
      return;
    }

    // Desfazer da ultima acao da lista: apaga a aposta criada ou remove a
    // marcacao de caiu — nos dois casos a tip volta a aparecer em /pendentes.
    if (action === 'lista_desfazer') {
      if (tipId === null || !Number.isInteger(tipId) || tipId <= 0) {
        await ctx.answerCbQuery('❌ Referência inválida.');
        return;
      }
      const page = args[1] ?? 0;
      const wasCaiu = args[2] === 1;
      const user = await this.usersService.findByTelegramUserId(fromId);
      if (!user) {
        await ctx.answerCbQuery('❌ Conta não vinculada.');
        return;
      }
      const lock = `${user.id}:${tipId}`;
      if (this.inFlight.has(lock)) {
        await ctx.answerCbQuery('⏳ Já estou processando esse item.');
        return;
      }
      this.inFlight.add(lock);
      try {
        if (wasCaiu) {
          await this.tipsService.undismissTip(tipId, user.id);
          await ctx.answerCbQuery('↩️ Voltou pra pendentes.');
        } else {
          const removed = await this.betService.deleteBetByTip(tipId, user.id);
          await ctx.answerCbQuery(
            removed
              ? '↩️ Aposta removida e tip de volta em pendentes.'
              : '❌ A aposta não está mais lá — talvez já tenha sido apagada.',
          );
        }
        // A cópia no privado tinha ganhado o banner; volta a ser pendente.
        await this.tipFanoutService.markDeliveredMessage(user, tipId, 'pendente');
      } catch (err) {
        this.logger.error(...errorArgs('❌ Erro ao desfazer', err));
        await ctx.answerCbQuery('❌ Não deu pra desfazer.');
      } finally {
        this.inFlight.delete(lock);
      }
      await this.refreshList(ctx, user, page);
      return;
    }
  }
}
