import {
  extractLimitFromText,
  extractOddFromText,
  extractPercent,
  extractRecommendedStakeFromText,
  ownTipText,
} from './tip-extractors.util';
import { missingStakeFromText } from './overload-note.util';

/** O que o ✏️ Editar muda na cópia da tip: odd, limite (🚦) e casa (🏠). */
export interface TipEditChanges {
  odd?: number | null;
  limit?: number | null;
  house?: string | null;
}

/** Mensagem de erro pra mostrar, ou null quando dá pra aplicar. */
export function tipEditError(changes: TipEditChanges): string | null {
  const { odd, limit, house } = changes;
  if (odd == null && limit == null && house == null) return 'Nada pra mudar.';
  if (odd != null && (!Number.isFinite(odd) || odd <= 1))
    return 'Odd inválida.';
  if (limit != null && (!Number.isFinite(limit) || limit <= 0))
    return 'Limite inválido.';
  if (house != null && !house.trim()) return 'Nome da casa inválido.';
  return null;
}

/**
 * Troca 🏷, 🚦 e 🏠 no texto da cópia. Linha que não existe no card fica como
 * está (tip sem 🚦 não ganha limite). A tip citada no fim não é mexida.
 */
export function applyTipEdit(text: string, changes: TipEditChanges): string {
  const own = ownTipText(text);
  let out = own;
  if (changes.odd != null)
    out = out.replace(
      /🏷\s*([\d]+(?:[.,][\d]+)?)/,
      `🏷 ${changes.odd.toFixed(2)}`,
    );
  if (changes.limit != null)
    out = out.replace(
      /(🚦[^\n]*R\$\s*)([\d.,]+)/,
      `$1${changes.limit.toFixed(2)}`,
    );
  if (changes.house != null && changes.house.trim())
    out = out.replace(/^🏠\s*.*$/m, `🏠 ${changes.house.trim()}`);
  return out + text.slice(own.length);
}

/** O limite do card mudou com a edição (aí a stake é refeita pela banca). */
export function limitChanged(before: string, after: string): boolean {
  return extractLimitFromText(after) !== extractLimitFromText(before);
}

/**
 * O Planilhar grava o "🎯 Recomendação de aposta" do card, então o card tem
 * que acompanhar a edição. Com `banca` (limite mudou), refaz banca × % cortada
 * pelo limite: subir o limite pode liberar mais stake. Sem banca, mantém a
 * stake e só refaz o lucro potencial. Card sem 🎯 (sem banca, AVISO) fica
 * como está.
 */
export function recalcRecommendation(
  text: string,
  banca: number | null,
): string {
  let stake = extractRecommendedStakeFromText(text);
  if (stake === null) return text;

  const percent = extractPercent(text);
  if (banca !== null && percent !== null) stake = missingStakeFromText(text) ?? (percent / 100) * banca;
  const limit = extractLimitFromText(text);
  if (limit !== null) stake = Math.min(stake, limit);

  const money = (value: number) => value.toFixed(2).replace('.', ',');
  let out = text.replace(
    /^(🎯\s*(?:Recomendação de aposta:|Apostar)\s*R?\$?\s*)[\d.,]+/m,
    `$1${money(stake)}`,
  );
  const odd = extractOddFromText(out);
  if (odd !== null)
    out = out.replace(
      /^(💰\s*Lucro(?: potencial:)?\s*R?\$?\s*)[\d.,]+/m,
      `$1${money(stake * odd - stake)}`,
    );
  return out;
}
