import { buildAccessCheck, countryFromHeaders, maskedIpFromHeaders } from './access-check';

const h = (requiresVpn: boolean | null, acceptsPix: boolean | null, acceptsCrypto: boolean | null, regulation = 'offshore') => ({
  requiresVpn,
  acceptsPix,
  acceptsCrypto,
  regulation,
});

describe('headers', () => {
  it('lê o país da Vercel', () => {
    expect(countryFromHeaders({ 'x-vercel-ip-country': 'nl' })).toBe('NL');
    expect(countryFromHeaders({})).toBeNull();
    expect(countryFromHeaders({ 'x-vercel-ip-country': 'xx1' })).toBeNull();
  });

  it('mascara o IP', () => {
    expect(maskedIpFromHeaders({ 'x-forwarded-for': '185.107.56.10, 10.0.0.1' })).toBe('185.107.x.x');
    expect(maskedIpFromHeaders({ 'x-forwarded-for': '2a02:abcd:1:2::1' })).toBe('2a02:abcd:…');
    expect(maskedIpFromHeaders({})).toBeNull();
  });
});

describe('buildAccessCheck', () => {
  const houses = [h(true, false, true), h(false, true, null), h(null, null, null), h(true, null, null, 'federal')];

  it('IP de fora liga a VPN e conta só as offshore', () => {
    expect(buildAccessCheck({ country: 'NL', ip: null }, { hasVpn: false, hasCrypto: true }, houses)).toMatchObject({
      vpnOn: true,
      offshoreTotal: 3,
      accessible: 2,
      blocked: 0,
      unknown: 1,
      missing: [],
    });
  });

  it('IP brasileiro desliga a VPN mesmo marcada no perfil', () => {
    expect(buildAccessCheck({ country: 'BR', ip: null }, { hasVpn: true, hasCrypto: false }, houses)).toMatchObject({
      vpnOn: false,
      accessible: 1,
      blocked: 1,
      missing: ['VPN', 'Cripto'],
    });
  });

  it('sem país detectado usa o perfil', () => {
    expect(buildAccessCheck({ country: null, ip: null }, { hasVpn: true, hasCrypto: true }, houses)).toMatchObject({
      vpnOn: null,
      accessible: 2,
    });
  });
});
