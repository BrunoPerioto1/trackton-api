import type {
  InlineKeyboardButton,
  InlineKeyboardMarkup,
} from 'telegraf/types';
import { extractAltHouses } from './alt-house.util';
import { extractHouseFromText } from './tip-extractors.util';
import { frontUrl } from '../../common/utils/front-url';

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

  const actions: InlineKeyboardButton[] = [
    editButton(tipId),
    { text: '❌ Descartar', callback_data: `aposta_caiu${suffix}` },
  ];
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
    return { text: '✏️ Editar', web_app: { url } };
  return {
    text: '✏️ Editar',
    callback_data: tipId !== undefined ? `editar:${tipId}` : 'editar',
  };
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
