import type { ColumnType, Insertable, Selectable } from 'kysely';
import type { TipId } from './Tips';
import type { UserId } from './Users';

export type BetAskKind = 'apostar' | 'entrou';
export type BetAskStatus = 'aguardando' | 'sim' | 'nao' | 'enviada' | 'encerrada';

// Pergunta mandada ao celular (ver migrations/20261217_bet_asks.sql).
export default interface BetAsksTable {
  id: ColumnType<number, never, never>;
  userId: ColumnType<UserId, UserId, never>;
  tipId: ColumnType<TipId, TipId, never>;
  telegramUserId: ColumnType<number, number, never>;
  messageId: ColumnType<number | null, never, number>;
  kind: ColumnType<BetAskKind, BetAskKind, never>;
  status: ColumnType<BetAskStatus, never, BetAskStatus>;
  body: ColumnType<string, string, never>;
  createdAt: ColumnType<Date, never, never>;
  expiresAt: ColumnType<Date, Date, never>;
  seenAt: ColumnType<Date, never, Date>;
  answeredAt: ColumnType<Date | null, never, Date>;
}

export type BetAsk = Selectable<BetAsksTable>;
export type NewBetAsk = Insertable<BetAsksTable>;
