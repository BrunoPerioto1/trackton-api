import type { AccountStake } from '../db_types/Bet';
import type { MessageEntity } from 'telegraf/types';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Telegraf } from 'telegraf';
import { TELEGRAM_BOT } from './telegram-bot.provider';
import { UsersService } from '../users/users.service';
import { TipsService } from '../tips/tips.service';
import { TipsGroupService } from './tips-group.service';
import { forEachWithConcurrency } from '../common/utils/concurrency';
import {
  extractLimitFromText,
  extractOddFromText,
  extractPercent,
  isAvisoMessage,
} from './utils/tip-extractors.util';
import {
  TIP_BOILERPLATE_PATTERNS,
  compactTipText,
  stripBoilerplateParagraphs,
  tidyLinkEntities,
  withPrefix,
  DISCARDED_BANNER,
} from './utils/tip-text.util';
import { errorArgs } from '../common/utils/log';
import { entersFull, personalOverloadLine } from './utils/overload-note.util';
import { HouseService } from '../house/house.service';
import { HouseAccountService } from '../house/house-account.service';
import { allocateStake, isMultiAccount, totalLimit, type ActiveAccount } from '../house/house-accounts.util';
import { accountsLine } from './utils/tip-keyboard.util';
import { withSlipParams } from './utils/slip-link.util';
import { refusedHouseDecision, refusedHouseLine } from './utils/refused-house.util';
import { tipsCopyKeyboard } from './utils/tip-keyboard.util';
import { TipDeliverySyncService } from './tip-delivery-sync.service';
import { RetryError, describeError, withTelegramRetry } from './utils/telegram-retry.util';

// DMs ao mesmo tempo no fan-out. O Telegram aceita ~30/s por bot; 8 em voo
// deixa folga pro resto do bot continuar respondendo.
const FANOUT_CONCURRENCY = 8;

// Mesma regra do UsersService.getUserStake: zero ou vazio é "sem banca".
const bancaDefinida = (stake: number | string | null | undefined) =>
  stake != null && Number(stake) > 0 ? Number(stake) : null;

const NO_BANKROLL_LINE =
  '🎯 Defina a banca: /stake VALOR';

// Tudo que envolve entregar uma tip pro DM individual de cada usuário: o
// fan-out ao vivo (quando a tip chega no grupo), o reenvio avulso de um item
// (botão "✏️ Editar" da lista do /pendentes) e a edição posterior dessa
// mensagem quando o usuário resolve pela lista em vez de clicar nela direto.
@Injectable()
export class TipFanoutService {
  private readonly logger = new Logger(TipFanoutService.name);

  constructor(
    @Inject(TELEGRAM_BOT) private readonly bot: Telegraf,
    private readonly usersService: UsersService,
    private readonly tipsService: TipsService,
    private readonly tipsGroup: TipsGroupService,
    private readonly houseService: HouseService,
    private readonly deliverySync: TipDeliverySyncService,
    private readonly accountService: HouseAccountService,
  ) {}

  isTipsGroup(chatId: number): boolean {
    return this.tipsGroup.isTipsGroup(chatId);
  }

  // O teclado sai do texto da cópia: casa alternativa ganha o próprio
  // Planilhar, casa recusada perde o dela (ver tip-keyboard.util).
  tipsCopyKeyboard(tipId?: number, text?: string) {
    return tipsCopyKeyboard(tipId, text);
  }

