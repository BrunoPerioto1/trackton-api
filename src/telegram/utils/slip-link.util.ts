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
  const part = text.match(/^\s*👥 \d+ contas · R\$ ([\d.]+,\d{2})/mu)?.[1];
  const first = part ? Number(part.replace(/\./g, '').replace(',', '.')) : null;
  return first ? Math.min(first, total) : total;
}

/**
 * Põe o valor recomendado e a odd da tip no "🔗 Abrir na <casa>"
 * (`tk=<valor>-<odd>`), pra extensão preencher e conferir o bilhete. Lê tudo
 * do texto final da cópia: depois de um ✏️ Editar é só chamar de novo. O link
 * de outra casa (ALT) fica sem: a odd e a % dele são outras.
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
    let url: URL;
    try {
      url = new URL(e.url);
    } catch {
      return e;
    }
    const slip = SLIP_HOUSES.find((h) => h.host.test(url.hostname));
    if (!slip) return e;
    const had = url.searchParams.has(SLIP_PARAM);
    const mine = slip.house.test(house ?? '');
    if (mine && stake !== null && odd !== null) url.searchParams.set(SLIP_PARAM, `${stake.toFixed(2)}-${odd}`);
    else if (had) url.searchParams.delete(SLIP_PARAM);
    else return e;
    return { ...e, url: url.toString() };
  });
}
