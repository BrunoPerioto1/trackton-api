import { BadRequestException, Injectable, NotFoundException, Logger } from '@nestjs/common';
import { TipsRepository } from '../infra/repository/tips.repository';
import { UsersService } from '../users/users.service';
import { BetService, TipAlreadyPlanilhadaException } from '../bet/bet.service';
import { HouseService } from '../house/house.service';
import { TipDeliverySyncService } from '../telegram/tip-delivery-sync.service';
import { matchHouseIdByName } from '../common/utils/house-match.util';
import { extractAltHouses } from '../telegram/utils/alt-house.util';
import { compactTipText } from '../telegram/utils/tip-text.util';
import { parseOverloadNote } from '../telegram/utils/overload-note.util';
import { normalizeBetData } from '../bet/bet-normalization';
import { createMatchCache, matchEvent, paresDeBusca } from '../bet/event-matching';
import {
  DIAS_ANTES_RETIDOS,
  SportEventRepository,
} from '../infra/repository/sport-event.repository';
import type { CandidateEvent, MatchCache } from '../bet/event-matching';
import {
  extractCalcLinkFromEntities,
  extractGameFromText,
  extractHouseFromText,
  extractLimitFromText,
  extractLinkFromText,
  extractMarketFromText,
  extractOddFromText,
  extractPotentialProfitFromText,
  extractRecommendedStakeFromText,
  extractSportFromText,
  fromDelivery,
  parseBetLocal,
} from '../telegram/utils/tip-extractors.util';
import type {
  PlanilharTipDto,
  TipItemDto,
  TipOverloadDto,
  TipStatus,
  TipsListResponseDto,
} from './dto/tip.dto';
import type { NewTip, TipId, TipEntity } from '../db_types/Tips';
import type { NewTipDelivery } from '../db_types/TipDeliveries';
import type { UserId } from '../db_types/Users';

interface RecordTipData {
  chatId: number;
  messageId: number;
  text: string;
  percent: number | null;
  isAviso: boolean;
  hasMedia: boolean;
  entities: TipEntity[] | null;
}

interface SaveDeliveryData {
  tipId: number;
  userId: number;
  messageId: number;
  hasMedia: boolean;
  text: string;
  entities: TipEntity[] | null;
}

@Injectable()
export class TipsService {
  private readonly logger = new Logger(TipsService.name);

  constructor(
    private readonly tipsRepository: TipsRepository,
    private readonly usersService: UsersService,
    private readonly betService: BetService,
    private readonly houseService: HouseService,
    private readonly sportEventRepository: SportEventRepository,
    private readonly deliverySync: TipDeliverySyncService,
  ) {}