  // Fan-out: dado o texto de uma tip postada no grupo Tips (chatId/messageId
  // dessa mensagem), extrai a %, e manda uma cópia com botão próprio de
  // Planilhar para cada usuário vinculado cujo filtro de % é satisfeito.
  // Mensagens de SOBRECARGA/AVISO passam mesmo sem % (mas sem recomendação,
  // já que não há % pra converter pela banca do usuário). Quando há %, cada
  // cópia leva sua própria "Recomendação de aposta" (banca do usuário × % da
  // tip, limitada pelo 🚦/limite do texto), em negrito. `entities` são os
  // links/formatação da mensagem original (ex.: "Clique AQUI" → text_link) —
  // sempre reconstruímos o texto (tira boilerplate, acrescenta recomendação),
  // então as entidades precisam ser realinhadas junto — senão a cópia perde
  // todo link/formatação.
  async handleTipsMessage(
    text: string,
    chatId: number,
    messageId: number,
    hasMedia: boolean,
    entities?: MessageEntity[],
  ) {
    const rawPercent = extractPercent(text);
    const isAviso = isAvisoMessage(text);
    // AVISO/SOBRECARGA só tem o que planilhar quando é uma tip de verdade
    // (com odd), não um comunicado puro ("envio finalizado, boa noite" etc.)
    // — sem odd não tem como calcular nada, então nem mostra os botões nem
    // finge que tem uma % válida (o "0.98%" que às vezes aparece solto numa
    // frase de aviso não é uma recomendação real).
    const hasOdd = extractOddFromText(text) !== null;
    const showKeyboard = !isAviso || hasOdd;
    const percent = showKeyboard ? rawPercent : null;
    this.logger.log(
      `📨 handleTipsMessage: percent=${percent} isAviso=${isAviso} hasMedia=${hasMedia} showKeyboard=${showKeyboard}`,
    );
    if (rawPercent === null && !isAviso) return;

    const { tip, created } = await this.tipsService.recordTip({
      chatId,
      messageId,
      text,
      percent,
      isAviso,
      hasMedia,
      entities: entities ?? null,
    });
    // Reentrega do webhook (o Telegram repete quando a resposta demora): a
    // primeira entrega já fez o fan-out, repetir mandaria a DM duas vezes.
    if (!created) {
      this.logger.log(`📨 handleTipsMessage: tip ${tip.id} já registrada, fan-out ignorado`);
      return;
    }

    const users = await this.usersService.getUsersForTipsFanout();
    const limit = extractLimitFromText(text);
    const { text: baseText, entities: baseEntities } =
      stripBoilerplateParagraphs(text, tidyLinkEntities(text, entities), TIP_BOILERPLATE_PATTERNS);

    // Casa principal da tip, pra quem recusou ela no Perfil.
    const house = await this.houseService.findHouseFromText(text).catch(() => null);

    // Múltiplas contas na casa da tip, de todo mundo de uma vez.
    const accountsByUser = await this.accountService
      .activeByUser(house?.id)
      .catch(() => new Map<number, ActiveAccount[]>());

    const destinatarios = users.filter(
      (user) =>
        (percent === null ||
          user.minPercentFilter === null ||
          percent >= Number(user.minPercentFilter)) &&
        refusedHouseDecision(house?.id, user) !== 'skip',
    );

    // Em paralelo, com teto: um de cada vez, a última DM chegava segundos
    // depois da primeira. Cada envio já trata o próprio erro.
    await forEachWithConcurrency(destinatarios, FANOUT_CONCURRENCY, async (user) => {
      // Falha na checagem não é "saiu do grupo": grava e segue sem enviar
      // (antes pulava o usuário sem deixar rastro).
      let stillMember: boolean;
      try {
        stillMember = await this.tipsGroup.isMember(user.telegramUserId as number);
      } catch (err) {
        await this.recordFailure(tip.id, user, 'membro', err);
        return;
      }
      if (!stillMember) return;

      await this.sendTipCopyToUser(
        user,
        tip,
        chatId,
        messageId,
        hasMedia,
        baseText,
        baseEntities,
        text,
        limit,
        showKeyboard,
        refusedHouseDecision(house?.id, user) === 'warn' ? house?.name : undefined,
        accountsByUser.get(user.id) ?? [],
      );
    });
  }

