import type { ColumnType, Insertable, Selectable, Updateable } from "kysely";
import type { BettingHouseId } from "./BettingHouse";
import type { UserId } from "./Users";

export type HouseAccountId = number & { __type: "HouseAccountId" };

// Uma conta do usuário numa casa. Só conta quem tem duas ou mais ativas: aí o
// limite da tip vale em cada uma e a aposta é dividida entre elas.
export default interface HouseAccountsTable {
  id: ColumnType<HouseAccountId, HouseAccountId | undefined, never>;
  userId: ColumnType<UserId, UserId, never>;
  houseId: ColumnType<BettingHouseId, BettingHouseId, never>;
  name: ColumnType<string, string, string>;
  isActive: ColumnType<boolean, boolean | undefined, boolean>;
  createdAt: ColumnType<Date, Date | undefined, never>;
  updatedAt: ColumnType<Date, Date | undefined, Date>;
}

export type HouseAccount = Selectable<HouseAccountsTable>;
export type NewHouseAccount = Insertable<HouseAccountsTable>;
export type UpdateHouseAccount = Updateable<HouseAccountsTable>;