  // Equivalente do botão "Planilhar" do /pendentes: grava a aposta na hora,
  // sem etapa de confirmação — é o clique que confirma. Os overrides existem
  // pro "Editar" da tela, que ajusta stake/odd/casa antes de gravar; sem eles
  // a conta é idêntica à do bot (banca × % da tip, cortada pelo 🚦).
  async planilharTip(
    tipId: number,
    userId: number,
    overrides: PlanilharTipDto = {},
  ) {
    const tip = await this.findById(tipId);
    if (!tip) throw new NotFoundException('Tip não encontrada.');

    // O bot trata segundo clique como no-op em vez de erro (mensagem antiga,
    // clique duplo). Mesma coisa aqui: devolve a aposta que já existe.
    const existing = await this.betService.findBetByTip(tipId, userId);
    if (existing) return { bet: existing, alreadyExisted: true };

    // A cópia entregue é a que o usuário viu, e o "✏️ Editar" do bot muda odd,
    // limite e casa nela: vale ela, como no Planilhar do /pendentes.
    const delivery = await this.findDelivery(tipId, userId);
    const parsed = parseBetLocal(delivery?.text ?? '') ?? parseBetLocal(tip.text);
    if (!parsed)
      throw new BadRequestException(
        'Não consegui ler jogo/mercado/odd dessa tip. Planilhe manualmente em Apostas.',
      );

    // Casa editada que não bate com nenhuma cadastrada pede a casa em Editar,
    // em vez de voltar calada pra do canal.
    const houseText = delivery && extractHouseFromText(delivery.text) ? delivery.text : tip.text;
    const tipHouseId = await this.houseService.resolveHouseIdFromText(houseText);
    const houseId = overrides.houseId ?? tipHouseId;
    if (!houseId)
      throw new BadRequestException(
        'Não reconheci a casa dessa tip. Escolha a casa em Editar.',
      );

    const stake = overrides.stake ?? (await this.resolveStake(tip, userId, delivery?.text));
    if (stake === null)
      throw new BadRequestException(
        'Não consegui calcular a stake dessa tip. Informe o valor em Editar ou defina sua banca no Perfil.',
      );

    const odd = overrides.odd ?? parsed.odd;
    const { game, market, sport } = normalizeBetData(parsed);
    if (!game || !market || !sport)
      throw new BadRequestException('Dados da tip incompletos.');

    try {
      const bet = await this.betService.createBet(
        {
          userId,
          game,
          market,
          sport,
          odd,
          houseId,
          stake: Number(stake.toFixed(2)),
        } as any,
        tipId,
        { source: 'app', sourceType: 'manual' },
      );
      // A cópia da tip no Telegram continuava "pendente" com Planilhar ativo
      // depois de planilhar pelo app. Casa trocada em Editar (pegou em outra
      // casa) aparece no banner, como no Planilhar da casa alternativa do bot.
      const houseName =
        houseId !== tipHouseId
          ? ((await this.houseService.getAllHouses()).find((h) => h.id === houseId)?.name ?? null)
          : null;
      await this.deliverySync.sync({ id: userId }, tipId, {
        kind: 'planilhado',
        betId: bet.id,
        houseName,
      });
      return { bet, alreadyExisted: false };
    } catch (error) {
      // Clique duplo: os dois passaram pela consulta acima antes de qualquer
      // insert, e o índice único barrou o segundo.
      if (!(error instanceof TipAlreadyPlanilhadaException)) throw error;
      const bet = await this.betService.findBetByTip(tipId, userId);
      if (!bet) throw error;
      return { bet, alreadyExisted: true };
    }
  }

  // A entrega manda, igual à lista: é a "🎯 Recomendação de aposta" que o
  // usuário viu na DM. Sem entrega, refaz a conta com a banca de agora.
  private async resolveStake(
    tip: { id: number | string; text: string; percent: number | string | null },
    userId: number,
    deliveryText: string | undefined,
  ): Promise<number | null> {
    const limit = fromDelivery(deliveryText, tip.text, extractLimitFromText);
    // Sobrecarga em que o usuário já pegou entrada anterior: vale o que falta
    // pro total agora, igual ao botão da lista (a 🎯 da entrega pode ser de
    // antes dele planilhar a anterior).
    if (parseOverloadNote(tip.text)) {
      const banca = await this.usersService.getUserStake(userId);
      const overload = await this.overloadForUser(userId, tip, limit, banca);
      const left = overloadStake(overload);
      if (left !== undefined) return left;
    }
    const delivered = extractRecommendedStakeFromText(deliveryText ?? '');
    if (delivered !== null) return delivered;
    const banca = await this.usersService.getUserStake(userId);
    return computeStake(tip.percent, limit, banca);
  }

  /**
   * Sobrecarga da tip pra este usuário: a nota do canal + o que ele já
   * apostou nas entradas anteriores (mesmo jogo e mercado, só as que ele
   * planilhou). null quando a tip não tem nota de sobrecarga.
   */
  async overloadForUser(
    userId: number,
    tip: { id: number | string; text: string; percent: number | string | null },
    limit: number | null,
    banca: number | null,
  ): Promise<TipOverloadDto | null> {
    if (!parseOverloadNote(tip.text)) return null;
    const key = betKey(extractGameFromText(tip.text), extractMarketFromText(tip.text));
    if (!key) return buildOverload(tip.text, tip.percent, limit, banca, []);
    const planilhadas = await this.tipsRepository.findPlanilhadasSince(
      userId as UserId,
      new Date(Date.now() - OVERLOAD_LOOKBACK_MS),
    );
    const bets = planilhadas
      .filter((p) => Number(p.id) !== Number(tip.id))
      .filter((p) => betKey(extractGameFromText(p.text), extractMarketFromText(p.text)) === key)
      .map((p) => ({ stake: Number(p.stake) }));
    return buildOverload(tip.text, tip.percent, limit, banca, bets);
  }

