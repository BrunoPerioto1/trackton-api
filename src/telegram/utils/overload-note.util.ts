/**
 * Nota de sobrecarga que o canal põe no corpo da tip quando o mesmo lado do
 * jogo já recebeu entradas antes. Modelos vistos no canal:
 *
 *   Sobrecarga: esta aposta já tem 2,76%; a regra agora é 3,09%. Esta aporta 0,33%.
 *   Sobrecarga: esta aposta já tem 0,5%. Esta aporta 0,2% (o limite desta casa).
 *   Sobrecarga: já temos 1,07% neste lado do jogo; esta vale 1,9%. Esta completa o que falta: 0,83%.
 *   Sobrecarga: já temos 0,45% em mais gols neste jogo; esta vale 0,28%. A maior regra deste lado é 0,45%, a da aposta de 12/12 12h35.
 *   Sobrecarga: Palmeiras já tem 1,03% neste jogo; esta vale 0,72%. A maior regra deste lado é 1,03%, a da aposta de 11/12 07h29 (saiu com 0,62%).
 *   Sobrecarga: … A maior regra deste lado é 2,57%, a de uma aposta já enviada. Faltavam 1,49%; esta aporta 1,48%.
 *   Sobrecarga: … Sobram 0,04%, menos que o mínimo de 0,25%.
 *   Sobrecarga: o outro lado desta Super Odd já foi enviado. A casa só deixa pegar um dos dois.
 *
 * Depois vem um "•" por entrada anterior, sempre terminando no horário em
 * que ela saiu: "• 0,62% · dupla @5.21 · FC Porto x Estrela Amadora: FC Porto -2.5 · 13/12 11h21".
 *
 * Desde 17/12/2026 vem sem os "•", com a entrada anterior citada no fim
 * (quoted-tip.util), em dois modelos:
 *
 *   APORTE: Já temos 0,79% que converge com esta seleção, conforme aposta marcada neste post. O envio de agora valeria 1,05% originalmente, e o campo apenas COMPLETA o que já temos.
 *   SOBRECARGA: Já temos 3,05% que converge com esta seleção, conforme aposta marcada neste post.
 *
 * O aporte completa até a regra; a sobrecarga é aposta extra, por cima do que
 * já saiu: ter pego as anteriores não diminui ela.
 *
 * Os números do canal supõem que a pessoa pegou TODAS as entradas. Quem
 * filtra por % ou não deu tempo de pegar alguma tem outra conta: por isso as
 * entradas guardam o horário, pra casar com as tips que o usuário de fato
 * planilhou (userOverload).
 */
import { extractGameFromText, quoteLineIndex } from './tip-extractors.util';

export type OverloadKind = 'aposta' | 'lado' | 'superodd';
/** Modelos de 17/12/2026 em diante; null nos que listam as entradas com "•". */
export type OverloadMode = 'aporte' | 'extra' | null;

export interface OverloadEntry {
  percent: number;
  /** Descrição como veio ("dupla @5.21 · FC Porto x Estrela Amadora: FC Porto -2.5"). */
  label: string;
  /** Dia/mês/hora/minuto de Brasília em que a entrada saiu. */
  at: { day: number; month: number; hour: number; minute: number } | null;
}

export interface OverloadNote {
  kind: OverloadKind;
  mode: OverloadMode;
  /** % que o canal já mandou neste lado/aposta ("já tem"/"já temos"). */
  previousPercent: number | null;
  /** Maior regra do lado ("a regra agora é", "a maior regra deste lado é"). */
  rulePercent: number | null;
  /** Abaixo disso o canal não manda entrar ("menos que o mínimo de 0,25%"). */
  minimumPercent: number | null;
  entries: OverloadEntry[];
  /**
   * Quanto das entradas achadas o canal conta neste lado (0 a 1). Prop de
   * jogador citada num total do time converge só em parte: de 0,50% ele conta
   * 0,13%. Sem valor = contam inteiras.
   */
  countedShare?: number;
}

