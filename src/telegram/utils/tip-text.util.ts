import { findOverloadNoteLine, overloadSummaryLine, parseOverloadNote, type OverloadNote } from './overload-note.util';
import { AVISO_HEADER, ownTipText } from './tip-extractors.util';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Parágrafos de propaganda que vêm dentro do texto da tip (cadastro na casa,
// link de outro serviço de planilhar) e que não devem chegar na cópia
// individual — mantém só o que interessa (ex.: "Odd mudou? Clique AQUI").
export const TIP_BOILERPLATE_PATTERNS: RegExp[] = [
  /não tem cadastro/i,
  /planilhar com shark track/i,
];

// Qualquer entidade do Telegram (link, negrito...): só offset e tamanho
// importam aqui; o resto do objeto passa adiante intacto.
interface PositionedEntity {
  offset: number;
  length: number;
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * Links do canal às vezes chegam com o offset torto ("C" fora e o "\n" do fim
 * dentro de "🧬 CLONES DA 99play"). Passando do fim da linha, o corte de
 * parágrafo/linha descartava o link inteiro. Aqui o link solta o espaço/quebra
 * das pontas e, se começa ou termina no meio de uma palavra, pega ela inteira.
 */
export function tidyLinkEntities<E extends PositionedEntity & { type: string }>(
  text: string,
  entities: E[] | undefined,
): E[] | undefined {
  if (!entities) return entities;
  const out: E[] = [];
  for (const e of entities) {
    if (e.type !== 'text_link' && e.type !== 'url') {
      out.push(e);
      continue;
    }
    let a = Math.max(0, e.offset);
    let b = Math.min(text.length, e.offset + e.length);
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    if (a === b) continue;
    while (a > 0 && WORD_CHAR.test(text[a - 1]) && WORD_CHAR.test(text[a])) a--;
    while (b < text.length && WORD_CHAR.test(text[b]) && WORD_CHAR.test(text[b - 1])) b++;
    out.push({ ...e, offset: a, length: b - a });
  }
  return out;
}

// Remove parágrafos inteiros (separados por linha em branco) que batem com
// algum dos padrões, e realinha as entidades (links, negrito, etc.) dos
// parágrafos que sobraram pros novos offsets — senão os links dos
// parágrafos mantidos ficam apontando pro lugar errado do texto.
export function stripBoilerplateParagraphs<E extends PositionedEntity>(
  text: string,
  entities: E[] | undefined,
  patterns: RegExp[],
): { text: string; entities: E[] | undefined } {
  const parts = text.split('\n\n');
  const paragraphs: { start: number; end: number; content: string }[] = [];
  let idx = 0;
  for (const part of parts) {
    paragraphs.push({ start: idx, end: idx + part.length, content: part });
    idx += part.length + 2;
  }

  const kept = paragraphs.filter(
    (p) => !patterns.some((re) => re.test(p.content)),
  );
  const newText = kept.map((p) => p.content).join('\n\n');

  if (!entities) return { text: newText, entities };

  const newEntities: E[] = [];
  let newIdx = 0;
  for (const p of kept) {
    const shift = p.start - newIdx;
    for (const e of entities) {
      if (e.offset >= p.start && e.offset + e.length <= p.end) {
        newEntities.push({ ...e, offset: e.offset - shift });
      }
    }
    newIdx += p.content.length + 2;
  }

  return { text: newText, entities: newEntities };
}

const PERCENT_LINE = /^[^\n%\d]{0,6}(\d{1,3}(?:[.,]\d{1,2})?)[ \t]*%[ \t]*$/;
const JUSTA_LINE = /^\s*Odd justa:\s*([\d.,]+)\s*$/i;
const ALT_HOUSE_LINE = /^\s*(\d{1,3}[.,]\d{1,2})\s*@\s*(\d+[.,]\d+)\s+(https?:\/\/\S+)\s*$/;
const URL_ONLY_LINE = /^\s*(https?:\/\/\S+)\s*$/;
const URL_ANY = /https?:\/\/\S+/;

/**
 * Nome curto do site pro rótulo do link: a casa da tip quando o domínio é
 * dela ("overtimemarkets.xyz" + 🏠 Overtime → "Overtime"), senão o nome do
 * domínio com maiúscula ("cloudbet.cloud" → "Cloudbet").
 */
export function siteName(url: string, house?: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'casa';
  }
  // "stake.bet.br" / "x.com.br": pula as terminações compostas.
  const parts = host.split('.');
  const sld = /^(com|bet|net|org|gov|co)$/.test(parts[parts.length - 2] ?? '') && parts.length > 2;
  const base = parts[parts.length - (sld ? 3 : 2)] ?? host;
  const h = house?.toLowerCase().split(/[\s.]/)[0];
  if (house && h && h.length >= 3 && host.includes(h)) return house;
  return base.charAt(0).toUpperCase() + base.slice(1);
}
// Linhas que o Planilhar/Editar releem: nunca saem, nem vazias ("🆚 —").
const KEEP_LINE = /^\s*(🏠|🆚|⚽|📌|🏷)/u;
const DROP_LINES: RegExp[] = [
  /^\s*(📆|🗓)/u, // data/horário do evento
  /^\s*🏆/u, // campeonato/liga

  /^.*(🚦|Limite da aposta).*\?\?/, // limite desconhecido ("US$??,00")
  /^[^\w\n]{0,6}US\$\s*[\d.,]+\s*\(R\$[^)]*\)\s*$/, // stake do canal: não é a do usuário
  /^[^\w\n]{0,6}R\$\s*[\d.,]+\s*$/, // idem, só em R$ (SOBRECARGA)
  /^[^\w\n]{0,6}Não\s*$/, // 🆓 Não
  /^[^\w\n]{0,8}ADM:/i,
  /^[^\p{L}\p{N}\n]{1,8}$/u, // emoji sozinho (🔮, 🏆 vazios)
  /Odd mudou\?/i, // o site pega a calculadora do texto do canal
  /^\s*Limite padrão cadastrado:/i, // repete o 🚦 do grupo
];