  // Mesma lista que o /pendentes do bot monta, só que estruturada em vez de
  // formatada em HTML: a tela do app precisa dos campos separados pra desenhar
  // o card. Nenhum desses campos existe em coluna — todos saem do texto da
  // mensagem. Os do canal vêm de `tips.text` (igual pra todo mundo); a stake
  // recomendada e o lucro só existem na cópia entregue a ESTE usuário.
  async listForUser(
    userId: number,
    {
      status,
      q,
      houseIds,
      page,
      perPage,
    }: {
      status?: TipStatus;
      q?: string;
      houseIds?: number[];
      page: number;
      perPage: number;
    },
  ): Promise<TipsListResponseDto> {
    const user = await this.usersService.findById(userId);
    const minPercentFilter =
      user?.minPercentFilter != null ? Number(user.minPercentFilter) : null;
    const refusedHouseIds = user?.refusedHouseIds ?? [];
    const uid = userId as UserId;
    const filter = { status, q };
    // A casa da tip só existe como texto e é casada por nome com as casas
    // cadastradas — isso não roda em SQL. Com filtro de casa, o banco devolve
    // só o que passou em status e busca, e a casa é filtrada aqui. Sem ele (o
    // caso comum), a página inteira sai do banco já cortada.
    const filtraCasa = !!houseIds?.length;

    const [counts, pendentes, pageRows, banca, houses, planilhadas] = await Promise.all([
      this.tipsRepository.countByStatus(uid, minPercentFilter),
      // Só pra somar a stake das pendentes: é o conjunto pequeno (janela de 48h).
      this.tipsRepository.findListRows(uid, minPercentFilter, { status: 'pending' }),
      this.tipsRepository.findListRows(
        uid,
        minPercentFilter,
        filter,
        filtraCasa ? undefined : { limit: perPage, offset: (page - 1) * perPage },
      ),
      this.usersService.getUserStake(userId),
      this.houseService.getAllHouses(),
      // A sobrecarga repete a aposta no mesmo dia ou no seguinte: 72h cobre
      // as entradas anteriores sem varrer o histórico.
      this.tipsRepository.findPlanilhadasSince(uid, new Date(Date.now() - OVERLOAD_LOOKBACK_MS)),
    ]);

    // Jogo + mercado de cada tip planilhada: é por eles que a tip com
    // sobrecarga acha as entradas anteriores que o usuário pegou.
    const betsByKey = new Map<string, { tipId: number; stake: number }[]>();
    for (const p of planilhadas) {
      const key = betKey(extractGameFromText(p.text), extractMarketFromText(p.text));
      if (!key) continue;
      const list = betsByKey.get(key) ?? [];
      list.push({ tipId: Number(p.id), stake: Number(p.stake) });
      betsByKey.set(key, list);
    }

    // Poucos nomes de casa distintos se repetem em milhares de tips, e o
    // casamento por similaridade contra todas as casas custava ~600ms por
    // request. Mesmo nome + mesma lista = mesmo resultado, entao lembra aqui.
    const houseIdByName = new Map<string | null, number | null>();
    const houseIdOf = (name: string | null) => {
      if (!houseIdByName.has(name)) houseIdByName.set(name, matchHouseIdByName(name, houses ?? []));
      return houseIdByName.get(name)!;
    };

    type Row = (typeof pageRows)[number];
    const toItem = (row: Row): TipItemDto => {
      // Odd, limite e casa da cópia entregue: o "✏️ Editar" do bot muda ela.
      const odd = fromDelivery(row.deliveryText, row.text, extractOddFromText);
      const game = extractGameFromText(row.text);
      const market = extractMarketFromText(row.text);
      const limit = fromDelivery(row.deliveryText, row.text, extractLimitFromText);
      const houseName = fromDelivery(row.deliveryText, row.text, extractHouseFromText);
      const houseId = houseIdOf(houseName);
      // A entrega tem o número que o usuário já viu na DM, então ela manda.
      // Sem entrega (tip anterior ao vínculo, ou filtrada na hora do fan-out)
      // refaz a mesma conta — é o que o Planilhar usaria de qualquer forma, e
      // o campo da tela precisa abrir preenchido pra valer a pena.
      const overload = buildOverload(
        row.text,
        row.percent,
        limit,
        banca,
        (betsByKey.get(betKey(game, market) ?? '') ?? []).filter((b) => b.tipId !== Number(row.id)),
      );
      // Sobrecarga com entrada anterior planilhada: vale o que falta pro
      // total agora, não a 🎯 da entrega (pode ser de antes de ele pegar a
      // anterior) nem a % cheia.
      const left = overloadStake(overload);
      const stake =
        left !== undefined
          ? left
          : (extractRecommendedStakeFromText(row.deliveryText ?? '') ?? computeStake(row.percent, limit, banca));

      // Outras casas da mesma tip ("2,45 @1,92 https://stake…"): a cópia
      // entregue já traz a linha pronta; sem ela, monta a partir do canal.
      // Só as cadastradas: é pelo id que o Planilhar grava a casa.
      const altHouses = extractAltHouses(
        row.deliveryText ?? compactTipText(row.text, undefined, banca).text,
      ).flatMap((alt) => {
        const altId = houseIdOf(alt.name);
        if (altId === null || altId === houseId) return [];
        const altStake =
          alt.stake ?? (banca ? Number(((alt.percent / 100) * banca).toFixed(2)) : null);
        return [
          {
            house: houses?.find((h) => h.id === altId)?.name ?? alt.name,
            houseId: altId,
            odd: alt.odd,
            percent: alt.percent,
            recommendedStake: altStake,
            potentialProfit:
              altStake !== null ? Number((altStake * (alt.odd - 1)).toFixed(2)) : null,
          },
        ];
      });

      return {
        id: Number(row.id),
        createdAt: row.createdAt,
        altHouses,
        houseRefused: houseId !== null && refusedHouseIds.includes(houseId),
        status: row.betId != null ? 'planilhada' : row.dismissalId != null ? 'caiu' : 'pending',
        betId: row.betId != null ? Number(row.betId) : null,
        // Nome cadastrado quando casou: o canal escreve "bet365", a lista de
        // apostas mostra "BET365" — a mesma casa com duas grafias na tela.
        house: houses?.find((h) => h.id === houseId)?.name ?? houseName,
        houseId,
        game,
        sport: extractSportFromText(row.text),
        market,
        odd,
        percent: row.percent != null ? Number(row.percent) : null,
        limit,
        recommendedStake: stake,
        potentialProfit:
          (left === undefined ? extractPotentialProfitFromText(row.deliveryText ?? '') : null) ??
          (stake !== null && odd !== null ? Number((stake * odd - stake).toFixed(2)) : null),
        link: extractLinkFromText(row.text),
        calcLink: extractCalcLinkFromEntities(row.text, row.entities),
        // Tip já planilhada carrega o horário que a aposta gravou na criação.
        // Só quem não tem aposta precisa do casamento, e ele roda lá embaixo,
        // sobre a página devolvida: é caro demais pro histórico inteiro.
        eventStartAt: row.betEventStartAt ?? null,
        isAviso: row.isAviso,
        overload,
        // A cópia entregue é a que o usuário reconhece (é a que ele leu na DM,
        // com a recomendação no fim). Sem entrega, mostra a do canal.
        text: row.deliveryText ?? row.text,
      };
    };

    const summary = {
      ...counts,
      pendingStake: pendentes.map(toItem).reduce((sum, i) => sum + (i.recommendedStake ?? 0), 0),
    };

    // Tip sem casa reconhecida fica de fora quando há filtro: o usuário pediu
    // casas específicas, e "não sei de qual é" não é uma delas.
    let pagina: TipItemDto[];
    let total: number;
    if (filtraCasa) {
      const daCasa = pageRows
        .map(toItem)
        .filter((i) => i.houseId !== null && houseIds.includes(i.houseId));
      total = daCasa.length;
      pagina = daCasa.slice((page - 1) * perPage, page * perPage);
    } else {
      pagina = pageRows.map(toItem);
      total = await this.tipsRepository.countListRows(uid, minPercentFilter, filter);
    }

    // O horário do jogo entra só agora, sobre a página já cortada. Casar nome
    // custa índice de tokens + Levenshtein sobre centenas de eventos; rodar
    // isso no histórico inteiro travava o request. O cache constrói o índice
    // uma vez pra página toda. Uma consulta só, com os times de todas as tips
    // da página que ainda não têm horário.
    const semHorario = pagina.filter((item) => !item.eventStartAt);
    const candidatos = semHorario.length ? await this.findEventCandidates(semHorario) : [];
    const cache = createMatchCache();
    const data = pagina.map((item) => ({
      ...item,
      eventStartAt:
        item.eventStartAt ??
        resolveEventStartAt(item.game, item.market, item.sport, candidatos, cache),
    }));

    return {
      data,
      summary,
      total,
      page,
      perPage,
    };
  }

