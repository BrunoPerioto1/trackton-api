import { checkHouseAccess, type HouseAccessRules } from './house-access';

/**
 * Botão do globo: o país vem do IP de quem chamou a API (na Vercel, header
 * `x-vercel-ip-country`). IP fora do BR = VPN ligada naquele aparelho/navegador.
 * Sem o header (local/dev) o país fica null e vale o "Tenho VPN" do perfil.
 */
export interface AccessCheckHouse extends Partial<HouseAccessRules> {
  regulation?: string;
}

export interface AccessCheckResult {
  country: string | null;
  /** IP mascarado ("185.107.x.x"): só pra pessoa conferir, sem guardar. */
  ip: string | null;
  /** null = não deu pra detectar o país. */
  vpnOn: boolean | null;
  hasCrypto: boolean;
  offshoreTotal: number;
  accessible: number;
  blocked: number;
  unknown: number;
  /** O que falta pra entrar nas bloqueadas. */
  missing: Array<'VPN' | 'Cripto'>;
}

type Headers = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.split(',')[0]?.trim() || null;

export function countryFromHeaders(headers: Headers): string | null {
  const c = first(headers['x-vercel-ip-country']);
  return c && /^[A-Za-z]{2}$/.test(c) ? c.toUpperCase() : null;
}

export function maskedIpFromHeaders(headers: Headers): string | null {
  const ip = first(headers['x-forwarded-for']) ?? first(headers['x-real-ip']);
  if (!ip) return null;
  const v4 = ip.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (v4) return `${v4[1]}.${v4[2]}.x.x`;
  const v6 = ip.split(':');
  return v6.length > 2 ? `${v6.slice(0, 2).join(':')}:…` : null;
}

export function buildAccessCheck(
  net: { country: string | null; ip: string | null },
  user: { hasVpn: boolean; hasCrypto: boolean },
  houses: AccessCheckHouse[],
): AccessCheckResult {
  const vpnOn = net.country ? net.country !== 'BR' : null;
  const profile = { hasVpn: vpnOn ?? user.hasVpn, hasCrypto: user.hasCrypto };
  const offshore = houses.filter((h) => h.regulation === 'offshore');
  let accessible = 0;
  let blocked = 0;
  let unknown = 0;
  const missing = new Set<'VPN' | 'Cripto'>();
  for (const h of offshore) {
    const r = checkHouseAccess(
      { requiresVpn: h.requiresVpn ?? null, acceptsPix: h.acceptsPix ?? null, acceptsCrypto: h.acceptsCrypto ?? null },
      profile,
    );
    if (r.status === 'ok') accessible++;
    else if (r.status === 'blocked') {
      blocked++;
      r.missing.forEach((m) => missing.add(m));
    } else unknown++;
  }
  return {
    country: net.country,
    ip: net.ip,
    vpnOn,
    hasCrypto: user.hasCrypto,
    offshoreTotal: offshore.length,
    accessible,
    blocked,
    unknown,
    missing: [...missing],
  };
}
