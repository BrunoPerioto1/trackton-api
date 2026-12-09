import { Controller, HttpCode, HttpStatus, Logger, Post, Query, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SportEventRepository } from '../infra/repository/sport-event.repository';
import { CronGuard } from '../common/guards/cron.guard';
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
 * COLETA_PARADA_HORAS, registra no log e devolve coletaParada=true (sem
 * mensagem no Telegram).
 */
@ApiExcludeController()
@Controller('settlement/rematch-cron')
@UseGuards(CronGuard)
export class RematchCronController {
  private readonly logger = new Logger(RematchCronController.name);

  constructor(
    private readonly betService: BetService,
    private readonly sportEventRepository: SportEventRepository,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async run(@Query('dias') diasParam?: string) {
    const dias = Math.min(Math.max(Number(diasParam) || DIAS_PADRAO, 1), 90);
    const rematch = await this.betService.rematchPending(dias);

    const ultima = await this.sportEventRepository.lastFetchedAt();
    const horas = ultima ? (Date.now() - ultima.getTime()) / 3_600_000 : null;
    const parada = horas == null || horas > COLETA_PARADA_HORAS;
    // Sem aviso no Telegram (o admin pediu pra tirar): fica no log e no
    // retorno, que o workflow imprime.
    if (parada) {
      this.logger.warn(
        `coleta do SofaScore parada: ${horas == null ? 'nunca rodou' : `${Math.floor(horas / 24)} dias sem jogo novo`}`,
      );
    }

    this.logger.log(
      `rematch: ${rematch.vinculadas}/${rematch.candidatas} vinculadas; coleta ha ${horas?.toFixed(0) ?? '?'}h`,
    );
    return { ...rematch, coletaHoras: horas == null ? null : Math.round(horas), coletaParada: parada };
  }
}
