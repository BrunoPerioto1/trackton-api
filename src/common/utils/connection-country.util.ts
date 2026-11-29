/**
 * País de onde a requisição saiu, pelo cabeçalho que a Vercel põe com a
 * geolocalização do IP do cliente (o navegador chama a API direto, sem
 * proxy no meio). Com VPN ligada a saída é a do servidor da VPN: país fora
 * do Brasil = VPN provavelmente ligada. Não é prova — VPN com saída no
 * Brasil passa como "sem VPN" —, é o mesmo sinal que a casa usa pra
 * bloquear o acesso, então é o que interessa.
 *
 * Sem o cabeçalho (rodando local, fora da Vercel) devolve null: o front
 * mostra "não deu pra verificar" em vez de chutar.
 */
export function connectionCountry(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers['x-vercel-ip-country'];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase() ?? '';
  return /^[A-Z]{2}$/.test(value) ? value : null;
}

export type NetworkCheck = {
  /** ISO 3166-1 alfa-2 da saída (ex.: "BR", "US"); null = não deu pra saber. */
  country: string | null;
  /** true = saída fora do Brasil (VPN ligada); null = não deu pra saber. */
  abroad: boolean | null;
};

export function networkCheck(headers: Record<string, string | string[] | undefined>): NetworkCheck {
  const country = connectionCountry(headers);
  return { country, abroad: country === null ? null : country !== 'BR' };
}
