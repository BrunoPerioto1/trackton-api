import { Body, Controller, Headers, HttpCode, HttpException, HttpStatus, Inject, Logger, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Telegraf } from 'telegraf';
import { errorArgs } from '../common/utils/log';
import { sameSecret } from '../common/utils/same-secret';
import { ASK_BOT } from './ask-bot.provider';
import { BetAskService } from './bet-ask.service';

interface AskUpdate {
  message?: { text?: string; chat?: { type?: string }; from?: { id: number } };
  callback_query?: { id: string; data?: string; from: { id: number } };
}

/** Webhook do bot da pergunta. Só entende /start e os dois botões. */
@ApiExcludeController()
@Controller('telegram/ask')
export class AskBotController {
  private readonly logger = new Logger(AskBotController.name);

  constructor(
    @Inject(ASK_BOT) private readonly bot: Telegraf | null,
    private readonly service: BetAskService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async handle(
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() update: AskUpdate,
  ): Promise<string> {
    if (!this.bot || !sameSecret(secret, process.env.TELEGRAM_WEBHOOK_SECRET))
      throw new HttpException('Forbidden', HttpStatus.FORBIDDEN);
    try {
      const click = update.callback_query;
      const tapped = click?.data?.match(/^(sim|nao):(\d{1,15})$/);
      if (click && tapped) {
        const { text, alert } = await this.service.answer(click.from.id, Number(tapped[2]), tapped[1] as 'sim' | 'nao');
        await this.bot.telegram.answerCbQuery(click.id, text, { show_alert: alert });
      } else if (update.message?.chat?.type === 'private' && update.message.from) {
        const { id } = update.message.from;
        await this.bot.telegram.sendMessage(id, await this.service.welcome(id));
      }
    } catch (err) {
      // 200 mesmo assim: reentrega do Telegram não conserta nada aqui, e o
      // toque já gravado não pode ser repetido.
      this.logger.error(...errorArgs('Erro no bot da pergunta', err));
    }
    return 'ok';
  }
}
