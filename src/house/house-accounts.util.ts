import type { AccountStake } from '../db_types/Bet';

/** Conta ativa como as regras daqui precisam: id e nome. */
export interface ActiveAccount {
  id: number;
  name: string;
}

/**
 * Só existe "múltiplas contas" com duas ou mais ativas. Com uma (ou nenhuma
 * cadastrada) a casa funciona como sempre: limite e stake de conta única.
 */
export function isMultiAccount(accounts: readonly unknown[] | null | undefined): boolean {
  return (accounts?.length ?? 0) >= 2;
}

/** O 🚦 da tip vale por conta: R$ 50 com 2 contas ativas = até R$ 100 no total. */
export function totalLimit(limit: number | null, accounts: number): number | null {
  if (limit === null) return null;
  return Number((limit * Math.max(1, accounts)).toFixed(2));
}

/**
 * Quantas contas a stake precisa. A segunda conta só entra quando a stake
 * passa do 🚦 de uma conta: R$ 70 com limite de R$ 50 = 2 contas; R$ 70 com
 * limite de R$ 10.000 (ou sem limite) = 1 conta.
 */
export function accountsNeeded(stake: number, limit: number | null, available: number): number {
  if (available < 2 || limit === null || !(limit > 0) || !Number.isFinite(stake)) return 1;
  const cents = Math.round(stake * 100);
  const perAccount = Math.round(limit * 100);
  if (cents <= perAccount) return 1;
  return Math.min(available, Math.ceil(cents / perAccount));
}

/**
 * Reparte a stake entre as contas só quando o 🚦 de uma não basta: enche a
 * primeira até o limite e o resto vai pra seguinte (R$ 70 com limite de R$ 50
 * = R$ 50 + R$ 20). Cabendo numa conta, sai uma parte só, na primeira. O que
 * passar do limite somado (não acontece com a stake já cortada) fica na
 * última, pra soma das partes ser sempre a stake.
 */
export function allocateStake(
  total: number,
  accounts: readonly ActiveAccount[],
  limit: number | null,
): AccountStake[] {
  if (!accounts.length) return [];
  const n = accountsNeeded(total, limit, accounts.length);
  let left = Math.round(total * 100);
  const perAccount = limit !== null ? Math.round(limit * 100) : left;
  return accounts.slice(0, n).map((account, i) => {
    const cents = i === n - 1 ? left : Math.min(left, perAccount);
    left -= cents;
    return { accountId: account.id, name: account.name, stake: cents / 100 };
  });
}

/**
 * Divide a stake total em partes iguais entre as contas, em centavos. O que
 * sobra da divisão (R$ 0,01 em R$ 100,01 / 2) vai pra primeira conta, então a
 * soma das partes é sempre a stake total.
 */
export function splitStake(total: number, accounts: readonly ActiveAccount[]): AccountStake[] {
  if (!accounts.length) return [];
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / accounts.length);
  const rest = cents - base * accounts.length;
  return accounts.map((account, i) => ({
    accountId: account.id,
    name: account.name,
    stake: (base + (i === 0 ? rest : 0)) / 100,
  }));
}

/** Soma das partes, em centavos pra não acumular erro de float. */
export function sumStakes(parts: readonly { stake: number }[]): number {
  return parts.reduce((sum, p) => sum + Math.round(p.stake * 100), 0) / 100;
}

/** "Conta 1 R$ 50,00 · Conta 2 R$ 50,00": banner do bot e resumo da aposta. */
export function formatAccountStakes(parts: readonly AccountStake[]): string {
  return parts.map((p) => `${p.name} R$ ${brl(p.stake)}`).join(' · ');
}

export function brl(value: number): string {
  return value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
