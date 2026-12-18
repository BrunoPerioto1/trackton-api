import { Injectable, Logger } from '@nestjs/common';
import type { Context } from 'telegraf';
import { BetSlipParserService } from '../bet-slip/bet-slip-parser.service';
import { ADMIN_ROLE_ID } from '../common/guards/admin.guard';
import { UsersService } from '../users/users.service';
import { SharpOddsError } from './pinnodds.client';
import { sourceFailureText, valueMessage } from './value-message.util';
import { ValueService } from './value.service';

// "vale", "Vale?", "vale 99play": só no começo da legenda.
const VALUE_CAPTION = /^\s*\/?vale(?![\p{L}\p{N}])/iu;
export const isValueCaption = (caption: string | undefined) =>
  VALUE_CAPTION.test(caption ?? '');

interface ValuePhoto {
  message_id: number;
  photo: { file_id: string; width: number; height: number }[];
}

/** Print com a legenda "vale": responde EV e stake. Não grava nada. */
@Injectable()
export class ValuePhotoService {
  private readonly logger = new Logger(ValuePhotoService.name);

  constructor(
    private readonly users: UsersService,
    private readonly slips: BetSlipParserService,
    private readonly value: ValueService,
  ) {}

  /**
   * Devolve false pra quem não tem acesso, e o print segue o fluxo de sempre.
   * Só admin por enquanto: a cota de consultas é uma só pro bot inteiro.
   */
  async handle(ctx: Context, msg: ValuePhoto): Promise<boolean> {
    const user =
      ctx.from && (await this.users.findByTelegramUserId(ctx.from.id));
    if (!user || Number(user.roleId) !== ADMIN_ROLE_ID) return false;

    const notice = await ctx.reply('⏳ Comparando com a Pinnacle…', {
      reply_parameters: { message_id: msg.message_id },
    });
    const text = await this.answer(ctx, msg, Number(user.stake)).catch(
      (err: Error) => {
        if (err instanceof SharpOddsError)
          return `⚠️ ${sourceFailureText(err.reason)}`;
        this.logger.error(
          `[VALE] message_id=${msg.message_id}: ${err.message}`,
        );
        return '❌ Não consegui analisar esse print agora. Tente de novo em instantes.';
      },
    );
    await ctx.telegram.editMessageText(
      notice.chat.id,
      notice.message_id,
      undefined,
      text,
    );
    return true;
  }

  private async answer(
    ctx: Context,
    msg: ValuePhoto,
    bankroll: number,
  ): Promise<string> {
    // O Telegram manda os tamanhos em ordem; o maior é o que a IA lê melhor.
    const largest = msg.photo.reduce((a, b) =>
      b.width * b.height > a.width * a.height ? b : a,
    );
    const link = await ctx.telegram.getFileLink(largest.file_id);
    const res = await fetch(link.href);
    if (!res.ok) throw new Error(`download ${res.status}`);
    const slip = await this.slips.extractBetFromImage({
      imageBuffer: Buffer.from(await res.arrayBuffer()),
      mimeType: /\.png($|\?)/i.test(link.href) ? 'image/png' : 'image/jpeg',
    });

    const missing = [
      !slip.evento && 'jogo',
      !slip.esporte && 'esporte',
      !slip.mercado && 'mercado',
      !(slip.odd && slip.odd > 1) && 'odd',
    ].filter(Boolean);
    if (missing.length)
      return `⚠️ Não identifiquei: ${missing.join(', ')}.\n\nMande o print com a seleção já marcada no bilhete.`;

    const bet = {
      game: slip.evento!,
      sport: slip.esporte!,
      market: slip.mercado!,
      odd: slip.odd!,
    };
    const result = await this.value.check(bet);
    return valueMessage(bet, result, bankroll > 0 ? bankroll : null);
  }
}
