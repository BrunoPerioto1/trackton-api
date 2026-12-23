import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  normalizeBetData,
  detectPotentialDuplicate,
  DUPLICATE_WINDOW_MS,
  type BetOrigin,
} from './bet-normalization';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ResultIdEnum } from './dto/result-id.enum';
import { CreateBetDto } from './dto/bet.dto';
import { UpdateApostaDto, PaginatedBetsResponseDto } from './dto/bet.dto';
import {
  BetRepository,
  type FilterGetBets,
} from '../infra/repository/bet.repository';
import { SportEventRepository } from '../infra/repository/sport-event.repository';
import { createMatchCache, dataDoJogoNaTip, matchEvent, matchEvents, paresDeBusca } from './event-matching';
import type { NewBetEvent } from '../db_types/BetEvents';
import { calculateProfit } from '../common/utils/bet.utils';
import { BetFilterDto } from './dto/bet-filter.dto';
import type { AccountStake, BetId, NewBet, UpdateBet } from '../db_types/Bet';
import {
  allocateStake,
  completeAccounts,
  donePartsOf,
  hasPending,
  pendingPartsOf,
  type AccountRef,
} from '../house/house-accounts.util';
import type { BettingHouseId } from '../db_types/BettingHouse';
import type { UserId } from '../db_types/Users';
import type { TipId } from '../db_types/Tips';

// Segunda aposta viva pra mesma (usuario, tip): o indice uq_bets_user_tip
// recusou. Quem chama trata como "ja planilhada", nao como erro.
export class TipAlreadyPlanilhadaException extends ConflictException {
  constructor() {
    super('Essa tip já foi planilhada.');
  }
}

function isTipUniqueViolation(error: unknown): boolean {
  const pg = error as { code?: string; constraint?: string } | null;
  return pg?.code === '23505' && pg.constraint === 'uq_bets_user_tip';
}

@Injectable()
export class BetService {
  private readonly logger = new Logger(BetService.name);

  constructor(
    private readonly betRepository: BetRepository,
    private readonly sportEventRepository: SportEventRepository,
  ) {}

  // Descobre a data/hora real do jogo a partir do cache de eventos. Consultivo
  // por definicao: sem match confiavel devolve tudo null, e qualquer falha aqui
  // e' engolida — planilhar a aposta nunca pode depender disso.
  private async resolveEvent(
    game: string,
    market: string,
    sport: string,
    betTime: Date,
    tipId?: TipId | null,
  ) {
    const vazio = {
      evento: {
        eventExternalId: null,
        eventProvider: null,
        eventStartAt: null,
        eventMatchConfidence: null,
      },
      pernas: [] as Omit<NewBetEvent, 'betId'>[],
    };
    try {
      // So' os jogos dos times desta aposta (ver findCandidates).
      const candidatos = await this.sportEventRepository.findCandidates(
        betTime,
        undefined,
        paresDeBusca([{ game, market }]),
      );
      const cache = createMatchCache();
      // A data escrita na tip separa os jogos repetidos dos mesmos times (NBA,
      // serie em dias seguidos). Aposta sem tip usa a hora em que foi feita.
      const referencia = {
        hora: betTime,
        jogo: tipId != null ? dataDoJogoNaTip(await this.betRepository.findTipText(tipId)) : null,
      };

      // Multipla de varios jogos: guarda cada confronto que casou, mesmo que
      // outro nao tenha casado — e' o que deixa liquidar perna por perna depois
      // que sport_events ja' apagou o jogo. Confronto sem match nao vira linha.
      const confrontos = matchEvents(game, market, candidatos, sport, cache, referencia);
      const pernas =
        confrontos.length > 1
          ? confrontos.flatMap(({ confronto, position, match }) =>
              match
                ? [
                    {
                      position,
                      confronto,
                      provider: match.provider,
                      externalId: match.externalId,
                      startAt: match.startAt,
                      matchConfidence: match.confidence,
                    },
                  ]
                : [],
            )
          : [];

      const match = matchEvent(game, market, candidatos, sport, cache, referencia);
      if (!match) {
        this.logger.log(`[EVENT_MATCH] result=no_match legs=${pernas.length}`);
        return { ...vazio, pernas };
      }
      this.logger.log(
        `[EVENT_MATCH] result=matched confidence=${match.confidence.toFixed(3)} legs=${pernas.length}`,
      );
      return {
        evento: {
          eventExternalId: match.externalId,
          eventProvider: match.provider,
          eventStartAt: match.startAt,
          eventMatchConfidence: match.confidence,
        },
        pernas,
      };
    } catch (error) {
      this.logger.warn(`[EVENT_MATCH] result=error ${(error as Error).message}`);
      return vazio;
    }
  }

