import type { InlineKeyboardMarkup } from 'telegraf/types';
import type { AccountStake } from '../../db_types/Bet';
import { brl, donePartsOf, hasPending, pendingPartsOf } from '../../house/house-accounts.util';

// Topo do card de uma tip planilhada só em parte das contas. Como a
// confirmação, vai até a primeira linha em branco e sai inteiro, deixando o
// texto da tip intacto embaixo.
export const PARTIAL_RE = /^🟡 PLANILHADO em [^\n]*\n(?:[^\n]+\n)*\n/;

export function partialPrefix(parts: readonly AccountStake[]): string {
  const linhas = parts.map((p) =>
    p.pending ? `⏳ ${p.name} — R$ ${brl(p.stake)} (pendente)` : `✅ ${p.name} — R$ ${brl(p.stake)}`,
  );
  return `🟡 PLANILHADO em ${donePartsOf(parts).length} de ${parts.length} contas\n${linhas.join('\n')}\n\n`;
}

/** Topo e botões da tip que já virou aposta: em todas as contas ou só em parte. */
export function plannedCard(
  tipId: number,
  { betId, houseName, parts }: { betId?: number; houseName?: string | null; parts?: readonly AccountStake[] | null },
): { prefix: string; keyboard: InlineKeyboardMarkup } {
  const ver = betId ? [{ text: '👁 Ver resposta', callback_data: `ver_aposta:${betId}` }] : [];
  if (parts && hasPending(parts)) {
    const faltam = pendingPartsOf(parts);
    return {
      prefix: partialPrefix(parts),
      keyboard: {
        inline_keyboard: [
          ...faltam.map((p) => [
            { text: `⏳ Planilhar ${p.name} · R$ ${brl(p.stake)}`, callback_data: `conta:${tipId}:0:${p.accountId}` },
          ]),
          [
            {
              text: faltam.length === 1 ? `❌ Não peguei na ${faltam[0].name}` : '❌ Não peguei nas outras',
              callback_data: `conta_fim:${tipId}`,
            },
            ...ver,
          ],
        ],
      },
    };
  }
  const contas = parts?.length ?? 0;
  const quais = contas >= 2 ? ` · ${contas} contas` : contas === 1 ? ` · ${parts![0].name}` : '';
  return {
    prefix: `✅ PLANILHADO${houseName ? ` na ${houseName}` : ''}${quais}\n\n`,
    keyboard: {
      inline_keyboard: [
        [{ text: contas >= 2 ? `✅ Planilhado (${contas})` : '✅ Planilhado', callback_data: 'done' }, ...ver],
      ],
    },
  };
}

/** Aviso do clique: o que entrou agora e o que ainda falta. */
export function accountToast(name: string, stake: number, parts: readonly AccountStake[] | null): string {
  const feita = `✅ ${name} planilhada · R$ ${brl(stake)}.`;
  const faltam = pendingPartsOf(parts ?? []);
  const txt = faltam.length
    ? `${feita} Falta: ${faltam.map((p) => p.name).join(', ')}`
    : `${feita} Nenhuma conta pendente.`;
  return txt.length > 200 ? `${txt.slice(0, 199)}…` : txt;
}
