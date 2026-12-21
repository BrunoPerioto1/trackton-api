import { extractHouseFromText, extractOddFromText, extractRecommendedStakeFromText } from './tip-extractors.util';

/**
 * Casas em que a extensão do Trackton sabe preencher o bilhete: domínio do
 * link e nome da casa na tip ("MyStake" não é "Stake", e o domínio da CopaWin
 * não tem o nome dela).
 */
const SLIP_HOUSES: { host: RegExp; house: RegExp }[] = [
  { host: /(^|\.)99play\.me$/i, house: /^99\s?play\b/i },
  { host: /(^|\.)br365\.io$/i, house: /^br\s?365\b/i },
  { host: /(^|\.)wncopa\.com$/i, house: /^copa\s?win\b/i },
  { host: /(^|\.)stake\.com$/i, house: /^stake\b/i },
];
const SLIP_PARAM = 'tk';

/**
 * Quanto vai no bilhete. Com a stake dividida ("👥 2 contas · R$ 50,00 + R$
 * 20,00") cada conta é um bilhete: vale a parte da primeira, nunca o total.
 */
function stakeForSlip(text: string): number | null {
  const total = extractRecommendedStakeFromText(text);
  if (total === null || total <= 0) return null;
  const part = text.match(/^\s*👥 \d+ contas · [^\n]*?R\$ ([\d.]+,\d{2})/mu)?.[1];
  const first = part ? Number(part.replace(/\./g, '').replace(',', '.')) : null;
  return first ? Math.min(first, total) : total;
}

/**
 * O link da casa com `tk=<valor>-<odd>`, pra extensão preencher e conferir o
 * bilhete. Link de outra casa que não a da tip (ALT) fica sem: a odd e a %
 * dele são outras. Site que a extensão não conhece volta intacto.
 */
export function slipUrl(raw: string, house: string | null, stake: number | null, odd: number | null): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  const slip = SLIP_HOUSES.find((h) => h.host.test(url.hostname));
  if (!slip) return raw;
  if (slip.house.test(house ?? '') && stake !== null && stake > 0 && odd !== null)
    url.searchParams.set(SLIP_PARAM, `${stake.toFixed(2)}-${odd}`);
  else if (url.searchParams.has(SLIP_PARAM)) url.searchParams.delete(SLIP_PARAM);
  else return raw;
  return url.toString();
}

/**
 * Põe o valor recomendado e a odd da tip no "🔗 Abrir na <casa>". Lê tudo do
 * texto final da cópia: depois de um ✏️ Editar é só chamar de novo.
 */
export function withSlipParams<E extends { type: string; url?: string }>(
  text: string,
  entities: E[] | undefined,
): E[] | undefined {
  if (!entities) return entities;
  const house = extractHouseFromText(text);
  const stake = stakeForSlip(text);
  const odd = extractOddFromText(text);
  return entities.map((e) => {
    if (e.type !== 'text_link' || !e.url) return e;
    const url = slipUrl(e.url, house, stake, odd);
    return url === e.url ? e : { ...e, url };
  });
}

export interface SlipLink {
  url: string;
  /** Valor e odd que o próprio link leva (`tk=<valor>-<odd>`). */
  stake: number;
  odd: number;
  /** "👥 N contas": o valor é só o da primeira, as outras ficam por fazer. */
  split: boolean;
}

/**
 * O link que a extensão abre sozinha, lido da cópia entregue. Só o que o
 * withSlipParams marcou: casa da tip, com valor e odd.
 */
export function readSlipLink(
  text: string,
  entities: { type: string; url?: string }[] | null | undefined,
): SlipLink | null {
  for (const e of entities ?? []) {
    if (e.type !== 'text_link' || !e.url) continue;
    let url: URL;
    try {
      url = new URL(e.url);
    } catch {
      continue;
    }
    const values = url.searchParams.get(SLIP_PARAM)?.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/);
    if (url.protocol !== 'https:' || !values || !SLIP_HOUSES.some((h) => h.host.test(url.hostname))) continue;
    return {
      url: e.url,
      stake: Number(values[1]),
      odd: Number(values[2]),
      split: /^\s*👥 \d+ contas ·/mu.test(text),
    };
  }
  return null;
}
