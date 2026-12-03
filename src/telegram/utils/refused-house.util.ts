/**
 * Casa recusada no Perfil: a tip da casa principal (a do "🏠" ou a linha logo
 * depois de SOBRECARGA/AVISO) é comparada com a lista do usuário. A casa
 * alternativa ("… Abrir na Stake") não entra na conta.
 *
 * 'send' = segue normal · 'warn' = chega com aviso · 'skip' = não envia.
 */
export type RefusedHouseDecision = 'send' | 'warn' | 'skip';

export function refusedHouseDecision(
  houseId: number | null | undefined,
  user: { refusedHouseIds?: number[] | null; refusedHouseMode?: string | null },
): RefusedHouseDecision {
  if (houseId == null || !user.refusedHouseIds?.includes(houseId)) return 'send';
  return user.refusedHouseMode === 'skip' ? 'skip' : 'warn';
}

export const refusedHouseLine = (houseName: string) => `🚫 Você recusou a ${houseName}`;