  // Consultivo igual ao da aposta: falha aqui não pode derrubar a lista de
  // tips, então erro vira cache vazio e as tips saem sem horário.
  // Só os jogos dos times da página (paresDeBusca): a tabela inteira, com a
  // agenda por país, são ~20 mil linhas e ~4 MB de tráfego do Supabase por
  // request.
  private async findEventCandidates(
    itens: Array<{ game: string | null; market: string | null }>,
  ): Promise<CandidateEvent[]> {
    try {
      return await this.sportEventRepository.findCandidates(
        new Date(),
        DIAS_ANTES_RETIDOS,
        paresDeBusca(itens),
      );
    } catch (error) {
      this.logger.warn(`[TIP_EVENT] result=error ${(error as Error).message}`);
      return [];
    }
  }

  async recordTip(data: RecordTipData) {
    const newTip: NewTip = {
      chatId: data.chatId,
      messageId: data.messageId,
      text: data.text,
      percent: data.percent,
      isAviso: data.isAviso,
      hasMedia: data.hasMedia,
      entities: data.entities ? JSON.stringify(data.entities) : null,
    };
    return this.tipsRepository.create(newTip);
  }

  async findById(tipId: number) {
    return this.tipsRepository.findById(tipId as TipId);
  }

  // Número do menu (badge de Tips). Só a contagem, com o mesmo filtro de % da
  // lista: montar a lista inteira pra ler um número custaria o casamento de
  // casas e eventos a cada troca de tela.
  async countsForUser(userId: number) {
    const user = await this.usersService.findById(userId);
    const minPercentFilter =
      user?.minPercentFilter != null ? Number(user.minPercentFilter) : null;
    return this.tipsRepository.countByStatus(userId as UserId, minPercentFilter);
  }

