import { Inject, Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import {
  DATABASE_READ_CONNECTION,
  DATABASE_WRITE_CONNECTION,
} from '../db/db.module';
import type { Database } from '../db/database.types';
import type { NewTip, TipId } from '../../db_types/Tips';
import type { NewTipDelivery } from '../../db_types/TipDeliveries';
import type { NewTipDeliveryFailure } from '../../db_types/TipDeliveryFailures';
import type { UserId } from '../../db_types/Users';
import { ResultIdEnum } from '../../bet/dto/result-id.enum';

export interface TipListFilter {
  status?: 'pending' | 'planilhada' | 'caiu';
  q?: string;
}

// Aposta dividida que ainda tem conta por planilhar: a tip segue na fila. Sai
// dela quando a aposta é liquidada ou depois da janela de 48h, como a tip que
// ninguém tocou. Exige `tips as t` e `bets as b` na query.
const openAccounts = (since: Date) =>
  sql<boolean>`coalesce(
    b.account_stakes @> '[{"pending": true}]'::jsonb
    AND t.created_at >= ${since}
    AND EXISTS (SELECT 1 FROM bet_results obr WHERE obr.bet_id = b.id AND obr.result_id = ${ResultIdEnum.PENDING}),
    false)`;

const openSince = () => new Date(Date.now() - TipsRepository.UNTOUCHED_WINDOW_MS);

@Injectable()
export class TipsRepository {
  constructor(
    @Inject(DATABASE_WRITE_CONNECTION)
    private readonly dbWrite: Kysely<Database>,
    @Inject(DATABASE_READ_CONNECTION)
    private readonly dbRead: Kysely<Database>,
  ) {}

  // Idempotente por (chatId, messageId): o Telegram pode reentregar o mesmo
  // update de webhook, e handleTipsMessage não pode acabar criando duas tips
  // pra mesma mensagem do grupo. `created` diz se esta chamada inseriu — a
  // reentrega não pode refazer o fan-out e mandar a DM de novo.
  async create(tip: NewTip) {
    const inserted = await this.dbWrite
      .insertInto('tips')
      .values(tip)
      .onConflict((oc) => oc.columns(['chatId', 'messageId']).doNothing())
      .returningAll()
      .executeTakeFirst();

    if (inserted) return { tip: inserted, created: true };

    // Writer: a outra entrega pode ter acabado de inserir, e a réplica ainda
    // não ter a linha.
    const existing = await this.dbWrite
      .selectFrom('tips')
      .selectAll()
      .where('chatId', '=', tip.chatId)
      .where('messageId', '=', tip.messageId)
      .executeTakeFirstOrThrow();
    return { tip: existing, created: false };
  }

  async findById(tipId: TipId) {
    return this.dbRead
      .selectFrom('tips')
      .selectAll()
      .where('id', '=', tipId)
      .executeTakeFirst();
  }

  // Tip que ninguém encostou envelhece: o jogo já aconteceu e ela só engorda a
  // lista. Fora desta janela só entra tip já planilhada ou marcada como
  // "caiu" — essas são histórico e não somem nunca.
  //
  // É isto que impede o baque ao mexer na % do filtro: baixar o mínimo
  // ressuscitava toda tip do passado que passou a caber no novo corte.
  static readonly UNTOUCHED_WINDOW_MS = 48 * 60 * 60 * 1000;

  // Todas as tips relevantes pro filtro de % do usuário, com o id da aposta
  // (se já planilhou) e o id do dismissal (se marcou "aposta caiu") — quem
  // chama decide o que é "pendente" a partir desses dois campos.
  async findSummaryForUser(
    userId: UserId,
    minPercentFilter: number | null,
    // Só o matching de print usa: ele já descarta candidato de mais de 24h,
    // então não faz sentido varrer o histórico inteiro de tips por isso —
    // janela própria, mais apertada, no lugar da de 48h.
    since?: Date,
  ) {
    const untouchedSince = new Date(
      Date.now() - TipsRepository.UNTOUCHED_WINDOW_MS,
    );
    // Writer, nao a replica: a lista e reconstruida no mesmo clique que criou
    // a aposta, e com lag de replicacao o item recem-planilhado reaparecia.
    // E um comando manual, entao o custo extra no writer e desprezivel.
    return this.dbWrite
      .selectFrom('tips as t')
      .leftJoin('bets as b', (join) =>
        join.onRef('b.tipId', '=', 't.id').on('b.userId', '=', userId).on('b.deletedAt', 'is', null),
      )
      .leftJoin('tipDismissals as d', (join) =>
        join.onRef('d.tipId', '=', 't.id').on('d.userId', '=', userId),
      )
      // A cópia que o fan-out mandou pra ESTE usuário: é só nela que existe a
      // "🎯 Recomendação de aposta" (banca do usuário × % da tip). O texto da
      // tabela `tips` é a mensagem crua do canal, igual pra todo mundo.
      .leftJoin('tipDeliveries as td', (join) =>
        join.onRef('td.tipId', '=', 't.id').on('td.userId', '=', userId),
      )
      .select([
        't.id',
        't.text',
        't.chatId',
        't.messageId',
        't.hasMedia',
        't.percent',
        't.isAviso',
        // A URL do "Odd mudou? ... calcule quanto vale" é um text_link: só
        // existe aqui, não no texto da mensagem.
        't.entities',
        't.createdAt',
        'b.id as betId',
        // A aposta ja casou o evento quando foi criada, com a janela cheia. A
        // lista reaproveita esse valor em vez de recasar contra uma janela que
        // pode ja ter perdido o jogo.
        'b.eventStartAt as betEventStartAt',
        'b.accountStakes as betAccountStakes',
        'b.houseId as betHouseId',
        openAccounts(openSince()).as('openAccounts'),
        'd.id as dismissalId',
        'td.text as deliveryText',
      ])
      .where('t.percent', 'is not', null)
      .$if(since !== undefined, (qb) => qb.where('t.createdAt', '>=', since!))
      // Sem janela explícita do chamador vale a de 48h — mas só pra tip que o
      // usuário nunca tocou.
      .$if(since === undefined, (qb) =>
        qb.where((eb) =>
          eb.or([
            eb('t.createdAt', '>=', untouchedSince),
            eb('b.id', 'is not', null),
            eb('d.id', 'is not', null),
          ]),
        ),
      )
      .$if(minPercentFilter !== null, (qb) =>
        qb.where('t.percent', '>=', minPercentFilter as number),
      )
      .orderBy('t.createdAt', 'asc')
      .execute();
  }

  // Mesma base da findSummaryForUser (joins, janela de 48h pra tip não
  // tocada, filtro de %), sem o SELECT: cada consulta da tela escolhe o seu.
  private listBase(userId: UserId, minPercentFilter: number | null) {
    const untouchedSince = new Date(Date.now() - TipsRepository.UNTOUCHED_WINDOW_MS);
    return this.dbWrite
      .selectFrom('tips as t')
      .leftJoin('bets as b', (join) =>
        join.onRef('b.tipId', '=', 't.id').on('b.userId', '=', userId).on('b.deletedAt', 'is', null),
      )
      .leftJoin('tipDismissals as d', (join) => join.onRef('d.tipId', '=', 't.id').on('d.userId', '=', userId))
      .leftJoin('tipDeliveries as td', (join) => join.onRef('td.tipId', '=', 't.id').on('td.userId', '=', userId))
      .where('t.percent', 'is not', null)
      .where((eb) =>
        eb.or([eb('t.createdAt', '>=', untouchedSince), eb('b.id', 'is not', null), eb('d.id', 'is not', null)]),
      )
      .$if(minPercentFilter !== null, (qb) => qb.where('t.percent', '>=', minPercentFilter as number));
  }

  // Status e busca no SQL. A tela de Tips carregava o histórico inteiro (toda
  // tip planilhada ou "caiu" fica pra sempre) e paginava em memória.
  private listFiltered(userId: UserId, minPercentFilter: number | null, filter: TipListFilter) {
    const termo = filter.q?.trim();
    return this.listBase(userId, minPercentFilter)
      .$if(filter.status === 'planilhada', (qb) =>
        qb.where('b.id', 'is not', null).where(sql<boolean>`NOT ${openAccounts(openSince())}`),
      )
      .$if(filter.status === 'caiu', (qb) => qb.where('b.id', 'is', null).where('d.id', 'is not', null))
      .$if(filter.status === 'pending', (qb) =>
        qb.where((eb) =>
          eb.or([eb.and([eb('b.id', 'is', null), eb('d.id', 'is', null)]), openAccounts(openSince())]),
        ),
      )
      // Busca no texto da mensagem (jogo, mercado, casa). Curinga do LIKE
      // digitado pelo usuário vale como letra.
      .$if(!!termo, (qb) => qb.where('t.text', 'ilike', `%${termo!.replace(/[\\%_]/g, (c) => '\\' + c)}%`));
  }

  /** Página da lista (mais recente primeiro). Sem `page`, devolve tudo que casa com o filtro. */
  async findListRows(
    userId: UserId,
    minPercentFilter: number | null,
    filter: TipListFilter,
    page?: { limit: number; offset: number },
  ) {
    return this.listFiltered(userId, minPercentFilter, filter)
      .select([
        't.id',
        't.text',
        't.percent',
        't.isAviso',
        't.entities',
        't.createdAt',
        'b.id as betId',
        'b.eventStartAt as betEventStartAt',
        'b.accountStakes as betAccountStakes',
        'b.houseId as betHouseId',
        openAccounts(openSince()).as('openAccounts'),
        'd.id as dismissalId',
        'td.text as deliveryText',
      ])
      .orderBy('t.createdAt', 'desc')
      .orderBy('t.id', 'desc')
      .$if(!!page, (qb) => qb.limit(page!.limit).offset(page!.offset))
      .execute();
  }

  // Tips que saíram nos minutos das entradas de uma sobrecarga ("• 0,62% ·
  // … · 13/12 11h21"), com a aposta do usuário quando ele planilhou. Todas as
  // tips do minuto, não só as dele: com duas no mesmo minuto, a % e o jogo
  // dizem qual é a da entrada.
  async findTipsAtMinutes(userId: UserId, minutes: Date[]) {
    if (!minutes.length) return [];
    return this.dbWrite
      .selectFrom('tips as t')
      .leftJoin('bets as b', (join) =>
        join.onRef('b.tipId', '=', 't.id').on('b.userId', '=', userId).on('b.deletedAt', 'is', null),
      )
      .select(['t.id', 't.text', 't.percent', 't.createdAt', 'b.stake'])
      .where(sql<Date>`date_trunc('minute', t.created_at)`, 'in', minutes)
      .execute();
  }

  /** Tips com um dos trechos no texto: candidatas a ser a citada num aporte. */
  async findTipsContaining(snippets: string[], since: Date) {
    if (!snippets.length) return [];
    const patterns = snippets.map((s) => `%${s.replace(/[\\%_]/g, (c) => '\\' + c)}%`);
    return this.dbWrite
      .selectFrom('tips')
      .select(['id', 'text', 'percent', 'createdAt'])
      .where('createdAt', '>=', since)
      .where((eb) => eb.or(patterns.map((p) => eb('text', 'like', p))))
      .execute();
  }

  /** Stake do usuário em cada uma das tips que ele planilhou. */
  async findStakesByTip(userId: UserId, tipIds: number[]) {
    if (!tipIds.length) return [];
    return this.dbWrite
      .selectFrom('bets')
      .select(['tipId', 'stake'])
      .where('userId', '=', userId)
      .where('deletedAt', 'is', null)
      .where('tipId', 'in', tipIds as TipId[])
      .execute();
  }

  async countListRows(userId: UserId, minPercentFilter: number | null, filter: TipListFilter) {
    const row = await this.listFiltered(userId, minPercentFilter, filter)
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  /** Contadores das abas: ignoram busca e casa, como sempre fizeram. */
  async countByStatus(userId: UserId, minPercentFilter: number | null) {
    const open = openAccounts(openSince());
    const row = await this.listBase(userId, minPercentFilter)
      .select((eb) => [
        eb.fn
          .countAll<string>()
          .filterWhere((fb) => fb.and([fb('b.id', 'is not', null), sql<boolean>`NOT ${open}`]))
          .as('planilhadas'),
        eb.fn
          .countAll<string>()
          .filterWhere((fb) => fb.and([fb('b.id', 'is', null), fb('d.id', 'is not', null)]))
          .as('caidas'),
        eb.fn
          .countAll<string>()
          .filterWhere((fb) => fb.or([fb.and([fb('b.id', 'is', null), fb('d.id', 'is', null)]), open]))
          .as('pending'),
        // Contas que faltam nas divididas: planilhar uma delas não muda o
        // número de tips, e é por aqui que a tela aberta percebe.
        sql<string>`coalesce(sum(jsonb_array_length(
          jsonb_path_query_array(b.account_stakes, '$[*] ? (@.pending == true)')
        )) FILTER (WHERE ${open}), 0)`.as('pendingAccounts'),
      ])
      .executeTakeFirstOrThrow();
    return {
      pending: Number(row.pending),
      planilhadas: Number(row.planilhadas),
      caidas: Number(row.caidas),
      pendingAccounts: Number(row.pendingAccounts),
    };
  }

  async dismiss(tipId: TipId, userId: UserId) {
    const dismissed = await this.dbWrite
      .insertInto('tipDismissals')
      .values({ tipId, userId })
      .onConflict((oc) => oc.columns(['tipId', 'userId']).doNothing())
      .returningAll()
      .executeTakeFirst();
    return !!dismissed;
  }

  async isDismissed(tipId: TipId, userId: UserId) {
    const row = await this.dbRead
      .selectFrom('tipDismissals')
      .select('tipId')
      .where('tipId', '=', tipId)
      .where('userId', '=', userId)
      .executeTakeFirst();
    return !!row;
  }

  async undismiss(tipId: TipId, userId: UserId) {
    await this.dbWrite
      .deleteFrom('tipDismissals')
      .where('tipId', '=', tipId)
      .where('userId', '=', userId)
      .execute();
  }

  // Guarda só a última cópia de DM mandada pra esse (tip, usuário) — se a tip
  // for reenviada (botão Editar da lista), o registro anterior é substituído,
  // já que só a cópia mais recente é a que ainda está visível pro usuário.
  async insertDeliveryFailure(failure: NewTipDeliveryFailure) {
    await this.dbWrite.insertInto('tipDeliveryFailures').values(failure).execute();
  }

  async upsertDelivery(delivery: NewTipDelivery) {
    await this.dbWrite
      .insertInto('tipDeliveries')
      .values(delivery)
      .onConflict((oc) =>
        oc.columns(['tipId', 'userId']).doUpdateSet({
          messageId: delivery.messageId,
          hasMedia: delivery.hasMedia,
          text: delivery.text,
          entities: delivery.entities,
        }),
      )
      .execute();
  }

  /** Cópias entregues desde `since` que o usuário ainda não planilhou nem descartou. */
  async findPendingDeliveries(userId: UserId, since: Date) {
    // Writer: a extensão consulta segundos depois da entrega, e com lag de
    // replicação a aposta recém-planilhada voltaria como pendente.
    return this.dbWrite
      .selectFrom('tipDeliveries as td')
      .innerJoin('tips as t', 't.id', 'td.tipId')
      .leftJoin('bets as b', (join) =>
        join.onRef('b.tipId', '=', 't.id').on('b.userId', '=', userId).on('b.deletedAt', 'is', null),
      )
      .leftJoin('tipDismissals as d', (join) => join.onRef('d.tipId', '=', 't.id').on('d.userId', '=', userId))
      .select(['t.id', 't.createdAt', 'td.text', 'td.entities'])
      .where('td.userId', '=', userId)
      .where('t.createdAt', '>=', since)
      .where('b.id', 'is', null)
      .where('d.id', 'is', null)
      .orderBy('t.createdAt', 'asc')
      .execute();
  }

  async findDelivery(tipId: TipId, userId: UserId) {
    return this.dbRead
      .selectFrom('tipDeliveries')
      .selectAll()
      .where('tipId', '=', tipId)
      .where('userId', '=', userId)
      .executeTakeFirst();
  }
}
