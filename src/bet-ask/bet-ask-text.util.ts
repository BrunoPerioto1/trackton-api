import { brl } from '../house/house-accounts.util';
import type { BetAskKind } from '../db_types/BetAsks';
import type { AskOutcome } from './dto/bet-ask.dto';

interface AskData {
  kind: BetAskKind;
  house: string | null;
  game: string | null;
  market: string | null;
  odd: number;
  tipOdd: number;
  stake: number;
  note?: string;
}

const cents = (n: number) => Math.round(n * 100);

/** Texto puro, sem parse_mode: nome de time com "<" ou "_" não quebra o envio. */
export function askText(a: AskData): string {
  const fell = cents(a.odd) < cents(a.tipOdd);
  const at = a.house ? ` na ${a.house}` : '';
  const title =
    a.kind === 'entrou'
      ? `⚠️ A aposta entrou${at}?`
      : fell
        ? `🔻 A odd caiu${at}. Apostar mesmo assim?`
        : `🖥 Deseja apostar${at}?`;
  return [
    title,
    '',
    a.game && `🆚 ${a.game}`,
    a.market && `📌 ${a.market}`,
    `🏷 Odd ${brl(a.odd)}${cents(a.odd) === cents(a.tipOdd) ? '' : ` (tip: ${brl(a.tipOdd)})`}`,
    `💰 R$ ${brl(a.stake)}`,
    a.note && `\n⚠️ ${a.note}`,
    a.kind === 'entrou' && '\nA casa não confirmou. Olhe em "Minhas apostas" antes de responder.',
  ]
    .filter((l) => typeof l === 'string')
    .join('\n');
}

/** Quando o computador nem conseguiu perguntar: só aviso, sem botão. */
export function noticeText(a: { house: string | null; game: string | null; market: string | null; reason: string }): string {
  return [
    `⛔ Não consegui apostar${a.house ? ` na ${a.house}` : ''}`,
    '',
    a.game && `🆚 ${a.game}`,
    a.market && `📌 ${a.market}`,
    `\n⚠️ ${a.reason}`,
    '\nNada foi apostado. A tip continua pendente no bot do Trackton.',
  ]
    .filter((l) => typeof l === 'string')
    .join('\n');
}

export function askKeyboard(id: number, kind: BetAskKind, stake: number) {
  const [yes, no] = kind === 'entrou' ? ['✅ Entrou, planilhar', '❌ Não entrou'] : [`✅ Sim, apostar R$ ${brl(stake)}`, '❌ Não'];
  return { inline_keyboard: [[{ text: yes, callback_data: `sim:${id}` }], [{ text: no, callback_data: `nao:${id}` }]] };
}

export function outcomeText(outcome: AskOutcome, reason?: string): string {
  switch (outcome) {
    case 'apostada':
      return '✅ Aposta feita e planilhada.';
    case 'dividida':
      return '✅ Aposta feita na primeira conta.\nEsta tip é dividida entre contas: faça as outras e toque em Planilhar na tip.';
    case 'sem_planilhar':
      return '✅ Aposta feita, mas ainda não planilhada.\nConfira a tip no bot do Trackton.';
    case 'recusada':
      return `❌ Nada foi apostado.${reason ? `\n${reason}` : ''}`;
    case 'duvida':
      return '⚠️ A casa não confirmou. Confira em "Minhas apostas".';
    case 'nao_entrou':
      return 'Nada foi planilhado. A tip continua pendente.';
    case 'nao':
      return '🚫 Você disse não. Nada foi apostado.';
    case 'venceu':
      return '⌛ Passou do tempo. Nada foi apostado.';
    case 'fechada':
      return 'A aba foi fechada no computador. Nada foi apostado.';
  }
}
