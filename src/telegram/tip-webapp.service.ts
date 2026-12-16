import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Telegraf } from 'telegraf';
import type { MessageEntity } from 'telegraf/types';
import { TELEGRAM_BOT } from './telegram-bot.provider';
import { UsersService } from '../users/users.service';
import { TipsService } from '../tips/tips.service';
import { BetService } from '../bet/bet.service';
import { HouseService } from '../house/house.service';
import { telegramUserFromInitData } from './utils/webapp-init-data.util';
import {
  applyTipEdit,
  limitChanged,
  recalcRecommendation,
  tipEditError,
  type TipEditChanges,
} from './utils/tip-edit.util';
import {
  extractHouseFromText,
  extractLimitFromText,
  extractOddFromText,
} from './utils/tip-extractors.util';
import { remapEntities } from './utils/tip-text.util';
import { withSlipParams } from './utils/slip-link.util';
import { tipsCopyKeyboard } from './utils/tip-keyboard.util';
import { errorArgs } from '../common/utils/log';

export interface TipWebAppView {
  tipId: number;
  text: string;
  house: string | null;
  odd: number | null;
  limit: number | null;
  /** Casa cadastrada que bate com o 🏠 da cópia (null se nenhuma bate). */
  houseId: number | null;
  /** Casas ativas pro seletor (o CasaSheet do site). */
  houseOptions: { id: number; name: string }[];
  /** Apostas do usuário por casa: as "usadas recentemente" do seletor. */
  houseCounts: Record<number, number>;
  houses: string[];
}

// Sem nulos e sem repetir nome (sem diferença de maiúscula), na ordem.
function uniqueNames(names: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  return names.filter((name): name is string => {
    if (!name) return false;
    const key = name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Mini App do ✏️ Editar: a mesma edição do prompt de texto (odd, limite,
 * casa), feita numa tela. Quem abriu é provado pelo initData assinado pelo
 * Telegram; a cópia a editar é a entrega salva daquele usuário.
 */
@Injectable()
export class TipWebAppService {
  private readonly logger = new Logger(TipWebAppService.name);

  constructor(
    @Inject(TELEGRAM_BOT) private readonly bot: Telegraf,
    private readonly usersService: UsersService,
    private readonly tipsService: TipsService,
    private readonly betService: BetService,
    private readonly houseService: HouseService,
  ) {}

  /** `Authorization: tma <initData>`, a convenção dos Mini Apps. */
  async authenticate(authorization: string | undefined) {
    const initData = authorization?.startsWith('tma ')
      ? authorization.slice(4)
      : '';
    const telegramUserId = telegramUserFromInitData(
      initData,
      process.env.TELEGRAM_BOT_TOKEN ?? '',
    );
    if (!telegramUserId)
      throw new UnauthorizedException('Abra pelo botão ✏️ da tip no Telegram.');
    const user = await this.usersService.findByTelegramUserId(telegramUserId);
    if (!user)
      throw new ForbiddenException(
        'Seu Telegram não está vinculado. Use /vincular no bot.',
      );
    return { userId: user.id, telegramUserId };
  }

  async view(
    authorization: string | undefined,
    tipId: number,
  ): Promise<TipWebAppView> {
    const { userId } = await this.authenticate(authorization);
    const delivery = await this.editableDelivery(tipId, userId);
    const house = extractHouseFromText(delivery.text);
    const [all, houseCounts, houseId] = await Promise.all([
      this.houseService.getAllHouses(),
      this.houseService.getBetCountsByHouse(userId),
      this.houseService.resolveHouseIdFromText(delivery.text),
    ]);
    const houseOptions = all
      .filter((h) => h.active !== false)
      .map((h) => ({ id: h.id, name: h.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return {
      tipId,
      text: delivery.text,
      house,
      houseId: houseId ?? null,
      odd: extractOddFromText(delivery.text),
      limit: extractLimitFromText(delivery.text),
      houseOptions,
      houseCounts,
      // Lista de nomes da primeira versão da tela, até ela sair do ar.
      houses: uniqueNames([house, ...houseOptions.map((h) => h.name)]),
    };
  }

  async edit(
    authorization: string | undefined,
    tipId: number,
    changes: TipEditChanges,
  ): Promise<{ text: string; changed: boolean }> {
    const { userId, telegramUserId } = await this.authenticate(authorization);
    const delivery = await this.editableDelivery(tipId, userId);

    const invalid = tipEditError(changes);
    if (invalid) throw new BadRequestException(invalid);

    let text = applyTipEdit(delivery.text, changes);
    if (changes.odd != null || changes.limit != null) {
      const banca = limitChanged(delivery.text, text)
        ? await this.usersService.getUserStake(userId)
        : null;
      text = recalcRecommendation(text, banca);
    }
    if (text === delivery.text) return { text, changed: false };

    // Links ("🔗 Abrir na …") e negrito da cópia, realinhados pro texto novo.
    const rawEntities: unknown =
      typeof delivery.entities === 'string'
        ? JSON.parse(delivery.entities)
        : delivery.entities;
    const entities = Array.isArray(rawEntities)
      ? withSlipParams(
          text,
          remapEntities(
            { text: delivery.text, entities: rawEntities as MessageEntity[] },
            text,
          ),
        )
      : undefined;
    const reply_markup = tipsCopyKeyboard(tipId, text);

    try {
      if (delivery.hasMedia)
        await this.bot.telegram.editMessageCaption(
          telegramUserId,
          Number(delivery.messageId),
          undefined,
          text,
          { caption_entities: entities, reply_markup },
        );
      else
        await this.bot.telegram.editMessageText(
          telegramUserId,
          Number(delivery.messageId),
          undefined,
          text,
          { entities, reply_markup },
        );
    } catch (err) {
      if (!String(err).includes('message is not modified')) {
        this.logger.error(
          ...errorArgs(`Mini App: erro ao editar a tip ${tipId}`, err),
        );
        throw new BadGatewayException(
          'Não consegui atualizar a mensagem no Telegram. Ela ainda existe?',
        );
      }
    }

    // O Planilhar do /pendentes e a tela de Tips leem a entrega salva.
    await this.tipsService.saveDelivery({
      tipId,
      userId,
      messageId: Number(delivery.messageId),
      hasMedia: delivery.hasMedia,
      text,
      entities: entities ?? null,
    });
    return { text, changed: true };
  }

  // Só a cópia ainda pendente se edita: planilhada já virou aposta (aí se
  // edita a aposta), descartada pede o ↩️ Voltar antes.
  private async editableDelivery(tipId: number, userId: number) {
    const delivery = await this.tipsService.findDelivery(tipId, userId);
    if (!delivery)
      throw new NotFoundException('Não achei essa tip no seu privado.');
    if (await this.betService.findBetByTip(tipId, userId))
      throw new ConflictException(
        'Essa tip já foi planilhada. Edite a aposta em Apostas.',
      );
    if (await this.tipsService.isDismissed(tipId, userId))
      throw new ConflictException(
        'Essa tip foi descartada. Toque em ↩️ Voltar antes de editar.',
      );
    return delivery;
  }
}