  // Manda a cópia individual de uma tip (com recomendação de aposta calculada
  // pra banca/filtro do usuário) — usado tanto pelo fan-out ao vivo quanto
  // pelo reenvio avulso de um item do /pendentes (resendTipCard). `tip` só
  // precisa de id e percent; texto/casa/odd sempre vêm recalculados a partir
  // de baseText/originalText, nunca de campos extras da tip.
  async sendTipCopyToUser(
    // `stake` vem pronto do fan-out (a query já traz); o reenvio avulso não
    // tem e busca.
    user: {
      id: number;
      telegramUserId: number | null;
      stake?: number | string | null;
      hasVpn?: boolean;
      hasCrypto?: boolean;
    },
    tip: { id: number; percent: number | null; text?: string; createdAt?: Date },
    chatId: number,
    messageId: number,
    hasMedia: boolean,
    baseText: string,
    baseEntities: MessageEntity[] | undefined,
    originalText: string,
    limit: number | null,
    showKeyboard = true,
    // Casa que o usuário recusou no Perfil (modo aviso): vai no fim da cópia.
    refusedHouseName?: string,
    // Contas ativas do usuário na casa da tip. Sem isso (reenvio avulso) busca.
    accounts?: ActiveAccount[],
  ) {
    // NUMERIC do Postgres volta como string via pg — mesmo pra uma tip que
    // acabou de ser inserida com um number — então normaliza antes de fazer
    // conta com isso (division/toFixed em cima de string não estoura, mas
    // .toFixed(2) e comparações mais adiante esperam number de verdade).
    const percent = tip.percent !== null ? Number(tip.percent) : null;
    // Banca antes de enxugar: a linha de outra casa ("2,38 @1,95 link") ganha
    // a stake dela (banca × % dela) e o lucro.
    let userStake: number | null = null;
    try {
      userStake = 'stake' in user ? bancaDefinida(user.stake) : await this.usersService.getUserStake(user.id);
    } catch (err) {
      this.logger.warn(`Banca indisponível (userId=${user.id}): ${String(err)}`);
    }
    // Sobrecarga: o que este usuário já tem na aposta. Conta só o que ele
    // planilhou nas entradas anteriores — a que o filtro de % cortou ou que
    // ele não pegou não entra. Falha aqui não pode segurar a tip.
    const overload = await this.tipsService
      .overloadForUser(
        user.id,
        { id: tip.id, text: tip.text ?? originalText, percent, createdAt: tip.createdAt ?? new Date() },
        limit,
        userStake,
      )
      .catch((err: Error) => {
        this.logger.warn(`Sobrecarga indisponível (tip ${tip.id}, userId=${user.id}): ${err.message}`);
        return null;
      });
    // Cópia enxuta: corta o que ninguém relê (ADM, 🆓, limite "??", URL crua…).
    ({ text: baseText, entities: baseEntities } = compactTipText(
      baseText,
      baseEntities,
      userStake,
      overload ? (note) => personalOverloadLine(note, overload) : undefined,
    ));
    let outgoingText = baseText;
    let outgoingEntities: MessageEntity[] | undefined = baseEntities;
    try {
      if (accounts === undefined) {
        const house = await this.houseService.findHouseFromText(originalText).catch(() => null);
        accounts = await this.accountService.active(user.id, house?.id).catch(() => []);
      }
      // Múltiplas contas: o 🚦 vale em cada conta ativa, mas a conta seguinte
      // só entra quando a 🎯 passa do limite de uma. Aí a cópia ganha a linha
      // 👥 (quanto vai em cada), que troca o Planilhar por "Planilhar nas N
      // contas" (o teclado sai do texto). Cabendo numa conta, nada muda.
      const perAccount = limit;
      const multi = isMultiAccount(accounts) && perAccount !== null;
      if (percent !== null && userStake === null) {
        // Sem banca não existe recomendação: o Planilhar pede o /stake em vez
        // de gravar uma stake calculada sobre um valor inventado.
        outgoingText = `${baseText}\n\n${NO_BANKROLL_LINE}`;
      } else if (percent !== null && userStake !== null) {
        let recommendedStake = (percent / 100) * userStake;
        const cap = multi ? totalLimit(perAccount, accounts.length) : limit;
        if (cap !== null)
          recommendedStake = Math.min(recommendedStake, cap);
        // Já pegou entrada anterior deste lado: só o que falta pra regra
        // (0 = não entrar: regra atingida, abaixo do mínimo ou o outro lado
        // da Super Odd).
        if (overload && !entersFull(overload.reason) && overload.remainingStake !== null)
          recommendedStake = overload.remainingStake;
        if (multi) {
          const parts = allocateStake(Number(recommendedStake.toFixed(2)), accounts, perAccount);
          if (parts.length >= 2) baseText = `${baseText}\n${accountsLine(parts)}`;
          outgoingText = baseText;
        }

        const recommendationValue = recommendedStake
          .toFixed(2)
          .replace('.', ',');
        const recommendationLine = `🎯 Apostar R$ ${recommendationValue}`;
        outgoingEntities = [
          ...(baseEntities ?? []),
          {
            type: 'bold',
            offset: baseText.length + 2,
            length: recommendationLine.length,
          },
        ];

        const odd = extractOddFromText(originalText);
        // R$ 0,00 é "não entrar" (sobrecarga): lucro de zero só confunde.
        if (odd !== null && recommendedStake > 0) {
          const lucroValue = (recommendedStake * odd - recommendedStake)
            .toFixed(2)
            .replace('.', ',');
          const lucroLine = `💰 Lucro R$ ${lucroValue}`;
          outgoingText = `${baseText}\n\n${recommendationLine}\n${lucroLine}`;
          outgoingEntities.push({
            type: 'bold',
            offset: baseText.length + 2 + recommendationLine.length + 1,
            length: lucroLine.length,
          });
        } else {
          outgoingText = `${baseText}\n\n${recommendationLine}`;
        }
        this.logger.log(
          `🎯 Recomendação calculada (userId=${user.id}, telegramUserId=${user.telegramUserId}): banca=${userStake} percent=${percent} limit=${limit} contas=${accounts.length} -> R$${recommendationValue}`,
        );
      }

      if (refusedHouseName) {
        const line = refusedHouseLine(refusedHouseName);
        outgoingEntities = [
          ...(outgoingEntities ?? []),
          { type: 'bold', offset: outgoingText.length + 2, length: line.length },
        ];
        outgoingText = `${outgoingText}

${line}`;
      }

      // Valor e odd no link da casa, pra extensão preencher o bilhete.
      outgoingEntities = withSlipParams(outgoingText, outgoingEntities);

      // Casa recusada com aviso: a cópia já chega descartada (some do
      // /pendentes), com o Voltar pra quem apostar mesmo assim. A delivery
      // guarda o texto sem o selo, igual a uma descartada pelo botão.
      const autoDiscard = showKeyboard && !!refusedHouseName;
      const shown = autoDiscard
        ? withPrefix({ text: outgoingText, entities: outgoingEntities }, DISCARDED_BANNER)
        : { text: outgoingText, entities: outgoingEntities };
      const keyboard = autoDiscard
        ? { inline_keyboard: [[{ text: '↩️ Voltar', callback_data: `voltar:${tip.id}` }]] }
        : showKeyboard
          ? this.tipsCopyKeyboard(tip.id, outgoingText)
          : undefined;
      const sent = await withTelegramRetry(() =>
        hasMedia
          ? this.bot.telegram.copyMessage(
              user.telegramUserId as number,
              chatId,
              messageId,
              {
                caption: shown.text,
                caption_entities: shown.entities,
                reply_markup: keyboard,
              },
            )
          : this.bot.telegram.sendMessage(
              user.telegramUserId as number,
              shown.text,
              {
                entities: shown.entities,
                reply_markup: keyboard,
              },
            ),
      );

      // Sem botão não tem o que resolver depois (nem Planilhar nem Caiu),
      // então nem faz sentido guardar delivery pra essa cópia.
      if (showKeyboard) {
        // Guarda essa cópia (texto/entidades exatos) pra dar pra editar depois
        // — é o que permite o /pendentes marcar "✅ PLANILHADO"/"❌ DESCARTADA"
        // direto na mensagem que o usuário recebeu, mesmo resolvendo pela lista
        // em vez de clicar na mensagem original.
        await this.tipsService.saveDelivery({
          tipId: tip.id,
          userId: user.id,
          messageId: sent.message_id,
          hasMedia,
          text: outgoingText,
          entities: outgoingEntities ?? null,
        });
        if (autoDiscard) await this.tipsService.dismissTip(tip.id, user.id);
      }
    } catch (err) {
      await this.recordFailure(tip.id, user, 'envio', err);
    }
  }