  async getSummaryForUser(
    userId: number,
    minPercentFilter: number | null,
    since?: Date,
  ) {
    return this.tipsRepository.findSummaryForUser(
      userId as UserId,
      minPercentFilter,
      since,
    );
  }

  async dismissTip(tipId: number, userId: number) {
    return this.tipsRepository.dismiss(tipId as TipId, userId as UserId);
  }

  async isDismissed(tipId: number, userId: number) {
    return this.tipsRepository.isDismissed(tipId as TipId, userId as UserId);
  }

  async undismissTip(tipId: number, userId: number) {
    return this.tipsRepository.undismiss(tipId as TipId, userId as UserId);
  }

  // Cópia que não chegou mesmo com as novas tentativas: fica no banco porque o
  // log da Vercel some em ~1h e aí não dá mais pra saber o motivo.
  async recordDeliveryFailure(data: {
    tipId: number;
    userId: number;
    stage: 'membro' | 'envio';
    error: string;
    attempts: number;
  }) {
    return this.tipsRepository.insertDeliveryFailure({
      tipId: data.tipId as TipId,
      userId: data.userId as UserId,
      stage: data.stage,
      error: data.error.slice(0, 1000),
      attempts: data.attempts,
    });
  }

  async saveDelivery(data: SaveDeliveryData) {
    const delivery: NewTipDelivery = {
      tipId: data.tipId as TipId,
      userId: data.userId as UserId,
      messageId: data.messageId,
      hasMedia: data.hasMedia,
      text: data.text,
      entities: data.entities ? JSON.stringify(data.entities) : null,
    };
    return this.tipsRepository.upsertDelivery(delivery);
  }

