import { Inject, Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { Database } from '../db/database.types';
import { DATABASE_WRITE_CONNECTION } from '../db/db.module';
import type { UserId } from '../../db_types/Users';
import type { BettingHouseId } from '../../db_types/BettingHouse';
import type { HouseAccountId } from '../../db_types/HouseAccounts';

const COLUMNS = ['id', 'houseId', 'name', 'isActive', 'createdAt'] as const;

// Tudo pela conexão de escrita: a tela cadastra uma conta e logo em seguida
// planilha uma tip contando com ela.
@Injectable()
export class HouseAccountRepository {
  constructor(
    @Inject(DATABASE_WRITE_CONNECTION)
    private readonly db: Kysely<Database>,
  ) {}

  findByUser(userId: UserId) {
    return this.db
      .selectFrom('houseAccounts')
      .select(COLUMNS)
      .where('userId', '=', userId)
      .orderBy('houseId')
      .orderBy('id')
      .execute();
  }

  findActive(userId: UserId, houseId: BettingHouseId) {
    return this.db
      .selectFrom('houseAccounts')
      .select(['id', 'name'])
      .where('userId', '=', userId)
      .where('houseId', '=', houseId)
      .where('isActive', '=', true)
      .orderBy('id')
      .execute();
  }

  // Fan-out: as contas ativas de todo mundo numa casa, de uma vez só.
  findActiveByHouse(houseId: BettingHouseId) {
    return this.db
      .selectFrom('houseAccounts')
      .select(['id', 'name', 'userId'])
      .where('houseId', '=', houseId)
      .where('isActive', '=', true)
      .orderBy('id')
      .execute();
  }

  countByHouse(userId: UserId, houseId: BettingHouseId) {
    return this.db
      .selectFrom('houseAccounts')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('userId', '=', userId)
      .where('houseId', '=', houseId)
      .executeTakeFirstOrThrow();
  }

  create(userId: UserId, houseId: BettingHouseId, name: string) {
    return this.db
      .insertInto('houseAccounts')
      .values({ userId, houseId, name })
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
  }

  update(id: HouseAccountId, userId: UserId, changes: { name?: string; isActive?: boolean }) {
    return this.db
      .updateTable('houseAccounts')
      .set({ ...changes, updatedAt: new Date() })
      .where('id', '=', id)
      .where('userId', '=', userId)
      .returning(COLUMNS)
      .executeTakeFirst();
  }

  delete(id: HouseAccountId, userId: UserId) {
    return this.db
      .deleteFrom('houseAccounts')
      .where('id', '=', id)
      .where('userId', '=', userId)
      .executeTakeFirst();
  }
}