  // Log + linha no banco (tip_delivery_failures): o log da Vercel some em ~1h.
  private async recordFailure(
    tipId: number,
    user: { id: number; telegramUserId: number | null },
    stage: 'membro' | 'envio',
    err: unknown,
  ) {
    const cause = err instanceof RetryError ? err.cause : err;
    const attempts = err instanceof RetryError ? err.attempts : 1;
    this.logger.error(
      ...errorArgs(
        `⚠️ Tip ${tipId} não chegou ao usuário (${stage}, ${attempts} tentativa(s), telegramUserId=${user.telegramUserId})`,
        cause,
      ),
    );
    await this.tipsService
      .recordDeliveryFailure({ tipId, userId: user.id, stage, error: describeError(cause), attempts })
      .catch((e: Error) => this.logger.warn(`falha da tip ${tipId} não foi gravada: ${e.message}`));
  }

  // Reenvia uma única tip (a pedido do botão "✏️ Editar" da lista) como o
  // card completo de sempre — reaproveita sendTipCopyToUser, então ganha o
  // mesmo Planilhar/Editar/Aposta Caiu que a tip teria tido na hora que
  // chegou no grupo.
  async resendTipCard(
    user: { id: number; telegramUserId: number | null },
    tipId: number,
  ): Promise<boolean> {
    const tip = await this.tipsService.findById(tipId);
    if (!tip) return false;

    const { text: baseText, entities: baseEntities } =
      stripBoilerplateParagraphs(
        tip.text,
        // Gravadas do próprio update do Telegram (recordTip): são MessageEntity.
        tidyLinkEntities(tip.text, (tip.entities ?? undefined) as MessageEntity[] | undefined),
        TIP_BOILERPLATE_PATTERNS,
      );
    const limit = extractLimitFromText(tip.text);
    await this.sendTipCopyToUser(
      user,
      tip,
      tip.chatId,
      tip.messageId,
      tip.hasMedia,
      baseText,
      baseEntities,
      tip.text,
      limit,
    );
    return true;
  }

  // Marca o banner "✅ PLANILHADO"/"❌ DESCARTADA" na cópia que o usuário
  // recebeu quando ele resolve por outro lugar (lista do /pendentes, print
  // vinculado), ou devolve o card pro estado pendente ('pendente', no
  // Desfazer). Sem delivery salva não tem o que editar.
  async markDeliveredMessage(
    user: { id: number; telegramUserId: number | null },
    tipId: number,
    kind: 'planilhado' | 'caiu' | 'pendente',
    betId?: number,
    /** Contas da aposta: com alguma pendente, o card mostra as que faltam. */
    parts?: AccountStake[] | null,
  ) {
    if (!user.telegramUserId) return;
    await this.deliverySync.sync(
      user,
      tipId,
      kind === 'planilhado' ? { kind, betId, parts } : { kind },
    );
  }
}