const PCT = String.raw`(\d{1,3}(?:[.,]\d{1,3})?)\s*%`;
const NOTE_LINE = /^\s*[^\p{L}\n]{0,4}(?:Sobrecarga|Aporte)\s*:/iu;
const APORTE_LINE = /^\s*[^\p{L}\n]{0,4}Aporte\s*:/iu;
const EXTRA_LINE = /converge com esta sele/i;
const WOULD_BE = new RegExp(String.raw`valeria\s+${PCT}`, 'i');
const PREVIOUS = new RegExp(String.raw`j[áa]\s+tem(?:os)?\s+${PCT}`, 'i');
const RULE = new RegExp(String.raw`regra[^%\d]{0,30}${PCT}`, 'i');
const MINIMUM = new RegExp(String.raw`m[íi]nimo\s+de\s+${PCT}`, 'i');
const ENTRY_LINE = /^\s*[•·]\s*(\d{1,3}(?:[.,]\d{1,3})?)\s*%\s*(.*)$/;
const ENTRY_AT = /·\s*(\d{1,2})\/(\d{1,2})\s+(\d{1,2})h(\d{2})\s*$/;

const num = (s: string) => Number(s.replace(',', '.'));

/** Índice da linha "Sobrecarga: …"/"Aporte: …" no texto, ou -1. A da tip citada no fim não conta. */
export function findOverloadNoteLine(lines: string[]): number {
  const at = lines.findIndex((l) => NOTE_LINE.test(l));
  const quote = quoteLineIndex(lines);
  return quote !== -1 && at > quote ? -1 : at;
}

export function parseOverloadNote(text: string | null | undefined): OverloadNote | null {
  if (!text) return null;
  const lines = text.split('\n');
  const at = findOverloadNoteLine(lines);
  if (at === -1) return null;
  const line = lines[at];
  const pick = (re: RegExp) => {
    const m = line.match(re)?.[1];
    return m ? num(m) : null;
  };

  const entries: OverloadEntry[] = [];
  for (let i = at + 1; i < lines.length; i++) {
    const m = lines[i].match(ENTRY_LINE);
    if (!m) break;
    const when = m[2].match(ENTRY_AT);
    entries.push({
      percent: num(m[1]),
      label: m[2].replace(ENTRY_AT, '').replace(/^·\s*/, '').trim(),
      at: when ? { day: +when[1], month: +when[2], hour: +when[3], minute: +when[4] } : null,
    });
  }

  const mode = APORTE_LINE.test(line) ? 'aporte' : EXTRA_LINE.test(line) ? 'extra' : null;
  return {
    mode,
    kind: /Super\s*Odd/i.test(line) ? 'superodd' : /esta\s+aposta/i.test(line) ? 'aposta' : 'lado',
    previousPercent: pick(PREVIOUS),
    rulePercent: mode === 'aporte' ? pick(WOULD_BE) : pick(RULE),
    minimumPercent: pick(MINIMUM),
    entries,
  };
}

/**
 * Instante (UTC) do minuto em que a entrada saiu. Brasília é UTC−3 o ano
 * todo; o ano vem da tip (entrada de dezembro numa tip de janeiro é do ano
 * anterior).
 */
export function entryInstant(entry: OverloadEntry, tipCreatedAt: Date): Date | null {
  if (!entry.at) return null;
  const { day, month, hour, minute } = entry.at;
  let year = tipCreatedAt.getUTCFullYear();
  if (month > tipCreatedAt.getUTCMonth() + 2) year -= 1;
  return new Date(Date.UTC(year, month - 1, day, hour + 3, minute));
}

export type OverloadReason =
  /** Não pegou nenhuma entrada anterior: vale a % cheia da tip. */
  | 'livre'
  /** Pegou alguma, mas esta é extra (SOBRECARGA de 17/12 em diante): vale cheia. */
  | 'extra'
  /** Pegou alguma: vale o que falta pra regra do lado. */
  | 'falta'
  /** Já chegou (ou passou) na regra do lado. */
  | 'completo'
  /** O que falta é menor que o mínimo do canal. */
  | 'abaixo_minimo'
  /** Super Odd: pegou o outro lado, a casa não deixa pegar os dois. */
  | 'outro_lado';

