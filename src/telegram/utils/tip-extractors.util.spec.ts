import { extractCalcLinkFromEntities, extractLimitFromText } from './tip-extractors.util';

describe('extractLimitFromText', () => {
  it('usa o valor em R$ quando a linha traz US$ e R$', () => {
    expect(
      extractLimitFromText('🚦 Limite da aposta: US$8,70 (R$50,00)'),
    ).toBe(50);
    expect(
      extractLimitFromText('🚦 Limite da aposta: US$173,91 (R$999,00)'),
    ).toBe(999);
    expect(
      extractLimitFromText('🚦 Limite da aposta: US$1.739,10 (R$ 9.990,00)'),
    ).toBe(9990);
  });

  it('não chuta valor quando o limite em US$ vem sem R$', () => {
    expect(extractLimitFromText('🚦 Limite da aposta: US$??,00')).toBeNull();
    expect(extractLimitFromText('🚦 Limite da aposta: US$ 50,00')).toBeNull();
  });

  it('mantém o formato antigo só em R$', () => {
    expect(extractLimitFromText('🚦 Limite da aposta: R$ 500,00')).toBe(500);
    expect(extractLimitFromText('🚦 R$ 1.200,50')).toBe(1200.5);
    expect(extractLimitFromText('Limite: 300')).toBe(300);
  });

  it('pega o limite numa tip completa sem confundir com o 💰', () => {
    const tip = [
      '🏠 99play',
      '🏷 1.50',
      '🚦 Limite da aposta: US$8,70 (R$50,00)',
      '🛑 7,74%',
      '💰 US$8,70 (R$50,00)',
    ].join('\n');
    expect(extractLimitFromText(tip)).toBe(50);
  });
});

describe('extractCalcLinkFromEntities', () => {
  const text = 'Odd justa: 1.870\n🔗 Abrir na Stake\n📊 Clique AQUI';
  const casa = { type: 'text_link', offset: text.indexOf('Abrir'), length: 15, url: 'https://stake.com/x' };
  const calc = { type: 'text_link', offset: text.indexOf('AQUI'), length: 4, url: 'https://calc.exemplo.com.br/?justa=1.870' };
  const original = process.env.TIP_CALC_HOST;
  afterEach(() => {
    if (original === undefined) delete process.env.TIP_CALC_HOST;
    else process.env.TIP_CALC_HOST = original;
  });

  it('acha o link da calculadora pelo domínio da env, subdomínio incluído', () => {
    process.env.TIP_CALC_HOST = 'exemplo.com.br';
    expect(extractCalcLinkFromEntities(text, [casa, calc])).toBe(calc.url);
  });

  it('não confunde domínio parecido', () => {
    process.env.TIP_CALC_HOST = 'exemplo.com.br';
    const outro = { ...calc, url: 'https://exemplo.com.br.golpe.net/?justa=1' };
    expect(extractCalcLinkFromEntities(text, [casa, outro])).toBeNull();
  });

  it('sem a env, cai no texto que o link cobre', () => {
    delete process.env.TIP_CALC_HOST;
    expect(extractCalcLinkFromEntities(text, [casa, calc])).toBeNull();
    const rotulo = 'Odd mudou? Clique AQUI';
    const link = { type: 'text_link', offset: 0, length: rotulo.length, url: calc.url };
    expect(extractCalcLinkFromEntities(rotulo, [link])).toBe(calc.url);
  });

  it('URL colada no texto só é aceita com a env', () => {
    const colada = 'calcule em https://calc.exemplo.com.br/?justa=2.1 agora';
    delete process.env.TIP_CALC_HOST;
    expect(extractCalcLinkFromEntities(colada, [])).toBeNull();
    process.env.TIP_CALC_HOST = 'exemplo.com.br';
    expect(extractCalcLinkFromEntities(colada, [])).toBe('https://calc.exemplo.com.br/?justa=2.1');
  });
});