  // Refaz o casamento das pendentes que ficaram sem jogo. Mesmo resolveEvent
  // da criacao, mesmo limiar de confianca: so' muda o momento. Chamado pelo
  // job de placar antes de buscar os resultados (POST /settlement/rematch-cron).
  async rematchPending(dias: number, limite = 500) {
    const desde = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
    const apostas = await this.betRepository.findPendingUnmatched(desde, limite);
    let vinculadas = 0;
    let pernas = 0;
    for (const bet of apostas) {
      const resolved = await this.resolveEvent(
        bet.game,
        bet.market,
        bet.sport,
        bet.betTime,
        bet.tipId,
      );
      try {
        if (resolved.evento.eventExternalId) {
          if (await this.betRepository.attachEvent(bet.id, resolved.evento)) {
            vinculadas++;
          }
        }
        if (resolved.pernas.length) {
          await this.betRepository.saveBetEvents(bet.id, resolved.pernas);
          pernas += resolved.pernas.length;
        }
      } catch (error) {
        this.logger.warn(
          `[EVENT_REMATCH] betId=${bet.id} ${(error as Error).message}`,
        );
      }
    }
    this.logger.log(
      `[EVENT_REMATCH] candidatas=${apostas.length} vinculadas=${vinculadas} pernas=${pernas}`,
    );
    return { candidatas: apostas.length, vinculadas, pernas };
  }

  // tipId é opcional e não faz parte do CreateBetDto público da API HTTP —
  // só o TelegramService passa isso, pra ligar a aposta à tip do grupo que
  // deu origem a ela (usado pelo /pendentes pra saber o que já foi tratado).
  async createBet(
    betData: CreateBetDto,
    tipId?: number,
    origin: BetOrigin = { source: 'app', sourceType: 'manual' },
    // Múltiplas contas: quanto foi em cada conta da casa. A soma das já
    // planilhadas é a stake; as pendentes entram depois (planAccounts).
    accountStakes?: AccountStake[] | null,
  ) {
    const normalized = normalizeBetData(betData);
    const validated = plainToInstance(CreateBetDto, {
      ...betData,
      ...normalized,
    });
    const errors = validateSync(validated);
    if (errors.length || normalized.odd === null || normalized.odd <= 1) {
      this.logger.warn(
        `[VALIDATION_FAILED] stage=create_bet fields=${errors.map((error) => error.property).join(',') || 'odd'}`,
      );
      throw new BadRequestException('Dados da aposta inválidos.');
    }
    betData = validated;
    const newBet: NewBet = {
      source: origin.source,
      sourceType: origin.sourceType,
      telegramMessageId:
        origin.source === 'telegram' ? origin.telegramMessageId : undefined,
      telegramChatId:
        origin.source === 'telegram' ? origin.telegramChatId : undefined,
      game: betData.game,
      stake: betData.stake,
      odd: betData.odd,
      market: betData.market,
      sport: betData.sport,
      userId: betData.userId as UserId,
      houseId:
        betData.houseId != null ? (betData.houseId as BettingHouseId) : null,
      tipId: tipId != null ? (tipId as TipId) : null,
      betTime: betData.betTime ? new Date(betData.betTime) : undefined,
      accountStakes: accountStakes?.length ? JSON.stringify(accountStakes) : undefined,
    };

    // betTime segue sendo quando a aposta foi criada — o evento so acrescenta
    // quando o jogo comeca, sem substituir nada.
    const { evento, pernas } = await this.resolveEvent(
      betData.game,
      betData.market,
      betData.sport,
      newBet.betTime ?? new Date(),
      newBet.tipId,
    );
    Object.assign(newBet, evento);

    const now = new Date();
    const candidates =
      betData.houseId == null
        ? []
        : await this.betRepository.findRecentCandidates(
            betData.userId as UserId,
            betData.houseId as BettingHouseId,
            new Date(now.getTime() - DUPLICATE_WINDOW_MS),
            now,
          );
    const duplicate = detectPotentialDuplicate(betData, candidates, now);
    if (duplicate.isPotentialDuplicate)
      this.logger.log(
        '[DUPLICATE_DETECTED] reason=same_event_market_odd_stake_recent',
      );
    let result: Awaited<ReturnType<BetRepository['create']>>;
    try {
      result = await this.betRepository.create(newBet);
    } catch (error) {
      if (isTipUniqueViolation(error)) throw new TipAlreadyPlanilhadaException();
      throw error;
    }

    if (!result) {
      throw new InternalServerErrorException();
    }

    // Consultivo como o evento: a aposta ja' existe, falha aqui so' deixa a
    // multipla sem liquidacao automatica.
    if (pernas.length) {
      try {
        await this.betRepository.saveBetEvents(result.id, pernas);
      } catch (error) {
        this.logger.warn(`[EVENT_MATCH] result=legs_error ${(error as Error).message}`);
      }
    }

    const { id, ...createdParams } = result;

    return { id, ...createdParams, duplicate };
  }

