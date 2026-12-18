import { ownTipText } from './tip-extractors.util';

/**
 * Casas alternativas da cópia da tip: o compactTipText transforma
 * "2,45 @1,92 https://stake…" em
 * "🔗 Abrir na Stake · 🏷 1,92 · +2,45% · 🎯 R$ 98,00 · 💰 R$ 90,16".
 * Quem não usa a casa principal (recusou no Perfil, ou pegou em outra) planilha
 * por essa linha: a aposta tem que ficar com a casa, a odd e a stake dela.
 */
export interface AltHouse {
  name: string;
  odd: number;
  percent: number;
  /** Stake pela banca do usuário; null quando a cópia saiu sem banca. */
  stake: number | null;
}

const ALT_LINE =
  /^\s*🔗\s*Abrir na (.+?) · 🏷 (\d+(?:[.,]\d+)?) · \+(\d{1,3}(?:[.,]\d{1,2})?)%(?: · 🎯 R\$ ([\d.,]+))?/;

const num = (s: string) =>
  Number(s.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.'));
const brl = (v: number) => v.toFixed(2).replace('.', ',');

export function extractAltHouses(text: string | null | undefined): AltHouse[] {
  if (!text) return [];
  const out: AltHouse[] = [];
  for (const line of ownTipText(text).split('\n')) {
    const m = line.match(ALT_LINE);
    if (!m) continue;
    const odd = num(m[2]);
    const percent = num(m[3]);
    if (!(odd > 1) || !Number.isFinite(percent)) continue;
    const stake = m[4] ? num(m[4]) : null;
    out.push({
      name: m[1].trim(),
      odd,
      percent,
      stake: stake && stake > 0 ? stake : null,
    });
  }
  return out;
}

/**
 * A cópia reescrita como se a tip fosse da casa alternativa `index`: é esse
 * texto que o Planilhar lê (🏠 casa, 🏷 odd, 🎯 stake). O 🚦 é o limite da
 * casa principal e não vale pra outra; os links e o aviso de casa recusada
 * também saem. null quando não há essa alternativa ou a tip não tem 🏠.
 */
export function altHouseText(text: string, index: number): string | null {
  const alt = extractAltHouses(text)[index];
  if (!alt || !/^\s*🏠/m.test(text)) return null;

  const lines: string[] = [];
  for (const line of text.split('\n')) {
    if (/^\s*🏠/.test(line)) lines.push(`🏠 ${alt.name}`);
    else if (/^\s*🏷/.test(line))
      lines.push(`🏷 ${alt.odd} · +${brl(alt.percent)}%`);
    else if (/^\s*(🚦|🔗|🚫)/.test(line)) continue;
    else if (/^\s*🎯\s*Apostar/.test(line)) {
      if (alt.stake !== null) lines.push(`🎯 Apostar R$ ${brl(alt.stake)}`);
    } else if (/^\s*💰\s*Lucro/.test(line)) {
      if (alt.stake !== null)
        lines.push(`💰 Lucro R$ ${brl(alt.stake * (alt.odd - 1))}`);
    } else lines.push(line);
  }
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