export interface UserOverload {
  kind: OverloadKind;
  mode: OverloadMode;
  /** "Já temos X%" do canal. */
  channelPercent: number | null;
  reason: OverloadReason;
  /** Entradas anteriores listadas pelo canal. */
  previousEntries: number;
  /** Quantas delas o usuário planilhou. */
  userEntries: number;
  /** Soma das stakes dele nessas entradas (R$), só a parte que conta neste lado. */
  userStake: number;
  /** % de regra usada na conta (a maior entre a da tip e a do lado). */
  targetPercent: number | null;
  /** Quanto apostar nesta (R$), já com 🚦; null sem banca. 0 = não entrar. */
  remainingStake: number | null;
}

const round2 = (v: number) => Number(v.toFixed(2));

/**
 * A sobrecarga do ponto de vista do usuário. `userStakes` são as stakes das
 * apostas dele nas entradas anteriores (já casadas pelo horário): o que ele
 * não pegou não pesa.
 */
export function userOverload(
  note: OverloadNote,
  opts: {
    tipPercent: number | null;
    limit: number | null;
    banca: number | null;
    userStakes: number[];
  },
): UserOverload {
  const { tipPercent, limit, banca, userStakes } = opts;
  // Na mesma proporção do canal: a aposta dele noutra seleção não pesa inteira.
  const userStake = round2(userStakes.reduce((s, v) => s + v, 0) * (note.countedShare ?? 1));
  const target =
    note.mode === 'aporte' && note.rulePercent !== null
      ? note.rulePercent // já temos + o que esta aporta (completeNote)
      : tipPercent !== null || note.rulePercent !== null
        ? Math.max(tipPercent ?? 0, note.rulePercent ?? 0)
        : null;
  const base = {
    kind: note.kind,
    mode: note.mode,
    channelPercent: note.previousPercent,
    previousEntries: note.entries.length,
    userEntries: userStakes.length,
    userStake,
    targetPercent: target,
  };
  const cap = (v: number) => round2(Math.max(0, limit !== null ? Math.min(v, limit) : v));
  const full = banca !== null && tipPercent !== null ? cap((tipPercent / 100) * banca) : null;

  if (userStakes.length === 0) return { ...base, reason: 'livre', remainingStake: full };
  if (note.mode === 'extra') return { ...base, reason: 'extra', remainingStake: full };
  if (note.kind === 'superodd') return { ...base, reason: 'outro_lado', remainingStake: 0 };
  if (banca === null || target === null) return { ...base, reason: 'falta', remainingStake: null };

  const falta = (target / 100) * banca - userStake;
  if (falta < 0.01) return { ...base, reason: 'completo', remainingStake: 0 };
  if (note.minimumPercent !== null && falta < (note.minimumPercent / 100) * banca)
    return { ...base, reason: 'abaixo_minimo', remainingStake: 0 };
  return { ...base, reason: 'falta', remainingStake: Math.min(full ?? Infinity, cap(falta)) };
}