  async updateBet(betId: number, updateData: UpdateApostaDto, userId: number) {
    // O profit e derivado de (resultId, stake, odd, cashoutValue). Ate aqui o
    // update gravava os campos novos e deixava o profit antigo, entao editar a
    // stake/odd de uma aposta ja liquidada mantinha o lucro velho no banco —
    // em qualquer status liquidado, nao so em GANHA. Recalcula quando a edicao
    // toca algum desses campos e a aposta ja tem resultado.
    // O UpdateApostaDto nao expoe cashoutValue (so o finalizeBet define esse
    // valor), entao a edicao so pode mexer em stake/odd.
    const touchesProfitInput =
      updateData.stake !== undefined || updateData.odd !== undefined;
    const touchesEventInput =
      updateData.game !== undefined ||
      updateData.market !== undefined ||
      updateData.sport !== undefined;

    const patch: UpdateBet = { ...(updateData as UpdateBet) };
    let pernas: Omit<NewBetEvent, 'betId'>[] | null = null;

    if (touchesProfitInput || touchesEventInput) {
      const current = await this.betRepository.findById(betId as BetId);
      if (!current) {
        throw new NotFoundException(`Bet with ID ${betId} not found`);
      }

      // Jogo/mercado/esporte novos: o evento casado na criacao e' de outro
      // jogo e a liquidacao usaria o placar dele. Refaz o casamento so' quando
      // o texto mudou de fato — o front manda os tres em toda edicao, e depois
      // que sport_events apaga o jogo (2 dias) refazer a toa perderia um
      // evento certo. Sem match novo o evento fica vazio, nunca o antigo.
      const game = updateData.game ?? current.game;
      const market = updateData.market ?? current.market;
      const sport = updateData.sport ?? current.sport;
      const eventInputChanged =
        game.trim() !== current.game.trim() ||
        market.trim() !== current.market.trim() ||
        sport.trim() !== current.sport.trim();
      if (eventInputChanged) {
        const resolved = await this.resolveEvent(
          game,
          market,
          sport,
          updateData.betTime ? new Date(updateData.betTime) : current.betTime,
          current.tipId,
        );
        Object.assign(patch, resolved.evento);
        pernas = resolved.pernas;
      }

      // Stake nova numa aposta dividida entre contas: reparte nas mesmas
      // contas com o mesmo teto (a maior parte, que era o 🚦 por conta),
      // senão as partes deixam de somar a stake. Cabendo numa só, deixa de
      // ser dividida.
      if (updateData.stake !== undefined && current.accountStakes?.length) {
        // A stake é só das contas já planilhadas: as pendentes ficam como estão.
        const done = donePartsOf(current.accountStakes);
        const parts = [
          ...allocateStake(
            Number(updateData.stake),
            done.map((a) => ({ id: a.accountId, name: a.name })),
            Math.max(...done.map((a) => Number(a.stake))),
          ),
          ...pendingPartsOf(current.accountStakes),
        ];
        patch.accountStakes = parts.length >= 2 ? JSON.stringify(parts) : null;
      }

      if (touchesProfitInput && current.resultId != null) {
        const stake = updateData.stake ?? Number(current.stake);
        const odd = updateData.odd ?? Number(current.odd);
        const cashoutValue =
          current.cashoutValue == null
            ? undefined
            : Number(current.cashoutValue);

        patch.profit = calculateProfit(
          current.resultId as ResultIdEnum,
          Number(stake),
          Number(odd),
          cashoutValue,
        );
      }
    }

    const updated = await this.betRepository.update(
      betId as BetId,
      patch,
      userId as UserId,
    );
    if (!updated) {
      throw new NotFoundException(`Bet with ID ${betId} not found`);
    }

    // Consultivo como na criacao: falha aqui so' deixa a multipla sem
    // liquidacao automatica por perna.
    if (pernas) {
      try {
        await this.betRepository.replaceBetEvents(updated.id, pernas);
      } catch (error) {
        this.logger.warn(`[EVENT_MATCH] result=legs_error ${(error as Error).message}`);
      }
    }
    return updated;
  }

