import { readSlipLink, slipUrl, withSlipParams } from './slip-link.util';

const PLAY = 'https://99play.me/sports?peixe=a.W3sidCI6MjE4MjgwODB9XQ#/sport/66/category/1133/championship/31608/event/18421445';
const BR = 'https://br365.io/sports?peixe=a.W3sidCI6MjE4MTM2MDZ9XQ#/sport/66/category/1133/championship/31608/event/18421445';
const link = (url: string) => ({ type: 'text_link', offset: 0, length: 1, url });
const tip = (house = '99play', stake = '20,80', contas = '') =>
  `🏠 ${house}\n🆚 A x B\n⚽️ Futebol\n📌 Menos de 1,25\n🏷 2.00 · +0,52% · justa 1.959\n🚦 Limite: R$999,00\n\n🔗 Abrir na 99play${contas}\n\n🎯 Apostar R$ ${stake}\n💰 Lucro R$ 20,80`;
const tk = (url?: string) => new URL(url!).searchParams.get('tk');

describe('valor e odd no link da casa', () => {
  it('entra só no link da casa da tip e não mexe no resto da URL', () => {
    const [a, b, c] = withSlipParams(tip(), [link(PLAY), link(BR), link('https://kalshi.com/x')])!;
    expect(a.url).toBe(PLAY.replace('#', '&tk=20.80-2#'));
    expect(b.url).toBe(BR);
    expect(c.url).toBe('https://kalshi.com/x');
  });

  it('CopaWin e Stake entram pelo nome da casa, e MyStake não é Stake', () => {
    const copa = 'https://wncopa.com/?peixe=w.W3siYyI6IjIwMjgzIn1d&ref=7N9ZRD6#oddsTurbinadas';
    const stake = 'https://stake.com/sports/volleyball/a/b/c?peixe=s.W10';
    expect(withSlipParams(tip('CopaWin'), [link(copa)])![0].url).toBe(copa.replace('#', '&tk=20.80-2#'));
    expect(tk(withSlipParams(tip('Stake'), [link(stake)])![0].url)).toBe('20.80-2');
    expect(withSlipParams(tip('MyStake'), [link(stake), link('https://mystake.com/x')])!.map((e) => tk(e.url))).toEqual([null, null]);
  });

  it('stake dividida entre contas leva a parte da primeira', () => {
    const t = tip('99play', '1.270,00', '\n👥 2 contas · R$ 1.000,00 + R$ 270,00');
    expect(tk(withSlipParams(t, [link(PLAY)])![0].url)).toBe('1000.00-2');
  });

  it('refazer depois da edição troca o valor velho', () => {
    const antes = withSlipParams(tip(), [link(PLAY)]);
    expect(tk(withSlipParams(tip('99play', '15,00'), antes)![0].url)).toBe('15.00-2');
  });

  it('casa trocada, sem banca ou "não entrar" (R$ 0,00) tira o valor', () => {
    const antes = withSlipParams(tip(), [link(PLAY)]);
    expect(withSlipParams(tip('Stake'), antes)![0].url).toBe(PLAY);
    expect(withSlipParams(tip('99play', '0,00'), antes)![0].url).toBe(PLAY);
    expect(withSlipParams(tip().replace(/🎯.*/su, ''), antes)![0].url).toBe(PLAY);
  });

  it('negrito e cópia sem entidades passam iguais', () => {
    const bold = { type: 'bold', offset: 0, length: 3 };
    expect(withSlipParams(tip(), [bold])).toEqual([bold]);
    expect(withSlipParams(tip(), undefined)).toBeUndefined();
  });
});

describe('link da tela de Tips', () => {
  it('leva valor e odd igual ao da cópia do privado', () => {
    expect(slipUrl(PLAY, '99play', 20.8, 2)).toBe(withSlipParams(tip(), [link(PLAY)])![0].url);
  });

  it('sem valor, sem odd, de outra casa ou site desconhecido volta intacto', () => {
    expect(slipUrl(PLAY, '99play', null, 2)).toBe(PLAY);
    expect(slipUrl(PLAY, '99play', 0, 2)).toBe(PLAY);
    expect(slipUrl(PLAY, '99play', 20.8, null)).toBe(PLAY);
    expect(slipUrl(PLAY, 'Br365', 20.8, 2)).toBe(PLAY);
    expect(slipUrl(PLAY, null, 20.8, 2)).toBe(PLAY);
    expect(slipUrl('https://kalshi.com/x', '99play', 20.8, 2)).toBe('https://kalshi.com/x');
    expect(slipUrl('https://', '99play', 20.8, 2)).toBe('https://');
  });
});

describe('link que a extensão abre sozinha', () => {
  it('lê o que o withSlipParams marcou', () => {
    const t = tip();
    const [outro, marcado] = withSlipParams(t, [link('https://kalshi.com/x'), link(PLAY)])!;
    expect(readSlipLink(t, [outro, marcado])).toEqual({ url: marcado.url, stake: 20.8, odd: 2, split: false });
  });

  it('avisa quando a stake é dividida entre contas', () => {
    const t = tip('99play', '1.270,00', '\n👥 2 contas · R$ 1.000,00 + R$ 270,00');
    expect(readSlipLink(t, withSlipParams(t, [link(PLAY)]))).toMatchObject({ stake: 1000, split: true });
  });

  it('sem valor, de outro site ou sem https não abre', () => {
    expect(readSlipLink(tip(), [link(PLAY)])).toBeNull();
    expect(readSlipLink(tip(), [link('https://99play.me.evil.com/?tk=10-2'), link('http://99play.me/?tk=10-2'), link('x')])).toBeNull();
    expect(readSlipLink(tip(), null)).toBeNull();
  });
});
