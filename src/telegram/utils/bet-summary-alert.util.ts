import type { AccountStake } from '../../db_types/Bet';
import { brl } from '../../house/house-accounts.util';

// O pop-up (answerCbQuery com show_alert) do Telegram aceita no máximo 200
// caracteres (UTF-16, emoji conta 2); o mercado é o único campo longo, então ele é que encolhe.
export const ALERT_MAX = 200;
// Sobrando menos que isso pro mercado, a linha das contas fica de fora.
const MARKET_MIN = 30;

export interface BetSummary {
  stake: number | string;
  odd: number | string;
  market: string | null;
  betTime: Date | string;
  houseName: string | null;
  accountStakes?: AccountStake[] | null;
}

export function betSummaryAlert(bet: BetSummary): string {
  const hora = new Date(bet.betTime).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });
  const stake = Number(bet.stake).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const head = `✅ Aposta salva\n\n🕐 ${hora} · 💰 R$ ${stake}\n📈 Odd ${Number(bet.odd).toFixed(3)}\n🏆 `;
  let tail = `\n🏢 ${bet.houseName ?? 'N/A'}`;
  if (bet.accountStakes && bet.accountStakes.length >= 2) {
    const contas = `\n👥 ${bet.accountStakes.map((p) => `${p.pending ? '⏳' : '✅'} ${p.name} R$ ${brl(p.stake)}`).join(' · ')}`;
    if (ALERT_MAX - head.length - tail.length - contas.length >= MARKET_MIN) tail += contas;
  }
  const room = ALERT_MAX - head.length - tail.length;
  const chars = [...(bet.market ?? '-')];
  const market =
    chars.length > room
      ? chars.slice(0, Math.max(room - 1, 0)).join('') + '…'
      : chars.join('');
  return head + market + tail;
}