const pct = (v: number) => `${String(round2(v)).replace('.', ',')}%`;
const brl = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`;

/** Entrada inteira: não pegou as anteriores, ou esta é extra por cima delas. */
export const entersFull = (reason: OverloadReason) => reason === 'livre' || reason === 'extra';

/**
 * "· falta R$ 13,20" da cópia. Refazer banca × % (limite editado, múltiplas
 * contas) voltaria pra entrada cheia de quem já tem parte dela.
 */
export function missingStakeFromText(text: string): number | null {
  const raw = text.match(/^⚠️ (?:Sobrecarga|Aporte) · .* · falta R\$ ([\d.]+,\d{2})$/mu)?.[1];
  return raw ? Number(raw.replace(/\./g, '').replace(',', '.')) : null;
}

/** Linha da nota sem dados do usuário: o resumo do canal, numa linha. */
export function overloadSummaryLine(note: OverloadNote): string {
  if (note.kind === 'superodd') return '⚠️ Super Odd · o outro lado já saiu, a casa só deixa pegar um';
  const where = note.kind === 'aposta' ? 'nesta aposta' : 'neste lado';
  const times = note.entries.length ? ` (${note.entries.length}x)` : '';
  const already = note.previousPercent !== null ? `já saiu ${pct(note.previousPercent)}` : 'já saiu entrada';
  const parts = [`⚠️ ${note.mode === 'aporte' ? 'Aporte' : 'Sobrecarga'} · ${already} ${where}${times}`];
  if (note.rulePercent !== null) parts.push(`regra ${pct(note.rulePercent)}`);
  return parts.join(' · ');
}

/** Linha da nota com o que ESTE usuário tem no lado/aposta. */
export function personalOverloadLine(note: OverloadNote, u: UserOverload): string {
  if (note.mode) return quotedOverloadLine(note, u);
  if (u.reason === 'livre')
    return note.kind === 'superodd'
      ? '⚠️ Super Odd · você não pegou o outro lado · pode entrar'
      : '⚠️ Sobrecarga · você não pegou as anteriores · entrada cheia';
  if (u.reason === 'outro_lado') return '⚠️ Super Odd · você já pegou o outro lado · não entre';
  const where = note.kind === 'aposta' ? 'nesta aposta' : 'neste lado';
  const head = `⚠️ Sobrecarga · você já tem ${brl(u.userStake)} ${where}`;
  if (u.reason === 'completo') return `${head} · regra atingida, não entre`;
  if (u.reason === 'abaixo_minimo') return `${head} · sobra menos que o mínimo, não entre`;
  return u.remainingStake !== null ? `${head} · falta ${brl(u.remainingStake)}` : head;
}

// Modelos com a tip citada: o "já temos" do canal vai junto do que o usuário
// tem, porque a entrada que o canal conta e não cita não dá pra achar.
function quotedOverloadLine(note: OverloadNote, u: UserOverload): string {
  const aporte = note.mode === 'aporte';
  const head = `⚠️ ${aporte ? 'Aporte' : 'Sobrecarga'}${note.previousPercent !== null ? ` · canal já tem ${pct(note.previousPercent)}` : ''}`;
  if (!u.previousEntries) return `${head} · não achei as anteriores, confira`;
  const mine = u.userEntries ? `você ${brl(u.userStake)}` : 'você não pegou';
  if (!aporte) return `${head}, ${mine} · aposta extra`;
  if (u.reason === 'livre') return `${head}, ${mine} · entrada cheia`;
  if (u.reason === 'completo') return `${head}, ${mine} · regra atingida, não entre`;
  return u.remainingStake !== null ? `${head}, ${mine} · falta ${brl(u.remainingStake)}` : `${head}, ${mine}`;
}

/** Tip candidata a ser a de uma entrada, com a aposta do usuário nela. */
export interface EntryTip {
  id: number | string;
  text: string;
  percent: number | string | null;
  createdAt: Date;
  /** Stake da aposta do usuário nessa tip; null se ele não planilhou. */
  stake: number | string | null;
}

const teams = (text: string) =>
  (extractGameFromText(text) ?? '')
    .split(/\s+x\s+|\s*\/\s*/i)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3);

/**
 * Casa cada "•" com a tip que saiu naquele minuto e devolve as stakes das
 * que o usuário planilhou. Duas tips no mesmo minuto: desempata pela % e
 * depois pelo time citado na entrada; sem como decidir, a entrada não conta.
 */
export function matchUserEntries(
  note: OverloadNote,
  tip: { id: number | string; createdAt: Date },
  candidates: EntryTip[],
): number[] {
  const used = new Set<number>();
  const stakes: number[] = [];
  for (const entry of note.entries) {
    const at = entryInstant(entry, new Date(tip.createdAt))?.getTime();
    if (at === undefined) continue;
    let pool = candidates.filter((c) => {
      const t = new Date(c.createdAt).getTime();
      return Number(c.id) !== Number(tip.id) && t >= at && t < at + 60_000;
    });
    if (pool.length > 1) {
      const samePct = pool.filter((c) => c.percent !== null && Math.abs(Number(c.percent) - entry.percent) < 0.005);
      if (samePct.length) pool = samePct;
    }
    if (pool.length > 1) {
      const label = entry.label.toLowerCase();
      pool = pool.filter((c) => teams(c.text).some((t) => label.includes(t)));
    }
    if (pool.length !== 1) continue;
    const hit = pool[0];
    if (used.has(Number(hit.id))) continue;
    used.add(Number(hit.id));
    if (hit.stake !== null && Number(hit.stake) > 0) stakes.push(Number(hit.stake));
  }
  return stakes;
}
