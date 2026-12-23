import { BadRequestException, Injectable, NotFoundException, Logger } from '@nestjs/common';
import { TipsRepository } from '../infra/repository/tips.repository';
import { UsersService } from '../users/users.service';
import { BetService, TipAlreadyPlanilhadaException } from '../bet/bet.service';
import { HouseService } from '../house/house.service';
import { HouseAccountService } from '../house/house-account.service';
import {
  allocateStake,
  isMultiAccount,
  pendingPartsOf,
  sumStakes,
  totalLimit,
  type ActiveAccount,
} from '../house/house-accounts.util';
import type { AccountStake } from '../db_types/Bet';
import { TipDeliverySyncService } from '../telegram/tip-delivery-sync.service';
import { matchHouseIdByName } from '../common/utils/house-match.util';
import { extractAltHouses } from '../telegram/utils/alt-house.util';
import { compactTipText } from '../telegram/utils/tip-text.util';
import { readSlipLink, slipUrl } from '../telegram/utils/slip-link.util';
import {
  entersFull,
  entryInstant,
  matchUserEntries,
  parseOverloadNote,
  userOverload,
  type EntryTip,
  type OverloadNote,
} from '../telegram/utils/overload-note.util';
import { completeNote, type QuotedTip } from '../telegram/utils/quoted-tip.util';
import { QuotedTips } from './quoted-tips';
import { normalizeBetData } from '../bet/bet-normalization';
import { createMatchCache, dataDoJogoNaTip, matchEvent, paresDeBusca, type Referencia } from '../bet/event-matching';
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
  TipSlipDto,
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

// Tip mais velha que isso a extensão não abre: a odd já andou.
const SLIP_WINDOW_MS = 10 * 60 * 1000;

@Injectable()
export class TipsService {
  private readonly logger = new Logger(TipsService.name);
  private readonly quotedTips = new QuotedTips((snippets, since) =>
    this.tipsRepository.findTipsContaining(snippets, since),
  );

