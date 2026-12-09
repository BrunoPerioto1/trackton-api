import type { ColumnType, Insertable, Selectable } from 'kysely';
import type { TipId } from './Tips';
import type { UserId } from './Users';

// Cópia de tip que não chegou ao usuário depois das novas tentativas
// (ver migrations/20261209_tip_delivery_failures.sql).
export default interface TipDeliveryFailuresTable {
  id: ColumnType<number, number | undefined, never>;
  tipId: ColumnType<TipId, TipId, never>;
  userId: ColumnType<UserId, UserId, never>;
  stage: ColumnType<'membro' | 'envio', 'membro' | 'envio', never>;
  error: ColumnType<string, string, never>;
  attempts: ColumnType<number, number, never>;
  createdAt: ColumnType<Date, Date | undefined, never>;
}

export type TipDeliveryFailure = Selectable<TipDeliveryFailuresTable>;
export type NewTipDeliveryFailure = Insertable<TipDeliveryFailuresTable>;