  async finalizeBet(
    betId: number,
    resultId: ResultIdEnum,
    userId: number,
    cashoutValue?: number,
  ) {
    const bet = await this.betRepository.findById(betId as BetId);
    if (!bet) {
      throw new NotFoundException(`Bet with ID ${betId} not found`);
    }
    const resultIdEnum = resultId;

    if (resultIdEnum === ResultIdEnum.CASHOUT && cashoutValue == null) {
      throw new BadRequestException(
        'cashoutValue é obrigatório para finalizar como Cashout.',
      );
    }

    const profit = calculateProfit(
      resultIdEnum,
      Number(bet.stake),
      Number(bet.odd),
      cashoutValue,
    );

    const updated = await this.betRepository.finalizeBet(
      betId as BetId,
      resultIdEnum,
      profit,
      userId as UserId,
      cashoutValue,
    );
    if (!updated) {
      throw new NotFoundException(
        `Bet with ID ${betId} not found for this user.`,
      );
    }
    return updated;
  }

  async finalizeMany(betIds: number[], resultId: ResultIdEnum, userId: number) {
    if (resultId === ResultIdEnum.CASHOUT) {
      throw new BadRequestException(
        'Cashout precisa de um valor por aposta e não pode ser aplicado em lote. Finalize essas apostas individualmente.',
      );
    }

    const rows = await this.betRepository.findByIds(
      betIds as BetId[],
      userId as UserId,
    );

    const idToBet: Record<number, { stake: number; odd: number }> = {};
    for (const row of rows) {
      idToBet[row.id] = { stake: row.stake, odd: row.odd };
    }

    const betProfitsWithResultId = betIds.map((id) => {
      const bet = idToBet[id];
      const profit = bet ? calculateProfit(resultId, bet.stake, bet.odd) : 0;
      return { betId: id as BetId, resultId, profit };
    });

    const updatedBets = await this.betRepository.finalizeMultipleBets(
      betProfitsWithResultId,
      userId as UserId,
    );

    return {
      success: true,
      updatedCount: updatedBets.length,
      results: updatedBets,
    };
  }

  private toRepositoryFilter(filters: BetFilterDto): FilterGetBets {
    if (
      filters.startDate &&
      filters.endDate &&
      new Date(filters.startDate) > new Date(filters.endDate)
    ) {
      throw new BadRequestException(
        'A data inicial não pode ser maior que a data final.',
      );
    }

    return {
      betId: filters.betId,
      userId: filters.userId,
      startDate: filters.startDate ? new Date(filters.startDate) : undefined,
      endDate: filters.endDate ? new Date(filters.endDate) : undefined,
      resultId: filters.resultId,
      resultIds: filters.resultIds,
      houseIds: filters.houseIds,
      sportIds: filters.sportIds,
      origins: filters.origins,
      unmatched: filters.unmatched,
      q: filters.q,
      page: filters.page ?? 1,
      perPage: filters.perPage ?? 30,
    } as FilterGetBets;
  }

  async getMonthlySummary(filters: BetFilterDto) {
    return this.betRepository.monthlySummary(this.toRepositoryFilter(filters));
  }

  async findBets(filters: BetFilterDto): Promise<PaginatedBetsResponseDto> {
    const repositoryFilter = this.toRepositoryFilter(filters);

    const [bets, total] = await Promise.all([
      this.betRepository.findBets(repositoryFilter),
      this.betRepository.countBets(repositoryFilter),
    ]);

    return {
      total,
      totalPages: repositoryFilter.perPage
        ? Math.ceil(total / repositoryFilter.perPage)
        : 1,
      data: bets as PaginatedBetsResponseDto['data'],
    };
  }