  constructor(
    private readonly tipsRepository: TipsRepository,
    private readonly usersService: UsersService,
    private readonly betService: BetService,
    private readonly houseService: HouseService,
    private readonly accountService: HouseAccountService,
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
    // Planilhada só em parte das contas: a tela manda as que faltavam.
    const existing = await this.betService.findBetByTip(tipId, userId);
    if (existing) return this.completeTip(tipId, userId, overrides, existing);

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

    // Múltiplas contas: a tela manda quanto foi em cada uma; sem isso, quem
    // tem 2+ ativas só usa a conta seguinte no que passar do 🚦 da primeira
    // (o 🚦 do canal é só da casa principal).
    const accounts = await this.accountService.active(userId, houseId);
    let accountStakes: AccountStake[] | null = null;
    let stake: number | null;
    if (overrides.accounts?.length) {
      // A stake é só das contas de agora; as pendentes entram na aposta marcadas.
      const later = overrides.pendingAccounts ?? [];
      const picked = pickAccountStakes([...overrides.accounts, ...later], accounts);
      stake = sumStakes(picked.slice(0, overrides.accounts.length));
      const pendingIds = new Set(later.map((a) => a.accountId));
      accountStakes = accounts.flatMap((a) => {
        const part = picked.find((p) => p.accountId === a.id);
        return part ? [pendingIds.has(a.id) ? { ...part, pending: true } : part] : [];
      });
    } else {
      stake = overrides.stake ?? (await this.resolveStake(tip, userId, delivery?.text, accounts));
      if (stake !== null && isMultiAccount(accounts) && houseId === tipHouseId) {
        const perAccount = fromDelivery(delivery?.text, tip.text, extractLimitFromText);
        const parts = allocateStake(stake, accounts, perAccount);
        if (parts.length >= 2) accountStakes = parts;
      }
    }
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
        accountStakes,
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
        parts: bet.accountStakes,
      });
      return { bet, alreadyExisted: false };
    } catch (error) {
      // Clique duplo: os dois passaram pela consulta acima antes de qualquer
      // insert, e o índice único barrou o segundo.
      if (!(error instanceof TipAlreadyPlanilhadaException)) throw error;
      const bet = await this.betService.findBetByTip(tipId, userId);
      if (!bet) throw error;
      return this.completeTip(tipId, userId, overrides, bet);
    }
  }

  // Soma na aposta da tip as contas que estavam pendentes. `completed` separa
  // isso do clique repetido; `alreadyExisted` segue true porque a aposta não é
  // nova (o Desfazer do lote apaga só as que ele criou).
  private async completeTip<T>(tipId: number, userId: number, overrides: PlanilharTipDto, existing: T) {
    if (!overrides.accounts?.length) return { bet: existing, alreadyExisted: true, completed: false };
    const res = await this.betService.planAccounts(tipId, userId, overrides.accounts, overrides.odd);
    if (!res?.changed) return { bet: res?.bet ?? existing, alreadyExisted: true, completed: false };
    await this.syncPlanned(tipId, userId, res.bet);
    return { bet: res.bet, alreadyExisted: true, completed: true };
  }

  private syncPlanned(tipId: number, userId: number, bet: { id: number; accountStakes: AccountStake[] | null }) {
    return this.deliverySync.sync({ id: userId }, tipId, {
      kind: 'planilhado',
      betId: Number(bet.id),
      parts: bet.accountStakes,
    });
  }

  /**
   * "Caiu" da tela. Com parte das contas já planilhada, a aposta fica só com
   * elas em vez de a tip ser descartada. A cópia no Telegram acompanha.
   */
  async dismissFromApp(tipId: number, userId: number) {
    const closed = await this.betService.closePendingAccounts(tipId, userId);
    if (closed?.changed) return this.syncPlanned(tipId, userId, closed.bet);
    await this.dismissTip(tipId, userId);
    await this.deliverySync.sync({ id: userId }, tipId, { kind: 'caiu' });
  }

  // A entrega manda, igual à lista: é a "🎯 Recomendação de aposta" que o
  // usuário viu na DM. Sem entrega, refaz a conta com a banca de agora.
  private async resolveStake(
    tip: { id: number | string; text: string; percent: number | string | null; createdAt: Date },
    userId: number,
    deliveryText: string | undefined,
    accounts: ActiveAccount[] = [],
  ): Promise<number | null> {
    const limit = fromDelivery(deliveryText, tip.text, extractLimitFromText);
    // Sobrecarga em que o usuário já pegou entrada anterior: vale o que falta
    // pra regra agora, igual ao botão da lista (a 🎯 da entrega pode ser de
    // antes dele planilhar a anterior).
    if (parseOverloadNote(tip.text)) {
      const banca = await this.usersService.getUserStake(userId);
      const left = overloadStake(await this.overloadForUser(userId, tip, limit, banca));
      if (left !== undefined) return left;
    }
    // Com 2+ contas o 🚦 vale em cada uma. A 🎯 da entrega pode ter saído
    // antes da conta nova, então a conta é refeita com o limite somado.
    if (isMultiAccount(accounts)) {
      const banca = await this.usersService.getUserStake(userId);
      const multi = computeStake(tip.percent, totalLimit(limit, accounts.length), banca);
      if (multi !== null) return multi;
    }
    const delivered = extractRecommendedStakeFromText(deliveryText ?? '');
    if (delivered !== null) return delivered;
    const banca = await this.usersService.getUserStake(userId);
    return computeStake(tip.percent, limit, banca);
  }

  /**
   * Sobrecarga da tip pra este usuário: a nota do canal + o que ele já
   * apostou nas entradas anteriores. Cada "•" é casado pelo horário com a
   * tip que saiu naquele minuto; sem "•" (aporte), vale a tip citada no fim.
   * Só conta a que ele planilhou. null quando a tip não tem nota.
   */
  async overloadForUser(
    userId: number,
    tip: { id: number | string; text: string; percent: number | string | null; createdAt: Date },
    limit: number | null,
    banca: number | null,
  ): Promise<TipOverloadDto | null> {
    const note = parseOverloadNote(tip.text);
    if (!note) return null;
    if (note.mode) {
      const quoted = await this.quotedOverloads(userId, [tip]);
      return quotedOverloadDto(note, tip, limit, banca, quoted);
    }
    const candidates = await this.tipsRepository.findTipsAtMinutes(userId as UserId, entryMinutes(note, tip.createdAt));
    return overloadDto(note, tip, limit, banca, candidates);
  }

  // Das tips que citam a entrada anterior: a cadeia de citadas e quanto o
  // usuário apostou em cada uma.
  private async quotedOverloads(
    userId: number,
    tips: { id: number | string; text: string; createdAt: Date }[],
  ): Promise<QuotedOverloads> {
    const chains = await this.quotedTips.chains(tips);
    const ids = new Set([...chains.values()].flat(2).map((t) => t.id));
    const bets = await this.tipsRepository.findStakesByTip(userId as UserId, [...ids]);
    return { chains, stakes: new Map(bets.map((b) => [Number(b.tipId), Number(b.stake)])) };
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

    const [counts, pendentes, pageRows, banca, houses, accountsByHouse] = await Promise.all([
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
      this.accountService.activeByHouse(userId),
    ]);

    // Sobrecargas da página e das pendentes: as tips dos minutos de todas as
    // entradas ("• … · 13/12 11h21") numa consulta só, com a aposta do usuário.
    const notes = new Map<number, OverloadNote>();
    for (const row of [...pendentes, ...pageRows]) {
      const note = parseOverloadNote(row.text);
      if (note) notes.set(Number(row.id), note);
    }
    const minutes = [...pendentes, ...pageRows].flatMap((row) => {
      const note = notes.get(Number(row.id));
      return note ? entryMinutes(note, row.createdAt) : [];
    });
    const quoting = new Map(
      [...pendentes, ...pageRows].filter((row) => notes.get(Number(row.id))?.mode).map((row) => [Number(row.id), row]),
    );
    const [entryTips, quoted] = await Promise.all([
      this.tipsRepository.findTipsAtMinutes(uid, [...new Map(minutes.map((m) => [m.getTime(), m])).values()]),
      this.quotedOverloads(userId, [...quoting.values()]),
    ]);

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
      const limit = fromDelivery(row.deliveryText, row.text, extractLimitFromText);
      const houseName = fromDelivery(row.deliveryText, row.text, extractHouseFromText);
      // Planilhada em parte das contas: a casa é a da aposta (as contas são
      // dela) e a stake é só o que falta.
      const parts = row.betAccountStakes ?? [];
      const open = row.openAccounts ? pendingPartsOf(parts) : [];
      const tipHouseId = houseIdOf(houseName);
      const houseId = open.length && row.betHouseId != null ? Number(row.betHouseId) : tipHouseId;
      // A entrega tem o número que o usuário já viu na DM, então ela manda.
      // Sem entrega (tip anterior ao vínculo, ou filtrada na hora do fan-out)
      // refaz a mesma conta — é o que o Planilhar usaria de qualquer forma, e
      // o campo da tela precisa abrir preenchido pra valer a pena.
      const note = notes.get(Number(row.id));
      const overload = !note
        ? null
        : note.mode
          ? quotedOverloadDto(note, row, limit, banca, quoted)
          : overloadDto(note, row, limit, banca, entryTips);
      // Sobrecarga com entrada anterior planilhada: vale o que falta pra
      // regra agora, não a 🎯 da entrega (pode ser de antes de ele pegar a
      // anterior) nem a % cheia.
      const left = overloadStake(overload);
      // Múltiplas contas: o limite vale em cada conta ativa, e a 🎯 da
      // entrega pode ser de antes da conta nova; refaz com o limite somado.
      const accounts = (houseId !== null && accountsByHouse.get(houseId)) || [];
      const accountCount = accounts.length;
      const multiStake =
        !open.length && left === undefined && accountCount >= 2
          ? computeStake(row.percent, totalLimit(limit, accountCount), banca)
          : null;
      const stake = open.length
        ? sumStakes(open)
        : left !== undefined
          ? left
          : (multiStake ??
            extractRecommendedStakeFromText(row.deliveryText ?? '') ??
            computeStake(row.percent, limit, banca));

      // Cada conta é um bilhete: o link leva a parte da primeira, como no bot.
      const slipStake =
        open[0]?.stake ??
        (stake !== null ? (allocateStake(stake, accounts, limit)[0]?.stake ?? stake) : null);
      // O link do canal é da casa principal: apostada em outra, não serve.
      const link = houseId === tipHouseId ? extractLinkFromText(row.text) : null;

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
        status: open.length ? 'pending' : row.betId != null ? 'planilhada' : row.dismissalId != null ? 'caiu' : 'pending',
        betId: row.betId != null ? Number(row.betId) : null,
        // Nome cadastrado quando casou: o canal escreve "bet365", a lista de
        // apostas mostra "BET365" — a mesma casa com duas grafias na tela.
        house: houses?.find((h) => h.id === houseId)?.name ?? houseName,
        houseId,
        game: extractGameFromText(row.text),
        sport: extractSportFromText(row.text),
        market: extractMarketFromText(row.text),
        odd,
        percent: row.percent != null ? Number(row.percent) : null,
        limit,
        accountCount,
        accounts: parts.length
          ? parts.map((p) => ({ accountId: p.accountId, name: p.name, stake: p.stake, pending: !!p.pending }))
          : null,
        recommendedStake: stake,
        potentialProfit:
          (multiStake !== null && odd !== null ? Number((multiStake * odd - multiStake).toFixed(2)) : null) ??
          (left === undefined && !open.length ? extractPotentialProfitFromText(row.deliveryText ?? '') : null) ??
          (stake !== null && odd !== null ? Number((stake * odd - stake).toFixed(2)) : null),
        link: link && slipUrl(link, houseName, slipStake, odd),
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
    const textos = new Map(pageRows.map((row) => [Number(row.id), row.text]));
    const data = pagina.map((item) => {
      const jogo = dataDoJogoNaTip(textos.get(item.id));
      return {
        ...item,
        eventStartAt:
          item.eventStartAt ??
          resolveEventStartAt(item.game, item.market, item.sport, candidatos, cache, {
            hora: new Date(item.createdAt),
            jogo,
          }) ??
          // Jogo que o provider não tem, ou que só apareceu depois da coleta
          // (chave de e-sports sai em cima da hora): vale o 📆 da própria tip.
          jogo,
      };
    });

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

  /**
   * Tips recentes pra extensão do computador abrir na casa. Só leitura: quem
   * aposta é o usuário, no "Sim" da tela, e planilhar é outra chamada.
   */
  async slipsForUser(userId: number): Promise<TipSlipDto[]> {
    const now = Date.now();
    const rows = await this.tipsRepository.findPendingDeliveries(userId as UserId, new Date(now - SLIP_WINDOW_MS));
    return rows.flatMap((row) => {
      const link = readSlipLink(row.text, row.entities);
      if (!link) return [];
      return [
        {
          id: Number(row.id),
          // Idade, não horário: o relógio do computador pode estar errado.
          ageSeconds: Math.max(0, Math.round((now - new Date(row.createdAt).getTime()) / 1000)),
          house: extractHouseFromText(row.text),
          game: extractGameFromText(row.text),
          market: extractMarketFromText(row.text),
          ...link,
        },
      ];
    });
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

  /** Devolve a tip pra fila; a que tem aposta não estava descartada, e o card dela fica como está. */
  async undismissFromApp(tipId: number, userId: number) {
    await this.undismissTip(tipId, userId);
    if (await this.betService.findBetByTip(tipId, userId)) return;
    await this.deliverySync.sync({ id: userId }, tipId, { kind: 'pendente' });
  }

  /** Desfaz o Planilhar: apaga a aposta e devolve a tip (e a cópia no Telegram) para as pendentes. */
  async unplanFromApp(tipId: number, userId: number) {
    await this.betService.unplanTip(tipId, userId);
    // Tip marcada como caiu antes de ser planilhada voltaria pra Caíram.
    await this.undismissTip(tipId, userId);
    await this.deliverySync.sync({ id: userId }, tipId, { kind: 'pendente' });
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

// Minutos (UTC) em que as entradas anteriores da sobrecarga saíram.
function entryMinutes(note: OverloadNote, tipCreatedAt: Date): Date[] {
  return note.entries.flatMap((e) => entryInstant(e, new Date(tipCreatedAt)) ?? []);
}

// A nota do canal vista pelo usuário: as entradas casadas com as tips que ele
// planilhou, e quanto apostar nesta (ver userOverload).
function overloadDto(
  note: OverloadNote,
  tip: { id: number | string; percent: number | string | null; createdAt: Date },
  limit: number | null,
  banca: number | null,
  candidates: EntryTip[],
): TipOverloadDto {
  return userOverload(note, {
    tipPercent: tip.percent != null ? Number(tip.percent) : null,
    limit,
    banca,
    userStakes: matchUserEntries(note, tip, candidates),
  });
}

interface QuotedOverloads {
  chains: Map<number, QuotedTip[][]>;
  /** Stake do usuário por tip. */
  stakes: Map<number, number>;
}

// Mesma conta da overloadDto, com as entradas vindas das tips citadas.
function quotedOverloadDto(
  note: OverloadNote,
  tip: { id: number | string; text: string; percent: number | string | null },
  limit: number | null,
  banca: number | null,
  quoted: QuotedOverloads,
): TipOverloadDto {
  const percent = tip.percent != null ? Number(tip.percent) : null;
  const full = completeNote(note, { text: tip.text, percent }, quoted.chains.get(Number(tip.id)) ?? []);
  return userOverload(full.note, {
    tipPercent: percent,
    limit,
    banca,
    userStakes: full.tipIds.flatMap((id) => quoted.stakes.get(id) ?? []),
  });
}

// Stake de uma sobrecarga em que o usuário já pegou entrada anterior: o que
// falta pra regra (null = não entrar). undefined = não pegou nenhuma, vale a
// conta de sempre.
function overloadStake(overload: TipOverloadDto | null): number | null | undefined {
  if (!overload || entersFull(overload.reason) || overload.remainingStake === null) return undefined;
  return overload.remainingStake > 0 ? overload.remainingStake : null;
}

// O que a tela mandou por conta, conferido contra as contas ativas da casa:
// conta de outra casa, pausada ou repetida é recusada.
function pickAccountStakes(
  chosen: { accountId: number; stake: number }[],
  active: ActiveAccount[],
): AccountStake[] {
  const seen = new Set<number>();
  return chosen.map(({ accountId, stake }) => {
    const account = active.find((a) => a.id === accountId);
    if (!account || seen.has(accountId))
      throw new BadRequestException('Conta inválida pra essa casa. Confira as contas em Casas.');
    seen.add(accountId);
    return { accountId, name: account.name, stake: Number(Number(stake).toFixed(2)) };
  });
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
// de entrar. Sem match confiável devolve null, e quem chama usa o 📆 da tip.
function resolveEventStartAt(
  game: string | null,
  market: string | null,
  sport: string | null,
  candidatos: CandidateEvent[],
  cache: MatchCache,
  referencia: Referencia,
): Date | null {
  if (!game || !candidatos.length) return null;
  try {
    return (
      matchEvent(game, market ?? '', candidatos, sport ?? undefined, cache, referencia)
        ?.startAt ?? null
    );
  } catch {
    return null;
  }
}
