import type {
  InlineKeyboardButton,
  InlineKeyboardMarkup,
} from 'telegraf/types';
import { extractAltHouses } from './alt-house.util';
import { extractHouseFromText } from './tip-extractors.util';
import { frontUrl } from '../../common/utils/front-url';
import { brl } from '../../house/house-accounts.util';

/**
 * Linha da cópia quando a 🎯 passa do 🚦 de uma conta e precisa de outra:
 * quanto vai em cada uma. É ela que o teclado lê (o "↩️ Voltar" refaz o
 * teclado só pelo texto), então o formato "👥 N contas" no começo não pode
 * mudar.
 */
export function accountsLine(parts: readonly { name?: string | null; stake: number }[]): string {
  const valores = parts
    .map((p) => `${p.name ? `${p.name} ` : ''}R$ ${p.stake.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
    .join(' + ');
  return `👥 ${parts.length} contas · ${valores}`;
}

/**
 * Contas da linha 👥, na ordem: é delas que saem os botões por conta. Cópia de
 * antes dos nomes ("R$ 50,00 + R$ 20,00") vem com `name` null.
 */
export function accountsInText(text?: string | null): { name: string | null; stake: number }[] {
  const line = text?.match(/^\s*👥 \d+ contas · (.+)$/mu)?.[1];
  if (!line) return [];
  return [...line.matchAll(/(?:^| \+ )(.*?)\s*R\$ ([\d.]+,\d{2})(?= \+ |\s*$)/g)].map((m) => ({
    name: m[1].trim() || null,
    stake: Number(m[2].replace(/\./g, '').replace(',', '.')),
  }));
}

/** Quantas contas a linha 👥 da cópia diz; null = conta única. */
export function accountsFromText(text?: string): number | null {
  const m = text?.match(/^\s*👥 (\d+) contas/m);
  return m ? Number(m[1]) : null;
}

// Telegram corta o texto do botão; nome de casa longo não precisa caber todo.
const shortName = (name: string) =>
  name.length > 18 ? `${name.slice(0, 17)}…` : name;

/**
 * Teclado da cópia individual da tip. Sai do próprio texto da cópia, então o
 * "↩️ Voltar" e o reenvio refazem igual sem guardar nada:
 * - tip com casa alternativa ("🔗 Abrir na Stake · 🏷 …") ganha um
 *   "Planilhar na Stake" por casa, e o Planilhar principal diz a casa;
 * - casa principal recusada no Perfil ("🚫 Você recusou a …") perde o
 *   Planilhar dela quando há alternativa: sobra o da casa que a pessoa usa.
 */
export function tipsCopyKeyboard(
  tipId?: number,
  text?: string,
): InlineKeyboardMarkup {
  const suffix = tipId !== undefined ? `:${tipId}` : '';
  const house = text ? extractHouseFromText(text) : null;
  // O índice do botão é a posição na cópia, então a casa repetida (o ✏️
  // Editar trocou a principal pra ela) some sem renumerar as outras.
  const alts =
    tipId !== undefined
      ? extractAltHouses(text)
          .map((alt, i) => ({ ...alt, i }))
          .filter((alt) => alt.name.toLowerCase() !== house?.toLowerCase())
      : [];
  const refused = !!text && /^\s*🚫 Você recusou a /m.test(text);
  // Múltiplas contas: um botão por conta (as outras ficam pendentes) e um pra
  // todas de uma vez, que abre a confirmação.
  const contas = tipId !== undefined ? accountsFromText(text) : null;

  const actions: InlineKeyboardButton[] = [
    editButton(tipId),
    { text: '❌', callback_data: `aposta_caiu${suffix}` },
  ];
  if (contas !== null && !refused) {
    const rows: InlineKeyboardButton[][] = [
      ...accountsInText(text).map((c, i) => [
        { text: `Planilhar ${c.name ?? `Conta ${i + 1}`} · R$ ${brl(c.stake)}`, callback_data: `conta${suffix}:${i}` },
      ]),
      [{ text: `👥 Planilhar nas ${contas} contas`, callback_data: `contas${suffix}` }],
    ];
    if (alts.length)
      rows.push(
        ...chunk(
          alts.map((alt) => ({
            text: `Planilhar na ${shortName(alt.name)}`,
            callback_data: `planilhar_alt${suffix}:${alt.i}`,
          })),
          2,
        ),
      );
    rows.push(actions);
    return { inline_keyboard: rows };
  }
  if (!alts.length)
    return {
      inline_keyboard: [
        [
          { text: 'Planilhar', callback_data: `planilhar${suffix}` },
          ...actions,
        ],
      ],
    };

  const altButtons: InlineKeyboardButton[] = alts.map((alt) => ({
    text: `Planilhar na ${shortName(alt.name)}`,
    callback_data: `planilhar_alt${suffix}:${alt.i}`,
  }));
  const main: InlineKeyboardButton = {
    text: house ? `Planilhar na ${shortName(house)}` : 'Planilhar',
    callback_data: `planilhar${suffix}`,
  };
  const rows: InlineKeyboardButton[][] = refused
    ? [altButtons, actions]
    : [[main, ...altButtons], actions];
  // Mais de duas casas no mesmo botão-linha fica ilegível no celular.
  return {
    inline_keyboard: rows.flatMap((r) => (r.length > 2 ? chunk(r, 2) : [r])),
  };
}

/**
 * ✏️ Editar abre o Mini App (tela /tg/editar do front) quando a cópia tem tip.
 * O Telegram recusa a mensagem inteira com botão web_app fora de https, então
 * front local (http://localhost) e cópia sem tip ficam no prompt de texto.
 * O callback `editar` continua tratado: mensagens antigas ainda têm ele.
 */
function editButton(tipId?: number): InlineKeyboardButton {
  const url = frontUrl(`/tg/editar?tip=${tipId}`);
  if (tipId !== undefined && url.startsWith('https://'))
    return { text: '✏️', web_app: { url } };
  return {
    text: '✏️',
    callback_data: tipId !== undefined ? `editar:${tipId}` : 'editar',
  };
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