  async findDelivery(tipId: number, userId: number) {
    return this.tipsRepository.findDelivery(tipId as TipId, userId as UserId);
  }
}

const OVERLOAD_LOOKBACK_MS = 72 * 60 * 60 * 1000;

// Chave de jogo + mercado sem acento, caixa e espaço sobrando: o canal repete
// o texto da aposta igual, mas não é bom depender de espaço duplo.
function betKey(game: string | null, market: string | null): string | null {
  if (!game || !market) return null;
  const norm = (s: string) =>
    s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
  return `${norm(game)}|${norm(market)}`;
}

// Nota de sobrecarga da tip + o que o usuário já apostou nas entradas
// anteriores. O que falta é o total da regra pela banca menos o já apostado:
// a % da tip (🛑) já é o total, então quem pegou a entrada anterior e aposta
// a stake cheia de novo passa da regra.
function buildOverload(
  text: string,
  percent: number | string | null,
  limit: number | null,
  banca: number | null,
  userBets: { stake: number }[],
): TipOverloadDto | null {
  const note = parseOverloadNote(text);
  if (!note) return null;
  const userStake = Number(userBets.reduce((sum, b) => sum + b.stake, 0).toFixed(2));
  const target = percent != null ? Number(percent) : note.targetPercent;
  const total = computeStake(target, limit, banca);
  return {
    previousPercent: note.previousPercent,
    targetPercent: note.targetPercent,
    addPercent: note.addPercent,
    previousEntries: note.entries.length,
    userBets: userBets.length,
    userStake,
    remainingStake: total !== null ? Math.max(0, Number((total - userStake).toFixed(2))) : null,
  };
}

// Stake de uma sobrecarga em que o usuário já pegou entrada anterior: o que
// falta pro total (null se já atingiu). undefined = sem sobrecarga pra ele,
// vale a conta de sempre.
function overloadStake(overload: TipOverloadDto | null): number | null | undefined {
  if (!overload || overload.userBets === 0 || overload.remainingStake === null) return undefined;
  return overload.remainingStake > 0 ? overload.remainingStake : null;
}

// Mesma conta do processBetText do bot: a tip carrega só a % da banca, o
// valor absoluto sai dela, e o limite (🚦) corta por cima quando existe.
// Sem banca definida não há stake: a tela pede o valor em Editar.
function computeStake(
  percent: number | string | null,
  limit: number | null,
  banca: number | null,
): number | null {
  if (percent === null || banca === null) return null;
  let stake = (Number(percent) / 100) * banca;
  if (limit !== null) stake = Math.min(stake, limit);
  return Number.isFinite(stake) && stake > 0 ? Number(stake.toFixed(2)) : null;
}

// Mesmo casamento que a aposta faz na hora de planilhar, só que aqui é só pra
// exibir: a tip ainda não virou aposta, e o horário é o que decide se dá tempo
// de entrar. Sem match confiável devolve null — data errada é pior que nenhuma.
function resolveEventStartAt(
  game: string | null,
  market: string | null,
  sport: string | null,
  candidatos: CandidateEvent[],
  cache: MatchCache,
): Date | null {
  if (!game || !candidatos.length) return null;
  try {
    return (
      matchEvent(game, market ?? '', candidatos, sport ?? undefined, cache)
        ?.startAt ?? null
    );
  } catch {
    return null;
  }
}
