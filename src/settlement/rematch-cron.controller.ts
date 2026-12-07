import { Controller, HttpCode, HttpStatus, Inject, Logger, Post, Query, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Telegraf } from 'telegraf';
import { TELEGRAM_BOT } from '../telegram/telegram-bot.provider';
import { UsersRepository } from '../infra/repository/users.repository';
import { SportEventRepository } from '../infra/repository/sport-event.repository';
import { CronGuard } from '../common/guards/cron.guard';
import { ADMIN_ROLE_ID } from '../common/guards/admin.guard';
import { BetService } from '../bet/bet.service';

// Coleta roda seg e qui: o maior intervalo normal e' de 4 dias (qui -> seg).
// Passou disso, a coleta morreu (foi o que aconteceu de out a dez/2026, por
// timeout, sem ninguem perceber).
export const COLETA_PARADA_HORAS = 4 * 24 + 12;
const DIAS_PADRAO = 30;

/**
 * Chamado pelo job de placar (sofascore-results.yml) ANTES de buscar os
 * resultados: casa com um jogo as pendentes que ficaram sem vinculo, pra que
 * o results.py as encontre na mesma rodada. So' preenche vinculo vazio; nao
 * mexe em resultado nem em lucro.
 *
 * Tambem e' o alarme da coleta: se sport_events nao recebe nada ha mais de
 * COLETA_PARADA_HORAS, avisa os admins no Telegram.
 */
@ApiExcludeController()
@Controller('settlement/rematch-cron')
@UseGuards(CronGuard)
export class RematchCronController {
  private readonly logger = new Logger(RematchCronController.name);

  constructor(
    private readonly betService: BetService,
    private readonly sportEventRepository: SportEventRepository,
    private readonly usersRepository: UsersRepository,
    @Inject(TELEGRAM_BOT) private readonly bot: Telegraf,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async run(@Query('dias') diasParam?: string) {
    const dias = Math.min(Math.max(Number(diasParam) || DIAS_PADRAO, 1), 90);
    const rematch = await this.betService.rematchPending(dias);

    const ultima = await this.sportEventRepository.lastFetchedAt();
    const horas = ultima ? (Date.now() - ultima.getTime()) / 3_600_000 : null;
    const parada = horas == null || horas > COLETA_PARADA_HORAS;
    if (parada) await this.avisaAdmins(horas);

    this.logger.log(
      `rematch: ${rematch.vinculadas}/${rematch.candidatas} vinculadas; coleta ha ${horas?.toFixed(0) ?? '?'}h`,
    );
    return { ...rematch, coletaHoras: horas == null ? null : Math.round(horas), coletaParada: parada };
  }

  private async avisaAdmins(horas: number | null) {
    const quando =
      horas == null ? 'nunca rodou' : `não grava jogo há ${Math.floor(horas / 24)} dias`;
    const texto =
      `⚠️ A coleta do SofaScore ${quando}.\n` +
      'Sem jogos novos, aposta nova fica sem vínculo e sem liquidação automática. ' +
      'Confira o workflow "sofascore" no GitHub Actions.';
    const admins = await this.usersRepository
      .findAdminsWithTelegram(ADMIN_ROLE_ID)
      .catch(() => []);
    for (const { telegramUserId } of admins) {
      if (!telegramUserId) continue;
      try {
        await this.bot.telegram.sendMessage(telegramUserId, texto);
      } catch (error) {
        this.logger.warn(`aviso de coleta parada falhou: ${(error as Error).message}`);
      }
    }
  }
}
