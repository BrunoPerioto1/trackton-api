import { brl } from '../../house/house-accounts.util';
import type { AccountStake } from '../../db_types/Bet';

// Confirmação do "Planilhar nas N contas": vai por cima da cópia da tip, até a
// primeira linha em branco, e sai de novo no Registrar/Voltar. O texto da tip
// fica intacto embaixo, que é de onde o Planilhar lê tudo.
export const CONFIRM_RE = /^👥 Confirmar em [^\n]*\n(?:[^\n]+\n)*\n/;
const NUMEROS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];

export function confirmPrefix(parts: AccountStake[], total: number): string {
  const linhas = parts.map((p, i) => `${NUMEROS[i] ?? '•'} ${p.name} — R$ ${brl(p.stake)}`);
  const titulo = parts.length === 1 ? 'Confirmar em 1 conta?' : `Confirmar em ${parts.length} contas?`;
  return `👥 ${titulo}\n${linhas.join('\n')}\n💰 Total R$ ${brl(total)}\n\n`;
}

// Pop-up depois de registrar: uma linha por conta.
export function accountsAlert(parts: AccountStake[], bet: { odd: number | string; market: string }, house: string): string {
  const linhas = parts.map((p, i) => `${NUMEROS[i] ?? '•'} ${p.name} · R$ ${brl(p.stake)}`);
  const txt = `✅ Aposta salva em ${parts.length} contas\n\n${linhas.join('\n')}\n📈 Odd ${Number(bet.odd).toFixed(3)}\n🏆 ${bet.market}\n🏢 ${house}`;
  // O Telegram corta o alerta em 200 caracteres.
  return [...txt].length > 200 ? `${[...txt].slice(0, 199).join('')}…` : txt;
}
