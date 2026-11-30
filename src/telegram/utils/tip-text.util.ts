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
const URL_ONLY_LINE = /^\s*(https?:\/\/\S+)\s*$/;
// Linhas que o Planilhar/Editar releem: nunca saem, nem vazias ("🆚 —").
const KEEP_LINE = /^\s*(🏠|🆚|⚽|📌|🏷)/u;
const DROP_LINES: RegExp[] = [
  /^.*(🚦|Limite da aposta).*\?\?/, // limite desconhecido ("US$??,00")
  /^[^\w\n]{0,6}US\$\s*[\d.,]+\s*\(R\$[^)]*\)\s*$/, // stake do canal: não é a do usuário
  /^[^\w\n]{0,6}R\$\s*[\d.,]+\s*$/, // idem, só em R$ (SOBRECARGA)
  /^[^\w\n]{0,6}Não\s*$/, // 🆓 Não
  /^[^\w\n]{0,8}ADM:/i,
  /^[^\p{L}\p{N}\n]{1,8}$/u, // emoji sozinho (🔮, 🏆 vazios)
  /Odd mudou\?/i, // o site pega a calculadora do texto do canal
];

/**
 * Enxuga a cópia da tip que vai pro usuário. Mantém intactas as linhas que o
 * Planilhar/Editar releem (🏠 🆚 ⚽ 📌 🏷 🚦 com valor); junta % e odd justa
 * na linha da odd, troca URL crua por "🔗 Abrir na casa" e corta o resto.
 * SOBRECARGA/AVISO é posicional: passa sem mexer. Entidades das linhas que
 * ficaram iguais são realinhadas; as das linhas mexidas/cortadas somem.
 */
export function compactTipText<E extends PositionedEntity & { type: string; url?: string }>(
  text: string,
  entities: E[] | undefined,
): { text: string; entities: E[] | undefined } {
  const aviso = /\b(SOBRECARGA|AVISO)\b/i.test(text);
  if (!aviso && !/🏷/.test(text)) return { text, entities };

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

  const pctIdx = aviso ? -1 : lines.findIndex((l) => PERCENT_LINE.test(l));
  const justaIdx = aviso ? -1 : lines.findIndex((l) => JUSTA_LINE.test(l));
  const oddIdx = aviso ? -1 : lines.findIndex((l) => /🏷/.test(l));

  // null = corta; string = troca; undefined = igual
  const out: (string | null | undefined)[] = lines.map(() => undefined);
  const extra: { line: number; entity: E }[] = [];

  lines.forEach((l, i) => {
    if (i <= protectedUntil) return;
    if (i === pctIdx || i === justaIdx) out[i] = null;
    else if (!KEEP_LINE.test(l) && DROP_LINES.some((re) => re.test(l))) out[i] = null;
    else if (URL_ONLY_LINE.test(l)) {
      const url = l.match(URL_ONLY_LINE)![1];
      const prev = lines[i - 1] ?? '';
      const alt = prev.match(/^\s*ALT:\s*([^@·\n]+?)\s*(@|·|$)/i);
      const label = alt ? `🔗 Abrir na ${alt[1].trim()}` : '🔗 Abrir na casa';
      out[i] = label;
      extra.push({ line: i, entity: { type: 'text_link', offset: 0, length: label.length, url } as E });
    }
  });
  if (oddIdx !== -1) {
    const parts = [lines[oddIdx].trimEnd()];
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
    if (newStart.has(line)) newEntities.push({ ...entity, offset: newStart.get(line)! });
  }
  newEntities.sort((x, y) => x.offset - y.offset);

  return { text: parts.join('\n'), entities: entities || extra.length ? newEntities : entities };
}
