/**
 * Nota de sobrecarga que o canal põe no corpo da tip quando a mesma aposta já
 * saiu antes:
 *
 *   Sobrecarga: esta aposta já tem 0,57%; a regra agora é 1,41%. Esta aporta 0,84%.
 *   • 0,57% · 99play @2.10 · 12/12 12h29
 *
 * "já tem" é o que o canal mandou antes, "regra" é o total da aposta agora e
 * "aporta" é o que esta entrada soma. Cada "•" é uma entrada anterior.
 */
export interface OverloadEntry {
  percent: number;
  house: string | null;
  odd: number | null;
  /** Como veio do canal ("12/12 12h29"). */
  at: string | null;
}

export interface OverloadNote {
  /** % que o canal já mandou antes desta. */
  previousPercent: number;
  /** % total da aposta pela regra de agora. */
  targetPercent: number;
  /** % que esta entrada soma. */
  addPercent: number;
  entries: OverloadEntry[];
}

const NOTE_LINE = /^\s*[^\p{L}\n]{0,4}Sobrecarga\s*:/iu;
const PCT = String.raw`(\d{1,3}(?:[.,]\d{1,3})?)\s*%`;
const PREVIOUS = new RegExp(String.raw`j[áa]\s+tem\s+${PCT}`, 'i');
const TARGET = new RegExp(String.raw`regra[^%\d]{0,20}${PCT}`, 'i');
const ADD = new RegExp(String.raw`aporta\s+${PCT}`, 'i');
const ENTRY_LINE = /^\s*[•·\-*]\s*(\d{1,3}(?:[.,]\d{1,3})?)\s*%(.*)$/;

const num = (s: string) => Number(s.replace(',', '.'));

/** Índice da linha "Sobrecarga: …" no texto, ou -1. */
export function findOverloadNoteLine(lines: string[]): number {
  return lines.findIndex((l) => NOTE_LINE.test(l) && PREVIOUS.test(l));
}

export function parseOverloadNote(
  text: string | null | undefined,
): OverloadNote | null {
  if (!text) return null;
  const lines = text.split('\n');
  const at = findOverloadNoteLine(lines);
  if (at === -1) return null;
  const line = lines[at];
  const previous = line.match(PREVIOUS)?.[1];
  const target = line.match(TARGET)?.[1];
  if (!previous || !target) return null;
  const previousPercent = num(previous);
  const targetPercent = num(target);
  const add = line.match(ADD)?.[1];
  const addPercent = add
    ? num(add)
    : Math.max(0, Number((targetPercent - previousPercent).toFixed(2)));

  const entries: OverloadEntry[] = [];
  for (let i = at + 1; i < lines.length; i++) {
    const m = lines[i].match(ENTRY_LINE);
    if (!m) break;
    const rest = m[2]
      .split('·')
      .map((p) => p.trim())
      .filter(Boolean);
    const houseOdd = rest.find((p) => /@\s*[\d.,]+/.test(p));
    const odd = houseOdd?.match(/@\s*([\d.,]+)/)?.[1];
    entries.push({
      percent: num(m[1]),
      house: houseOdd
        ? houseOdd.replace(/@.*$/, '').trim() || null
        : (rest[0] ?? null),
      odd: odd ? num(odd) : null,
      at: rest.find((p) => /\d{1,2}\/\d{1,2}/.test(p)) ?? null,
    });
  }
  return { previousPercent, targetPercent, addPercent, entries };
}

const pct = (v: number) => `${v.toFixed(2).replace('.', ',')}%`;

/**
 * Nota em uma linha, pra cópia que vai pro usuário:
 * "⚠️ Sobrecarga · já saiu 0,57% (1x) · total 1,41% · esta +0,84%".
 */
export function overloadSummaryLine(note: OverloadNote): string {
  const times = note.entries.length ? ` (${note.entries.length}x)` : '';
  return `⚠️ Sobrecarga · já saiu ${pct(note.previousPercent)}${times} · total ${pct(note.targetPercent)} · esta +${pct(note.addPercent)}`;
}

const brl = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`;

/**
 * Linha da sobrecarga com o que ESTE usuário tem: conta só as apostas que ele
 * planilhou nas entradas anteriores (as que o filtro de % cortou ou que ele
 * não pegou ficam de fora), então o "já saiu" do canal não vale pra ele.
 */
export function personalOverloadLine(
  note: OverloadNote,
  user: { userBets: number; userStake: number; remainingStake: number | null },
): string {
  if (user.userBets === 0)
    return `⚠️ Sobrecarga · você não pegou as anteriores · vale o total ${pct(note.targetPercent)}`;
  const falta =
    user.remainingStake === null
      ? ''
      : user.remainingStake > 0
        ? ` · falta ${brl(user.remainingStake)}`
        : ' · total já atingido';
  return `⚠️ Sobrecarga · você já tem ${brl(user.userStake)} nesta aposta${falta}`;
}
