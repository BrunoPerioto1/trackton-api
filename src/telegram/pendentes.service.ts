import type { InlineKeyboardButton } from 'telegraf/types';
import { Injectable } from '@nestjs/common';
import { TipsService } from '../tips/tips.service';
import { escapeHtml } from './utils/tip-text.util';
import { accountsInText } from './utils/tip-keyboard.util';
import { brl } from '../house/house-accounts.util';
import {
  extractGameFromText,
  extractHouseFromText,
  extractLimitFromText,
  extractLinkFromText,
  extractMarketFromText,
  extractOddFromText,
  fromDelivery,
} from './utils/tip-extractors.util';

const KEYCAP_DIGITS = [
  '0️⃣',
  '1️⃣',
  '2️⃣',
  '3️⃣',
  '4️⃣',
  '5️⃣',
  '6️⃣',
  '7️⃣',
  '8️⃣',
  '9️⃣',
];

function toKeycapNumber(n: number): string {
  return String(n)
    .split('')
    .map((d) => KEYCAP_DIGITS[Number(d)])
    .join('');
}

function formatCompactMoney(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(2).replace('.', ',');
}

// Monta o resumo + lista paginada do /pendentes: total de tips relevantes
// pro filtro do usuário, quantas já viraram aposta, quantas foram marcadas
// como caiu, e a lista (agrupada por dia, paginada) das que ainda não têm
// nenhuma das duas coisas — sem paginação isso vira uma parede de botões
// quando acumula muita pendente.
@Injectable()
export class PendentesService {
  private static readonly PAGE_SIZE = 2;

  constructor(private readonly tipsService: TipsService) {}