const AVISO_LABELS = ['🏠 ', '🆚 ', '⚽️ ', '📌 ', '🏷 '];
const DATE_LINE = /^\s*\d{1,2}\/\d{1,2}\/\d{4}\b/;

/**
 * SOBRECARGA/AVISO chega do canal sem emoji, campo por linha (casa, jogo,
 * esporte, mercado, odd, …, data, liga). Põe os rótulos do formato normal
 * (🏠 🆚 ⚽️ 📌 🏷, 📆 e 🏆 na data/liga pra caírem no corte) e o cabeçalho
 * em negrito. Comunicado sem odd na 5ª linha não é tip: null.
 */
function avisoToEmoji<E extends PositionedEntity & { type: string }>(
  text: string,
  entities: E[] | undefined,
): { text: string; entities: E[] } | null {
  const lines = text.split('\n');
  const marker = lines.findIndex((l) => AVISO_HEADER.test(l));
  if (marker === -1) return null;
  const prefix: string[] = lines.map(() => '');
  let field = 0;
  let i = marker + 1;
  for (; i < lines.length && field < AVISO_LABELS.length; i++) {
    if (lines[i].trim()) prefix[i] = AVISO_LABELS[field++];
  }
  const oddLine = lines[i - 1]?.trim() ?? '';
  if (field < AVISO_LABELS.length || !(Number(oddLine.match(/^[\d.,]+/)?.[0]?.replace(',', '.')) > 1)) return null;
  const date = lines.findIndex((l, j) => j >= i && DATE_LINE.test(l));
  if (date !== -1) {
    prefix[date] = '📆 ';
    const league = lines[date + 1];
    if (league?.trim() && !URL_ANY.test(league)) prefix[date + 1] = '🏆 ';
  }

  // Prefixo no começo da linha: tudo dali pra frente anda o que entrou antes.
  const shiftAt: number[] = [];
  let pos = 0;
  const out = lines.map((l, j) => {
    shiftAt.push(pos);
    pos += l.length + 1;
    return prefix[j] + (prefix[j] ? l.trim() : l);
  });
  const lineOf = (offset: number) => {
    let j = 0;
    while (j + 1 < shiftAt.length && shiftAt[j + 1] <= offset) j++;
    return j;
  };
  const before = (j: number) => prefix.slice(0, j + 1).reduce((n, p) => n + p.length, 0);
  // Linha rotulada sofreu trim: entidade nela não tem mais onde cair.
  const moved = (entities ?? [])
    .filter((e) => !prefix[lineOf(e.offset)])
    .map((e) => ({ ...e, offset: e.offset + before(lineOf(e.offset)) }));
  const headerStart = shiftAt[marker] + before(marker) + (lines[marker].length - lines[marker].trimStart().length);
  const header = lines[marker].trim();
  if (!moved.some((e) => e.type === 'bold' && e.offset === headerStart))
    moved.push({ type: 'bold', offset: headerStart, length: header.length } as E);
  moved.sort((a, b) => a.offset - b.offset);
  return { text: out.join('\n'), entities: moved };
}

