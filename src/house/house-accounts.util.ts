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

/** O 🚦 da tip vale por conta: R$ 50 com 2 contas ativas = R$ 100 no total. */
export function totalLimit(limit: number | null, accounts: number): number | null {
  if (limit === null) return null;
  return Number((limit * Math.max(1, accounts)).toFixed(2));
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
