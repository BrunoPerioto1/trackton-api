/**
 * Desde 17/12/2026 a nota do canal não lista mais as entradas anteriores
 * ("• 0,62% · … · 13/12 11h21"): só diz "Já temos 0,79% que converge com esta
 * seleção, conforme aposta marcada neste post" e cita a tip marcada no fim,
 * depois de "📌 RESPONDENDO A:". As anteriores saem dela: a citada, a que ela
 * cita, e assim por diante, até somar o "já temos".
 */
import type { OverloadNote } from './overload-note.util';
import { quoteLineIndex } from './tip-extractors.util';

export interface QuotedTip {
  id: number;
  text: string;
  percent: number | null;
}

// O repasse corta a citação em ~200 caracteres, às vezes no meio da palavra.
const CUT_TAIL = 8;
const MIN_KEY = 40;
// O 💰 do canal é a stake numa banca de R$ 10 mil (0,78% = R$ 78).
const CHANNEL_BANKROLL = 10_000;
const STAKE_LINE = /^[^\p{L}\p{N}]*(?:US\$\s*[\d.,]+\s*\(\s*)?R\$\s*([\d.,]+)\s*\)?\s*$/u;
const TOLERANCE = 0.015;

// Emoji e espaço somem em parte dos repasses: compara só letras e números.
const key = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();

/** Texto da tip citada, ou null quando não há citação que dê pra reconhecer. */
export function quotedText(text: string): string | null {
  const lines = text.split('\n');
  const at = quoteLineIndex(lines);
  if (at === -1) return null;
  const quoted = lines
    .slice(at + 1)
    .filter((l) => !/Foto original encontrada/i.test(l))
    .join('\n')
    .trim();
  return key(quoted).length >= MIN_KEY ? quoted : null;
}

/** Trecho pra busca no banco: a linha inteira mais longa (a última pode estar cortada). */
export function quotedSnippet(quoted: string): string {
  const lines = quoted.split('\n').map((l) => l.trim());
  const whole = lines.length > 1 ? lines.slice(0, -1) : [lines[0].slice(0, -CUT_TAIL)];
  return whole.reduce((a, b) => (b.length > a.length ? b : a));
}

export function isQuotedTip(quoted: string, candidate: string): boolean {
  return key(candidate).startsWith(key(quoted).slice(0, -CUT_TAIL));
}

const LIMIT_LINE = /Limite da aposta:.*?R\$\s*([\d.,]+)/u;
const brlNum = (raw: string) => Number(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw);
const ownLines = (text: string) => {
  const lines = text.split('\n');
  const quote = quoteLineIndex(lines);
  return quote === -1 ? lines : lines.slice(0, quote);
};

/** 💰 do canal em R$, só da própria tip (não da citada). */
function channelStake(text: string): number | null {
  for (const line of ownLines(text)) {
    const raw = line.match(STAKE_LINE)?.[1];
    if (!raw) continue;
    const brl = brlNum(raw);
    if (brl > 0) return brl;
  }
  return null;
}

/** O 💰 bateu no 🚦 da casa: ele não diz mais a % que o canal mandou. */
export function stakeAtLimit(text: string): boolean {
  const stake = channelStake(text);
  const raw = ownLines(text).map((l) => l.match(LIMIT_LINE)?.[1]).find(Boolean);
  return stake !== null && !!raw && Math.abs(stake - brlNum(raw)) < 0.01;
}

/** % que o canal de fato mandou: num aporte a 🛑 é a regra cheia e o 💰, só o que falta. */
export function sentPercent(text: string, percent: number | null): number | null {
  const brl = channelStake(text);
  return brl !== null ? (brl / CHANNEL_BANKROLL) * 100 : percent;
}

/**
 * As entradas que formam o "já temos": da citada pra trás, parando quando a
 * soma chega nele. `chain` vem da mais próxima pra mais antiga; cada nível tem
 * mais de uma tip quando o canal repetiu a mesma. Sem parar na soma, entrada
 * de outra seleção da múltipla citada entraria na conta.
 */
export function entriesOfNote(note: OverloadNote, chain: QuotedTip[][]): { tips: QuotedTip[][]; sum: number } {
  const previous = note.previousPercent ?? 0;
  const tips: QuotedTip[][] = [];
  let sum = 0;
  for (const level of chain) {
    if (sum >= previous - TOLERANCE) break;
    const tip = level[0];
    tips.push(level);
    sum += sentPercent(tip.text, tip.percent) ?? 0;
  }
  return { tips, sum };
}

/**
 * A nota com o que só a tip inteira e a cadeia sabem: as entradas e, no
 * aporte, a regra do lado (já temos + o que esta aporta). Nem sempre ela é a %
 * da tip: o canal às vezes aporta mais ou menos que a diferença, e vale o 💰.
 */
export function completeNote(
  note: OverloadNote,
  tip: { text: string; percent: number | null },
  chain: QuotedTip[][],
): { note: OverloadNote; tipIds: number[] } {
  const { tips, sum } = entriesOfNote(note, chain);
  const sent = sentPercent(tip.text, tip.percent);
  const previous = note.previousPercent;
  return {
    note: {
      ...note,
      // 💰 travado no 🚦 não é a % mandada: vale o "valeria X%" do canal.
      rulePercent:
        note.mode === 'aporte' && previous !== null && sent !== null && !(stakeAtLimit(tip.text) && note.rulePercent !== null)
          ? Number((previous + sent).toFixed(2))
          : note.rulePercent,
      entries: tips.map(([t]) => ({ percent: sentPercent(t.text, t.percent) ?? 0, label: '', at: null })),
      countedShare: previous !== null && sum > previous + TOLERANCE ? previous / sum : 1,
    },
    tipIds: tips.flat().map((t) => t.id),
  };
}