/**
 * Enxuga a cópia da tip que vai pro usuário. Mantém intactas as linhas que o
 * Planilhar/Editar releem (🏠 🆚 ⚽ 📌 🏷 🚦 com valor); junta % e odd justa
 * na linha da odd, troca URL crua por "🔗 Abrir na casa" e corta o resto.
 * SOBRECARGA/AVISO sem emoji ganha os rótulos antes (avisoToEmoji); o
 * comunicado sem odd passa sem mexer nas 5 linhas depois do cabeçalho.
 * Entidades das linhas que ficaram iguais são realinhadas; as das linhas
 * mexidas/cortadas somem.
 */
export function compactTipText<E extends PositionedEntity & { type: string; url?: string }>(
  text: string,
  entities: E[] | undefined,
  // Banca do usuário: com ela a linha de outra casa ganha 🎯 stake e 💰 lucro.
  bankroll?: number | null,
  // Linha da sobrecarga com o que o usuário já tem (personalOverloadLine);
  // sem ela sai a do canal, igual pra todo mundo.
  overloadLine?: (note: OverloadNote) => string,
): { text: string; entities: E[] | undefined } {
  // A tip citada no fim de uma SOBRECARGA fica na cópia, mas não conta: nem o
  // 🏷 dela faz o texto passar por tip com emoji, nem recebe a % e a justa.
  const own = ownTipText(text);
  const ownLines = own === text ? Infinity : own.split('\n').length;
  const hasTag = /🏷/u.test(own);
  const aviso = !hasTag && text.split('\n').some((l) => AVISO_HEADER.test(l));
  if (aviso) {
    const labeled = avisoToEmoji(text, entities);
    if (labeled) return compactTipText(labeled.text, labeled.entities, bankroll, overloadLine);
  }
  if (!aviso && !hasTag) return { text, entities };

  const lines = text.split('\n');
  // SOBRECARGA/AVISO é lido pela posição: marcador + 5 linhas não vazias
  // (casa, jogo, esporte, mercado, odd). Até aí não se mexe; % e odd justa
  // ficam em linha própria (a odd posicional tem que ser só o número).
  let protectedUntil = -1;
  if (aviso) {
    const marker = lines.findIndex((l) => /\b(SOBRECARGA|AVISO)\b/i.test(l));
    let seen = 0;
    for (let i = marker + 1; i < lines.length && seen < 5; i++) {
      if (lines[i].trim()) seen++;
      protectedUntil = i;
    }
    if (seen < 5) return { text, entities };
  }
  const starts: number[] = [];
  let pos = 0;
  for (const l of lines) {
    starts.push(pos);
    pos += l.length + 1;
  }

  // % e odd justa vão pra linha da odd: no SOBRECARGA/AVISO é a 5ª linha
  // posicional (os extractors leem o número do começo dela).
  const pctIdx = lines.findIndex((l, i) => i > protectedUntil && i < ownLines && PERCENT_LINE.test(l));
  const justaIdx = lines.findIndex((l, i) => i > protectedUntil && i < ownLines && JUSTA_LINE.test(l));
  const oddIdx = aviso ? protectedUntil : lines.findIndex((l) => /🏷/.test(l));

  // null = corta; string = troca; undefined = igual
  const out: (string | null | undefined)[] = lines.map(() => undefined);
  const extra: { line: number; entity: E }[] = [];
  const house = aviso
    ? lines.slice(lines.findIndex((l) => /\b(SOBRECARGA|AVISO)\b/i.test(l)) + 1).find((l) => l.trim())?.trim()
    : lines.find((l) => /^\s*🏠/.test(l))?.replace(/^\s*🏠\s*/, '').trim().replace(/\.[a-z.]{2,}$/i, '');

  // Nota "Sobrecarga: esta aposta já tem…" + um "•" por entrada anterior:
  // vira uma linha só, e as entradas saem (o site mostra o detalhe).
  const noteIdx = findOverloadNoteLine(lines);
  const note = noteIdx > protectedUntil && noteIdx < ownLines ? parseOverloadNote(lines.slice(noteIdx).join('\n')) : null;
  const noteLines = new Set<number>();
  if (note) for (let i = noteIdx; i <= noteIdx + note.entries.length; i++) noteLines.add(i);

  lines.forEach((l, i) => {
    if (i <= protectedUntil) return;
    if (note && noteLines.has(i)) out[i] = i === noteIdx ? (overloadLine ?? overloadSummaryLine)(note) : null;
    else if (i === pctIdx || i === justaIdx) out[i] = null;
    else if (/^\s*🏠/.test(l) && /\.[a-z]{2,}\b/i.test(l)) {
      // "Stake.com" vira link sozinho no Telegram: fica só o nome.
      out[i] = l.replace(/^(\s*🏠\s*)(.+)$/u, (_, p: string, n: string) => p + n.replace(/\.[a-z.]{2,}$/i, ''));
    }
    else if (!KEEP_LINE.test(l) && DROP_LINES.some((re) => re.test(l))) out[i] = null;
    else if (/Limite da aposta:/i.test(l) && !URL_ANY.test(l)) {
      // Banca é em reais: com US$ e (R$) fica só o R$; só US$ fica como está.
      const brl = l.match(/\(\s*(R\$\s*[\d.,]+)\s*\)/)?.[1];
      out[i] = brl
        ? l.replace(/Limite da aposta:.*$/i, `Limite: ${brl}`)
        : l.replace(/Limite da aposta:/i, 'Limite:');
    }
    else if (ALT_HOUSE_LINE.test(l)) {
      // "2,38 @1,95 https://stake…" = outra casa: +2,38% na odd 1,95.
      // Vira "🔗 Abrir na Stake · 🏷 1,95 · +2,38% · 🎯 R$ x · 💰 R$ y".
      const [, pct, odd, url] = l.match(ALT_HOUSE_LINE)!;
      const label = `🔗 Abrir na ${siteName(url, house)}`;
      const parts = [label, `🏷 ${odd}`, `+${pct}%`];
      const num = (s: string) => Number(s.replace(',', '.'));
      if (bankroll && bankroll > 0) {
        const stake = (num(pct) / 100) * bankroll;
        const brl = (v: number) => v.toFixed(2).replace('.', ',');
        parts.push(`🎯 R$ ${brl(stake)}`, `💰 R$ ${brl(stake * (num(odd) - 1))}`);
      }
      out[i] = parts.join(' · ');
      extra.push({ line: i, entity: { type: 'text_link', offset: 0, length: label.length, url } as E });
    }
    else if (URL_ANY.test(l)) {
      const prev = lines[i - 1] ?? '';
      const alt = URL_ONLY_LINE.test(l) ? prev.match(/^\s*ALT:\s*([^@·\n]+?)\s*(@|·|$)/i)?.[1].trim() : undefined;
      // Cada URL vira "🔗 Abrir na <site>"; o texto em volta fica.
      let content = '';
      let last = 0;
      for (const m of l.matchAll(new RegExp(URL_ANY.source, 'g'))) {
        const label = `🔗 Abrir na ${alt ?? siteName(m[0], house)}`;
        content += l.slice(last, m.index);
        extra.push({ line: i, entity: { type: 'text_link', offset: content.length, length: label.length, url: m[0] } as E });
        content += label;
        last = m.index + m[0].length;
      }
      const full = content + l.slice(last);
      const lead = full.length - full.trimStart().length; // trim desloca os links
      out[i] = full.trim();
      for (const x of extra) if (x.line === i) x.entity = { ...x.entity, offset: x.entity.offset - lead };
    }
  });
  if (oddIdx !== -1) {
    const parts = [aviso ? lines[oddIdx].trim() : lines[oddIdx].trimEnd()];
    if (pctIdx !== -1) parts.push(`+${lines[pctIdx].match(PERCENT_LINE)![1]}%`);
    if (justaIdx !== -1) parts.push(`justa ${lines[justaIdx].match(JUSTA_LINE)![1]}`);
    if (parts.length > 1) out[oddIdx] = parts.join(' · ');
  }

  // Linha em branco repetida (ou no começo/fim) depois dos cortes.
  const kept: number[] = [];
  lines.forEach((l, i) => {
    if (out[i] === null) return;
    const content = out[i] ?? l;
    const prev = kept.length ? (out[kept[kept.length - 1]] ?? lines[kept[kept.length - 1]]) : '';
    if (!content.trim() && (!kept.length || !prev.trim())) {
      out[i] = null;
      return;
    }
    kept.push(i);
  });
  while (kept.length && !(out[kept[kept.length - 1]] ?? lines[kept[kept.length - 1]]).trim()) {
    out[kept.pop()!] = null;
  }

  const newStart = new Map<number, number>();
  const parts: string[] = [];
  let np = 0;
  for (const i of kept) {
    newStart.set(i, np);
    const content = out[i] ?? lines[i];
    parts.push(content);
    np += content.length + 1;
  }

  const lineOf = (offset: number) => {
    let i = 0;
    while (i + 1 < starts.length && starts[i + 1] <= offset) i++;
    return i;
  };
  const newEntities: E[] = [];
  for (const e of entities ?? []) {
    const a = lineOf(e.offset);
    const b = lineOf(Math.max(e.offset, e.offset + e.length - 1));
    let ok = true;
    for (let i = a; i <= b; i++) if (out[i] !== undefined || !newStart.has(i)) ok = false;
    if (ok) newEntities.push({ ...e, offset: e.offset - starts[a] + newStart.get(a)! });
  }
  for (const { line, entity } of extra) {
    if (newStart.has(line)) newEntities.push({ ...entity, offset: newStart.get(line)! + entity.offset });
  }
  newEntities.sort((x, y) => x.offset - y.offset);

  return { text: parts.join('\n'), entities: entities || extra.length ? newEntities : entities };
}