  async buildMessage(
    user: { id: number; minPercentFilter?: number | null },
    page = 0,
    // Oferta de desfazer da acao que acabou de acontecer. Some sozinha na
    // proxima renderizacao (trocar de pagina, resolver outro item) — nao ha
    // estado guardado em lugar nenhum.
    undo?: { tipId: number; kind: 'planilhar' | 'caiu'; label: string },
  ) {
    const minPercentFilter =
      user.minPercentFilter != null ? Number(user.minPercentFilter) : null;
    const rows = await this.tipsService.getSummaryForUser(
      user.id,
      minPercentFilter,
    );
    const pendentes = rows.filter(
      (r) => (r.betId == null && r.dismissalId == null) || r.openAccounts,
    );

    const undoRow = undo
      ? [
          {
            text: `↩️ Desfazer ${undo.label}`,
            callback_data: `lista_desfazer:${undo.tipId}:${page}:${undo.kind === 'caiu' ? 1 : 0}`,
          },
        ]
      : null;

    if (pendentes.length === 0) {
      return {
        text: '🎉 Nada pendente!',
        // Teclado vazio (e não ausente): sem nada a desfazer, a mensagem fica
        // sem botão, e quem lê o retorno não precisa tratar undefined.
        keyboard: { inline_keyboard: undoRow ? [undoRow] : [] },
      };
    }

    const header = `⏳ ${pendentes.length} pendente${pendentes.length === 1 ? '' : 's'}`;

    const pageSize = PendentesService.PAGE_SIZE;
    const totalPages = Math.ceil(pendentes.length / pageSize);
    const currentPage = Math.min(Math.max(page, 0), totalPages - 1);
    const pageItems = pendentes.slice(
      currentPage * pageSize,
      currentPage * pageSize + pageSize,
    );

    let listText = '';
    const keyboardRows: InlineKeyboardButton.CallbackButton[][] = [];
    let lastDateLabel = '';
    for (const [i, tip] of pageItems.entries()) {
      const dateLabel = new Date(tip.createdAt).toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        timeZone: 'America/Sao_Paulo',
      });
      if (dateLabel !== lastDateLabel) {
        listText += `\n<b>${dateLabel}</b>\n`;
        lastDateLabel = dateLabel;
      }
      const counter = currentPage * pageSize + i + 1;
      const time = new Date(tip.createdAt).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Sao_Paulo',
      });
      // Casa, odd e limite da cópia entregue: é ela que o Planilhar daqui grava,
      // e o "✏️ Editar" muda esses três.
      const house = escapeHtml(fromDelivery(tip.deliveryText, tip.text, extractHouseFromText) ?? '?');
      const game = escapeHtml(extractGameFromText(tip.text) ?? '?');
      const market = extractMarketFromText(tip.text);
      const odd = fromDelivery(tip.deliveryText, tip.text, extractOddFromText);
      const limit = fromDelivery(tip.deliveryText, tip.text, extractLimitFromText);
      const link = extractLinkFromText(tip.text);
      const percentLabel =
        tip.percent !== null
          ? `${Number(tip.percent).toFixed(2).replace('.', ',')}%`
          : '?';
      const oddLabel = odd !== null ? ` | 🏷${odd.toFixed(2)}` : '';
      const limitLabel =
        limit !== null ? ` | 🚦${formatCompactMoney(limit)}` : '';

      listText += `${toKeycapNumber(counter)} ${time} | ${house} | ${game}${oddLabel}${limitLabel} | ${percentLabel}\n`;
      if (tip.isAviso) listText += `   ⚠️ SOBRECARGA\n`;
      if (market) listText += `   ${escapeHtml(market)}\n`;
      // Link como texto curto clicável (não a URL crua) — evita poluir a
      // linha, e o link_preview_options: is_disabled no envio corta o card
      // de prévia gigante que o Telegram gera pra URL solta no texto.
      if (link) listText += `   🔗 <a href="${escapeHtml(link)}">Aposta</a>\n`;
      // Dividida entre contas: um botão por conta que falta.
      const parts = tip.openAccounts ? (tip.betAccountStakes ?? []) : [];
      const contas = parts.length
        ? parts.map((p) => ({ name: p.name, stake: p.stake, accountId: p.accountId, pending: !!p.pending }))
        : accountsInText(tip.deliveryText).map((c, i) => ({
            name: c.name ?? `Conta ${i + 1}`,
            stake: c.stake,
            accountId: 0,
            pending: true,
          }));
      for (const c of contas) listText += `   ${c.pending ? '⏳' : '✅'} ${escapeHtml(c.name)} R$ ${brl(c.stake)}\n`;
      listText += '\n';

      // Numero do item no rotulo: com varias linhas de botoes identicas nao
      // dava pra saber qual botao pertencia a qual pendencia.
      const tag = toKeycapNumber(counter);
      contas.forEach((c, index) => {
        if (c.pending)
          keyboardRows.push([
            {
              text: `${tag} Planilhar ${c.name} · R$ ${brl(c.stake)}`,
              callback_data: `lista_conta:${tip.id}:${currentPage}:${index}:${c.accountId}`,
            },
          ]);
      });
      keyboardRows.push([
        ...(contas.length
          ? []
          : [{ text: `${tag} ✅ Planilhar`, callback_data: `lista_planilhar:${tip.id}:${currentPage}` }]),
        {
          text: tip.openAccounts ? `${tag} ❌ Não peguei` : `${tag} ❌ Descartar`,
          callback_data: `lista_caiu:${tip.id}:${currentPage}`,
        },
        // Já virou aposta: aí se edita em Apostas.
        ...(tip.openAccounts
          ? []
          : [{ text: `${tag} ✏️ Editar`, callback_data: `lista_editar:${tip.id}:${currentPage}` }]),
      ]);
    }

    if (totalPages > 1) {
      keyboardRows.push([
        currentPage > 0
          ? {
              text: '◀️ Anterior',
              callback_data: `lista_pagina:${currentPage - 1}`,
            }
          : { text: ' ', callback_data: 'noop' },
        { text: `${currentPage + 1}/${totalPages}`, callback_data: 'noop' },
        currentPage < totalPages - 1
          ? {
              text: 'Próxima ▶️',
              callback_data: `lista_pagina:${currentPage + 1}`,
            }
          : { text: ' ', callback_data: 'noop' },
      ]);

      // Salto de 10 em 10 páginas — só aparece quando a lista é grande o
      // suficiente pra valer a pena (senão Anterior/Próxima já resolve).
      const jump = 10;
      if (totalPages > jump) {
        keyboardRows.push([
          currentPage > 0
            ? {
                text: `⏪ -${jump}`,
                callback_data: `lista_pagina:${Math.max(0, currentPage - jump)}`,
              }
            : { text: ' ', callback_data: 'noop' },
          currentPage < totalPages - 1
            ? {
                text: `+${jump} ⏩`,
                callback_data: `lista_pagina:${Math.min(totalPages - 1, currentPage + jump)}`,
              }
            : { text: ' ', callback_data: 'noop' },
        ]);
      }
    }

    return {
      text: `${header}\n${listText}`.trim(),
      keyboard: {
        inline_keyboard: undoRow ? [undoRow, ...keyboardRows] : keyboardRows,
      },
    };
  }
}
