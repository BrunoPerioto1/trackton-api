import { Inject, Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import { DATABASE_WRITE_CONNECTION } from '../db/db.module';
import type { Database } from '../db/database.types';
import type { BetAsk, NewBetAsk } from '../../db_types/BetAsks';
import type { TipId } from '../../db_types/Tips';
import type { UserId } from '../../db_types/Users';

/**
 * Cada troca de estado é um UPDATE com o estado anterior no WHERE: dois toques
 * ou duas consultas ao mesmo tempo, só um passa. Sempre no writer, porque o
 * toque no celular e a consulta do computador chegam segundos um do outro.
 */
@Injectable()
export class BetAskRepository {
  constructor(@Inject(DATABASE_WRITE_CONNECTION) private readonly db: Kysely<Database>) {}

  async countForTip(userId: number, tipId: number): Promise<number> {
    const row = await this.db
      .selectFrom('betAsks')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('userId', '=', userId as UserId)
      .where('tipId', '=', tipId as TipId)
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  async create(ask: NewBetAsk): Promise<BetAsk> {
    return this.db.insertInto('betAsks').values(ask).returningAll().executeTakeFirstOrThrow();
  }

  async setMessage(id: number, messageId: number): Promise<void> {
    await this.db.updateTable('betAsks').set({ messageId }).where('id', '=', id).execute();
  }

  async findForTelegram(id: number, telegramUserId: number): Promise<BetAsk | undefined> {
    return this.db
      .selectFrom('betAsks')
      .selectAll()
      .where('id', '=', id)
      .where('telegramUserId', '=', telegramUserId)
      .executeTakeFirst();
  }

  /** O toque no celular: só do dono, uma vez, no prazo e com o computador vivo. */
  async answer(id: number, telegramUserId: number, status: 'sim' | 'nao', now: Date, aliveSince: Date) {
    return this.db
      .updateTable('betAsks')
      .set({ status, answeredAt: now })
      .where('id', '=', id)
      .where('telegramUserId', '=', telegramUserId)
      .where('status', '=', 'aguardando')
      .where('expiresAt', '>', now)
      .where('seenAt', '>', aliveSince)
      .returningAll()
      .executeTakeFirst();
  }

  /** O computador avisando que está de olho. */
  async touch(id: number, userId: number, now: Date) {
    return this.db
      .updateTable('betAsks')
      .set({ seenAt: now })
      .where('id', '=', id)
      .where('userId', '=', userId as UserId)
      .returningAll()
      .executeTakeFirst();
  }

  /** Entrega o Sim ao computador uma vez só, e só enquanto é recente. */
  async takeYes(id: number, answeredSince: Date) {
    return this.db
      .updateTable('betAsks')
      .set({ status: 'enviada' })
      .where('id', '=', id)
      .where('status', '=', 'sim')
      .where('answeredAt', '>', answeredSince)
      .returningAll()
      .executeTakeFirst();
  }

  /** undefined se já estava encerrada. */
  async close(id: number, userId: number) {
    return this.db
      .updateTable('betAsks')
      .set({ status: 'encerrada' })
      .where('id', '=', id)
      .where('userId', '=', userId as UserId)
      .where('status', '!=', 'encerrada')
      .returningAll()
      .executeTakeFirst();
  }

  async closeOpenForTip(userId: number, tipId: number) {
    return this.db
      .updateTable('betAsks')
      .set({ status: 'encerrada' })
      .where('userId', '=', userId as UserId)
      .where('tipId', '=', tipId as TipId)
      .where('status', '!=', 'encerrada')
      .returningAll()
      .execute();
  }
}