/** Texto + links/negrito, como o Telegram guarda. */
export interface Body<E extends PositionedEntity = PositionedEntity> {
  text: string;
  entities?: E[];
}

// Selo de tip descartada (botão "❌ Descartar" ou casa recusada com aviso).
// O regex também tira o selo antigo, "❌ APOSTA CAIU", das mensagens de antes.
export const DISCARDED_BANNER = '❌ DESCARTADA\n\n';
export const DISCARDED_BANNER_RE = /^❌ (DESCARTADA|APOSTA CAIU)\n\n/;

// Os botões reescrevem a mensagem com um status no topo ("✅ PLANILHADO",
// "❌ DESCARTADA"). Editar só com texto apaga os links embutidos e o negrito,
// então as entidades andam junto, deslocadas pelo prefixo.
export function withPrefix<E extends PositionedEntity>(body: Body<E>, prefix: string): Body<E> {
  return {
    text: prefix + body.text,
    entities: body.entities?.map((e) => ({ ...e, offset: e.offset + prefix.length })),
  };
}

export function withoutPrefix<E extends PositionedEntity>(body: Body<E>, re: RegExp): Body<E> {
  const m = body.text.match(re);
  if (!m || m.index !== 0) return body;
  const n = m[0].length;
  return {
    text: body.text.slice(n),
    entities: body.entities
      ?.filter((e) => e.offset >= n)
      .map((e) => ({ ...e, offset: e.offset - n })),
  };
}