  // Usadas pelo /pendentes: saber se a tip ja virou aposta (clique repetido)
  // e desfazer o planilhamento devolvendo a tip pra lista.
  async findBetSummary(betId: number, userId: number) {
    return this.betRepository.findSummaryById(betId as BetId, userId as UserId);
  }

  async findBetByTip(tipId: number, userId: number) {
    return this.betRepository.findByTipId(tipId as TipId, userId as UserId);
  }

  /**
   * Planilha mais contas numa tip que já virou aposta em parte delas: a stake
   * da aposta cresce com a parte de cada uma. null quando a tip ainda não tem
   * aposta; `changed` false quando as contas já estavam planilhadas.
   */
  async planAccounts(
    tipId: number,
    userId: number,
    chosen: (AccountRef & { stake?: number })[],
    odd?: number,
  ) {
    const res = await this.betRepository.changeAccounts(tipId as TipId, userId as UserId, (bet) => {
      if (!bet.accountStakes) return null;
      const next = completeAccounts({ stake: bet.stake, odd: bet.odd, parts: bet.accountStakes }, chosen, odd);
      if (!next) return null;
      // O valor do cashout é da aposta como estava: não dá pra somar outra conta.
      const resultId = bet.resultId as ResultIdEnum | null;
      if (resultId === ResultIdEnum.CASHOUT)
        throw new BadRequestException('Essa aposta já foi encerrada em cashout. Ajuste o valor em Apostas.');
      return {
        stake: next.stake,
        odd: next.odd,
        accountStakes: JSON.stringify(next.parts),
        // Conta lançada depois do resultado: o lucro acompanha a stake nova.
        ...(resultId !== null && resultId !== ResultIdEnum.PENDING
          ? { profit: calculateProfit(resultId, next.stake, next.odd) }
          : {}),
      };
    });
    return res ?? null;
  }

  /** "Não peguei nas outras": a aposta fica só com as contas já planilhadas. */
  async closePendingAccounts(tipId: number, userId: number) {
    const res = await this.betRepository.changeAccounts(tipId as TipId, userId as UserId, (bet) =>
      hasPending(bet.accountStakes)
        ? { accountStakes: JSON.stringify(donePartsOf(bet.accountStakes!)) }
        : null,
    );
    return res ?? null;
  }

  async deleteBetByTip(tipId: number, userId: number) {
    const bet = await this.findBetByTip(tipId, userId);
    if (!bet) return null;
    await this.betRepository.delete(bet.id, userId as UserId);
    return bet;
  }

  /**
   * "Despanilhar" do site: apaga a aposta que a tip gerou. Com resultado
   * lançado recusa, porque aí já não é clique errado e o lucro mudaria junto.
   */
  async unplanTip(tipId: number, userId: number) {
    const found = await this.findBetByTip(tipId, userId);
    const bet = found && (await this.betRepository.findById(found.id));
    if (!bet) throw new NotFoundException('Esta tip não está planilhada.');
    if (bet.resultId !== null && Number(bet.resultId) !== Number(ResultIdEnum.PENDING))
      throw new BadRequestException('Essa aposta já tem resultado. Para apagar, exclua em Apostas.');
    await this.betRepository.delete(bet.id, userId as UserId);
  }

  async deleteBet(betId: number, userId: number) {
    const deleted = await this.betRepository.delete(
      betId as BetId,
      userId as UserId,
    );
    if (!deleted) {
      throw new NotFoundException(`Aposta com ID ${betId} não encontrada.`);
    }
    return { success: true, message: `Aposta ${betId} deletada com sucesso` };
  }

  async deleteManyBets(betIds: number[], userId: number) {
    const deletedRows = await this.betRepository.deleteMany(
      betIds as BetId[],
      userId as UserId,
    );
    return {
      success: true,
      deletedCount: deletedRows.length,
      message: `${deletedRows.length} apostas deletadas com sucesso`,
    };
  }

  async getSports() {
    return this.betRepository.sports();
  }

  async getResultTypes() {
    return this.betRepository.resultTypes();
  }
}
