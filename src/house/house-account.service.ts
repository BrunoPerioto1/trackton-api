import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { HouseAccountRepository } from '../infra/repository/house-account.repository';
import { HouseRepository } from '../infra/repository/house.repository';
import type { UserId } from '../db_types/Users';
import type { BettingHouseId } from '../db_types/BettingHouse';
import type { HouseAccountId } from '../db_types/HouseAccounts';
import type { ActiveAccount } from './house-accounts.util';
import type { HouseAccountDto } from './dto/house-account.dto';

/** Mais que isso numa casa só não é caso real, é clique repetido. */
export const MAX_ACCOUNTS_PER_HOUSE = 10;

@Injectable()
export class HouseAccountService {
  constructor(
    private readonly accounts: HouseAccountRepository,
    private readonly houses: HouseRepository,
  ) {}

  async list(userId: number): Promise<HouseAccountDto[]> {
    const rows = await this.accounts.findByUser(userId as UserId);
    return rows.map((r) => ({ ...r, id: Number(r.id), houseId: Number(r.houseId) }));
  }

  /** Contas ativas numa casa, na ordem em que foram criadas. */
  async active(userId: number, houseId: number | null | undefined): Promise<ActiveAccount[]> {
    if (!houseId) return [];
    const rows = await this.accounts.findActive(userId as UserId, houseId as BettingHouseId);
    return rows.map((r) => ({ id: Number(r.id), name: r.name }));
  }

  /** Contas ativas de cada usuário numa casa (fan-out da tip). */
  async activeByUser(houseId: number | null | undefined): Promise<Map<number, ActiveAccount[]>> {
    const out = new Map<number, ActiveAccount[]>();
    if (!houseId) return out;
    for (const r of await this.accounts.findActiveByHouse(houseId as BettingHouseId)) {
      const list = out.get(Number(r.userId)) ?? [];
      list.push({ id: Number(r.id), name: r.name });
      out.set(Number(r.userId), list);
    }
    return out;
  }

  /** Contas ativas do usuário por casa (lista de tips do app). */
  async activeByHouse(userId: number): Promise<Map<number, ActiveAccount[]>> {
    const out = new Map<number, ActiveAccount[]>();
    for (const r of await this.list(userId)) {
      if (!r.isActive) continue;
      const list = out.get(r.houseId) ?? [];
      list.push({ id: r.id, name: r.name });
      out.set(r.houseId, list);
    }
    return out;
  }

  async create(userId: number, houseId: number, name?: string): Promise<HouseAccountDto> {
    const house = await this.houses.findById(houseId as BettingHouseId);
    if (!house) throw new NotFoundException('Casa não encontrada.');
    const { n } = await this.accounts.countByHouse(userId as UserId, houseId as BettingHouseId);
    const count = Number(n);
    if (count >= MAX_ACCOUNTS_PER_HOUSE)
      throw new BadRequestException(`No máximo ${MAX_ACCOUNTS_PER_HOUSE} contas por casa.`);
    const row = await this.accounts.create(
      userId as UserId,
      houseId as BettingHouseId,
      name || `Conta ${count + 1}`,
    );
    return { ...row, id: Number(row.id), houseId: Number(row.houseId) };
  }

  async update(userId: number, id: number, changes: { name?: string; isActive?: boolean }): Promise<HouseAccountDto> {
    const row = await this.accounts.update(id as HouseAccountId, userId as UserId, changes);
    if (!row) throw new NotFoundException('Conta não encontrada.');
    return { ...row, id: Number(row.id), houseId: Number(row.houseId) };
  }

  // A aposta guarda o nome da conta junto da parte dela, então apagar a conta
  // não muda o histórico.
  async remove(userId: number, id: number): Promise<void> {
    const res = await this.accounts.delete(id as HouseAccountId, userId as UserId);
    if (!Number(res.numDeletedRows)) throw new NotFoundException('Conta não encontrada.');
  }
}