/**
 * Leva as entidades de um texto pra outro parecido (o Editar troca odd,
 * limite, casa e a 🎯). Cada entidade é procurada pelo trecho que cobria;
 * se o trecho mudou mas começava uma linha (o negrito da 🎯), cobre a linha
 * nova que começa igual. O que não achar fica de fora.
 */
export function remapEntities<E extends PositionedEntity>(old: Body<E>, newText: string): E[] {
  const out: E[] = [];
  let cursor = 0;
  for (const e of [...(old.entities ?? [])].sort((a, b) => a.offset - b.offset)) {
    const piece = old.text.slice(e.offset, e.offset + e.length);
    let at = newText.indexOf(piece, cursor);
    let length = e.length;
    if (at === -1 && (e.offset === 0 || old.text[e.offset - 1] === '\n')) {
      const head = piece.slice(0, 12);
      const m = newText.slice(cursor).search(new RegExp('(^|\\n)' + escapeRegExp(head)));
      if (m !== -1) {
        at = cursor + m + (newText[cursor + m] === '\n' ? 1 : 0);
        const end = newText.indexOf('\n', at);
        length = (end === -1 ? newText.length : end) - at;
      }
    }
    if (at === -1) continue;
    out.push({ ...e, offset: at, length });
    cursor = at;
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
}
