import type { MessageEntity } from 'telegraf/types';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Telegraf } from 'telegraf';
import { TELEGRAM_BOT } from './telegram-bot.provider';
import { TipsRepository } from '../infra/repository/tips.repository';
import { UsersRepository } from '../infra/repository/users.repository';
import { DISCARDED_BANNER, withPrefix, type Body } from './utils/tip-text.util';
import { tipsCopyKeyboard } from './utils/tip-keyboard.util';
import { errorArgs } from '../common/utils/log';
import type { TipId } from '../db_types/Tips';
import type { UserId } from '../db_types/Users';

export type DeliveryState =
  | { kind: 'planilhado'; betId?: number; houseName?: string | null }
  | { kind: 'caiu' }
  | { kind: 'pendente' };

/**
 * Deixa a cópia da tip no privado (tip_deliveries) igual ao estado dela, seja
 * qual for o lugar onde o usuário resolveu: botão da própria mensagem, lista
 * do /pendentes ou a tela de Tips do app. Mora no módulo do bot (e não no
 * fan-out) porque o TipsService do app também precisa, e o TelegramModule
 * inteiro importa o TipsModule.
 */
@Injectable()
export class TipDeliverySyncService {
  private readonly logger = new Logger(TipDeliverySyncService.name);

  constructor(
    @Inject(TELEGRAM_BOT) private readonly bot: Telegraf,
    private readonly tipsRepository: TipsRepository,
    private readonly usersRepository: UsersRepository,
  ) {}

  /**
   * Sem delivery salva (tip antiga) ou sem Telegram vinculado não tem o que
   * editar: segue sem erro. Falha do Telegram (mensagem apagada, mais de 48h)
   * só vai pro log — quem chamou já gravou o que importava.
   */
  async sync(
    user: { id: number; telegramUserId?: number | null },
    tipId: number,
    state: DeliveryState,
  ) {
    try {
      const telegramUserId =
        user.telegramUserId ??
        (await this.usersRepository.findById(user.id as UserId))
          ?.telegramUserId;
      if (!telegramUserId) return;
      const delivery = await this.tipsRepository.findDelivery(
        tipId as TipId,
        user.id as UserId,
      );
      if (!delivery) return;

      const body: Body<MessageEntity> = {
        text: delivery.text,
        entities: (delivery.entities ?? undefined) as
          | MessageEntity[]
          | undefined,
      };
      let novo = body;
      let keyboard;
      if (state.kind === 'caiu') {
        novo = withPrefix(body, DISCARDED_BANNER);
        keyboard = {
          inline_keyboard: [
            [{ text: '↩️ Voltar', callback_data: `voltar:${tipId}` }],
          ],
        };
      } else if (state.kind === 'planilhado') {
        const casa = state.houseName ? ` na ${state.houseName}` : '';
        novo = withPrefix(body, `✅ PLANILHADO${casa}\n\n`);
        keyboard = {
          inline_keyboard: [
            [
              { text: '✅ Planilhado', callback_data: 'done' },
              ...(state.betId
                ? [
                    {
                      text: '👁 Ver resposta',
                      callback_data: `ver_aposta:${state.betId}`,
                    },
                  ]
                : []),
            ],
          ],
        };
      } else {
        keyboard = tipsCopyKeyboard(tipId, delivery.text);
      }

      if (delivery.hasMedia)
        await this.bot.telegram.editMessageCaption(
          telegramUserId,
          delivery.messageId,
          undefined,
          novo.text,
          {
            caption_entities: novo.entities,
            reply_markup: keyboard,
          },
        );
      else
        await this.bot.telegram.editMessageText(
          telegramUserId,
          delivery.messageId,
          undefined,
          novo.text,
          {
            entities: novo.entities,
            reply_markup: keyboard,
          },
        );
    } catch (err) {
      // Mesmo estado de antes (clique repetido): nada a corrigir.
      if (String(err).includes('message is not modified')) return;
      this.logger.error(
        ...errorArgs(
          `⚠️ Não foi possível atualizar a mensagem da tip no Telegram (tipId=${tipId})`,
          err,
        ),
      );
    }
  }
}
