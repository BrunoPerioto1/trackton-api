import { connectionCountry, networkCheck } from './connection-country.util';

describe('connectionCountry', () => {
  it('lê o país do cabeçalho da Vercel', () => {
    expect(connectionCountry({ 'x-vercel-ip-country': 'US' })).toBe('US');
    expect(connectionCountry({ 'x-vercel-ip-country': ' br ' })).toBe('BR');
    expect(connectionCountry({ 'x-vercel-ip-country': ['NL'] })).toBe('NL');
  });

  it('sem cabeçalho ou valor estranho devolve null', () => {
    expect(connectionCountry({})).toBeNull();
    expect(connectionCountry({ 'x-vercel-ip-country': '' })).toBeNull();
    expect(connectionCountry({ 'x-vercel-ip-country': 'XXX' })).toBeNull();
  });
});

describe('networkCheck', () => {
  it('Brasil = VPN desligada, fora = ligada, sem cabeçalho = não sabe', () => {
    expect(networkCheck({ 'x-vercel-ip-country': 'BR' })).toEqual({ country: 'BR', abroad: false });
    expect(networkCheck({ 'x-vercel-ip-country': 'US' })).toEqual({ country: 'US', abroad: true });
    expect(networkCheck({})).toEqual({ country: null, abroad: null });
  });
});
