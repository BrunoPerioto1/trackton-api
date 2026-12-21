import type { ColumnType, Insertable, Selectable, Updateable } from "kysely";
import type { BettingHouseId } from "./BettingHouse";
import type { UserId } from "./Users";
import type { TipId } from "./Tips";
import type { SportId } from "./Sports";

export type BetId = number & { __type: "BetId" };

export interface AccountStake {
  accountId: number;
  name: string;
  stake: number;
  /** Ainda não planilhada nesta conta: não entra na stake da aposta. */
  pending?: boolean;
}

export default interface BetsTable {
  id: ColumnType<BetId, BetId | undefined, never>;
  source: ColumnType<
    'telegram' | 'app' | null,
    'telegram' | 'app' | undefined,
    never
  >;
  sourceType: ColumnType<
    'text' | 'image' | 'audio' | 'manual' | null,
    'text' | 'image' | 'audio' | 'manual' | undefined,
    never
  >;
  telegramMessageId: ColumnType<number | null, number | undefined, never>;
  telegramChatId: ColumnType<string | null, string | undefined, never>;
  game: ColumnType<string, string, string>;
  stake: ColumnType<number, number, number>; // DECIMAL(10,2)
  odd: ColumnType<number, number, number>;   // DECIMAL(5,2)
  houseId: ColumnType<BettingHouseId | null, BettingHouseId | null, BettingHouseId | null>;
  market: ColumnType<string, string, string>;
  sport: ColumnType<string, string, string>;
  // Preenchido pelo trigger bets_normalize_sport a partir de `sport`.
  sportId: ColumnType<SportId | null, never, never>;
  profit: ColumnType<number | null, number | null, number | null>;
  cashoutValue: ColumnType<number | null, number | null, number | null>;
  userId: ColumnType<UserId | null, UserId | null | undefined, UserId | null>;
  tipId: ColumnType<TipId | null, TipId | null | undefined, TipId | null>;
  betTime: ColumnType<Date, Date | undefined, Date>;
  // Evento real casado na criacao da aposta. Tudo null = sem match confiavel;
  // a aposta existe do mesmo jeito, so nao tem horario de inicio do jogo.
  eventExternalId: ColumnType<string | null, string | null | undefined, string | null>;
  eventProvider: ColumnType<string | null, string | null | undefined, string | null>;
  eventStartAt: ColumnType<Date | null, Date | null | undefined, Date | null>;
  eventMatchConfidence: ColumnType<number | null, number | null | undefined, number | null>;
  // Quanto foi em cada conta da casa (múltiplas contas). null = conta única.
  // Insert/update mandam o JSON já serializado: o pg converte array JS em
  // array do Postgres, não em jsonb.
  accountStakes: ColumnType<AccountStake[] | null, string | null | undefined, string | null>;
  // Soft delete: apagar so' preenche isto. Toda leitura filtra `deletedAt is null`.
  deletedAt: ColumnType<Date | null, Date | null | undefined, Date | null>;
  createdAt: ColumnType<Date, Date | undefined, never>;
  updatedAt: ColumnType<Date, Date | undefined, Date>;
}

export type Bet = Selectable<BetsTable>;
export type NewBet = Insertable<BetsTable>;
export type UpdateBet = Updateable<BetsTable>;
