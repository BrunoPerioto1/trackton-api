import { compactTipText, remapEntities, siteName, withPrefix, withoutPrefix } from './tip-text.util';

describe('links após os botões', () => {
  const body = { text: '🏠 Stake.com\n🔗 Abrir na Stake', entities: [{ type: 'text_link', offset: 13, length: 17, url: 'u' }] };
  const slice = (b: { text: string; entities?: { offset: number; length: number }[] }) =>
    b.entities!.map((e) => b.text.slice(e.offset, e.offset + e.length));

  it('prefixo de status anda com os links, e volta', () => {
    const p = withPrefix(body, '✅ PLANILHADO\n\n');
    expect(slice(p)).toEqual(['🔗 Abrir na Stake']);
    expect(withoutPrefix(p, /^✅ PLANILHADO[^\n]*\n\n/)).toEqual(body);
  });

  it('editar realinha link e negrito da 🎯', () => {
    const old = {
      text: '🏷 1.95\n🔗 Abrir na Stake\n\n🎯 Recomendação de aposta: R$ 44,07',
      entities: [
        { type: 'text_link', offset: 8, length: 17, url: 'u' },
        { type: 'bold', offset: 27, length: 36 },
      ],
    };
    const novo = '🏷 2.10\n🔗 Abrir na Stake\n\n🎯 Recomendação de aposta: R$ 120,50';
    const r = remapEntities(old, novo);
    expect(slice({ text: novo, entities: r })).toEqual(['🔗 Abrir na Stake', '🎯 Recomendação de aposta: R$ 120,50']);
  });

  it('nome do site com terminação composta', () => {
    expect(siteName('https://stake.bet.br/x')).toBe('Stake');
    expect(siteName('https://cloudbet.cloud/x')).toBe('Cloudbet');
  });
});
import {
  extractGameFromText, extractHouseFromText, extractLimitFromText, extractMarketFromText,
  extractOddFromText, extractPercent, extractSportFromText, isAvisoMessage, parseBetLocal,
} from './tip-extractors.util';

const stake = [
  '🏠 Stake.com',
  '🆚 Real Oviedo CF x RC Celta Fortuna',
  '⚽ Futebol',
  '📌 Real Oviedo CF -2.5 - Cantos handicap',
  '🏷 1.95',
  '🚦 Limite da aposta: US$??,00',
  '🛑 1,13%',
  '💰 US$20,39 (R$113,00)',
  '🆓 Não',
  '🔮',
  '👨‍💼 ADM: Julio Bucci',
  '📆 30/11/2026 16h30',
  '🏆',
  '',
  'https://stake.com/pt/sports/x',
  '',
  'Odd justa: 1.870',
  '',
  '📊 Odd mudou? Clique AQUI e calcule quanto vale.',
].join('\n');

describe('compactTipText', () => {
  it('link no meio da linha cobre só o "🔗 Abrir na …"', () => {
    const text = [
      'SOBRECARGA',
      '',
      'Cloudbet',
      'OKC Thunder x BKN Nets',
      'Basquete',
      'Aday Mara mais de 1.5 - Total de bloqueios',
      '2.60',
      '3,24%',
      '',
      'https://cloudbet.com/go/x',
      '',
      '2,69 @2,50 https://stake.com/sports/y',
      '',
      'Odd justa: 2.153',
    ].join('\n');
    const r = compactTipText(text, undefined);
    const at = (e: { offset: number; length: number }) => r.text.slice(e.offset, e.offset + e.length);
    const links = (r.entities ?? []).filter((e) => e.type === 'text_link');
    expect(r.text).toContain('\n🔗 Abrir na Stake · 🏷 2,50 · +2,69%');
    const withBank = compactTipText(text, undefined, 4000).text;
    expect(withBank).toContain('🔗 Abrir na Stake · 🏷 2,50 · +2,69% · 🎯 R$ 107,60 · 💰 R$ 161,40');
    expect(links.map(at)).toEqual(['🔗 Abrir na Cloudbet', '🔗 Abrir na Stake']);
    expect(r.text).not.toContain('Odd justa');
    expect(r.text).toContain('\n🏷 2.60 · +3,24% · justa 2.153\n');
    expect(extractOddFromText(r.text)).toBe(2.6);
    expect(extractPercent(r.text)).toBe(3.24);
  });

  it('tira o "Limite padrão cadastrado" que o grupo repete', () => {
    const t = ['🏠 99play', '🆚 A x B', '⚽ Basquete', '📌 Over', '🏷 1.50', '🚦 Limite da aposta: US$8,98 (R$50,00)', '',
      'Limite padrão cadastrado: R$50,00'].join('\n');
    expect(compactTipText(t, undefined).text).not.toContain('Limite padrão');
  });

  it('enxuga e mantém o que o Planilhar relê', () => {
    const calcOff = stake.indexOf('AQUI');
    const houseOff = stake.indexOf('Stake.com');
    const r = compactTipText(stake, [
      { type: 'text_link', offset: houseOff, length: 9, url: 'https://stake.com' },
      { type: 'text_link', offset: calcOff, length: 4, url: 'https://calc.exemplo.com.br' },
    ]);
    expect(r.text).toBe([
      '🏠 Stake',
      '🆚 Real Oviedo CF x RC Celta Fortuna',
      '⚽ Futebol',
      '📌 Real Oviedo CF -2.5 - Cantos handicap',
      '🏷 1.95 · +1,13% · justa 1.870',
      '',
      '🔗 Abrir na Stake',
    ].join('\n'));
    expect(extractHouseFromText(r.text)).toBe('Stake');
    expect(extractGameFromText(r.text)).toBe('Real Oviedo CF x RC Celta Fortuna');
    expect(extractSportFromText(r.text)).toBe('Futebol');
    expect(compactTipText(stake.replace('🏆', '🏆 UFC'), undefined).text).not.toMatch(/🏆|📆/u);
    expect(extractMarketFromText(r.text)).toBe('Real Oviedo CF -2.5 - Cantos handicap');
    expect(extractOddFromText(r.text)).toBe(1.95);
    expect(extractPercent(r.text)).toBe(1.13);
    const ents = r.entities!;
    expect(ents).toHaveLength(1);
    expect(ents[0]).toMatchObject({ type: 'text_link', url: 'https://stake.com/pt/sports/x' });
    expect(r.text.slice(ents[0].offset, ents[0].offset + ents[0].length)).toBe('🔗 Abrir na Stake');
  });

  it('mantém o limite com valor', () => {
    const t = stake.replace('US$??,00', 'US$20,00 (R$110,86)');
    const r = compactTipText(t, undefined);
    expect(r.text).toContain('🚦 Limite: R$110,86');
    expect(r.text).not.toContain('US$');
    expect(extractLimitFromText(r.text)).toBe(extractLimitFromText(t));
  });

  it('limite só em US$ fica em dólar', () => {
    const t = stake.replace('US$??,00', 'US$20,00');
    const r = compactTipText(t, undefined);
    expect(r.text).toContain('🚦 Limite: US$20,00');
    expect(extractLimitFromText(r.text)).toBeNull();
  });

  it('SOBRECARGA sem emoji vira o formato com emoji', () => {
    const t = ['SOBRECARGA', '', 'Cloudbet', 'MIL Bucks x SA Spurs', 'Basquete', 'Burries menos de 3.5', '1.84',
      'Limite da aposta: R$??,00', '4,70%', 'R$470,00', 'Não', '', 'ADM: victylty', '30/11/2026 22h00', 'NBA', '',
      'https://cloudbet.cloud/go/x', '', '1,81 stake https://stake.com/y', '', 'Odd justa: 1.589', '',
      '📊 Odd mudou? Clique AQUI e calcule quanto vale.'].join('\n');
    const r = compactTipText(t, undefined);
    expect(r.text).toBe(['SOBRECARGA', '', '🏠 Cloudbet', '🆚 MIL Bucks x SA Spurs', '⚽️ Basquete', '📌 Burries menos de 3.5',
      '🏷 1.84 · +4,70% · justa 1.589', '', '🔗 Abrir na Cloudbet', '', '1,81 stake 🔗 Abrir na Stake'].join('\n'));
    for (const f of [extractHouseFromText, extractGameFromText, extractSportFromText, extractMarketFromText, extractOddFromText, extractPercent])
      expect(f(r.text)).toEqual(f(t));
    expect(isAvisoMessage(r.text)).toBe(true);
    // Cabeçalho sempre em negrito, mesmo quando o canal não manda.
    const bold = (r.entities ?? []).filter((e) => e.type === 'bold');
    expect(bold.map((e) => r.text.slice(e.offset, e.offset + e.length))).toEqual(['SOBRECARGA']);
  });

  it('SOBRECARGA: links do canal andam junto e o negrito não duplica', () => {
    const t = ['SOBRECARGA', '', 'Stake.com', 'A x B', 'Vôlei', 'Over', '6.59', '0,52%', '12/12/2026 18h30', 'LigaPro', '',
      'https://stake.com/x', '', '🧬 CLONES DA Stake'].join('\n');
    const clones = t.indexOf('🧬');
    const r = compactTipText(t, [
      { type: 'bold', offset: 0, length: 10 },
      { type: 'text_link', offset: clones, length: '🧬 CLONES DA Stake'.length, url: 'https://clones' },
    ]);
    expect(r.text).toBe(['SOBRECARGA', '', '🏠 Stake', '🆚 A x B', '⚽️ Vôlei', '📌 Over', '🏷 6.59 · +0,52%', '',
      '🔗 Abrir na Stake', '', '🧬 CLONES DA Stake'].join('\n'));
    const at = (e: { offset: number; length: number }) => r.text.slice(e.offset, e.offset + e.length);
    expect((r.entities ?? []).map(at)).toEqual(['SOBRECARGA', '🔗 Abrir na Stake', '🧬 CLONES DA Stake']);
    expect(parseBetLocal(r.text)).toEqual({ game: 'A x B', sport: 'Vôlei', market: 'Over', odd: 6.59 });
  });

  it('tip com emoji e nota "Sobrecarga:" no corpo é enxugada como as outras', () => {
    const t = ['🏠 99play', '🆚 Washington Wizards x Charlotte Hornets', '⚽️ Basquete', '📌 Hornets menos de 107,5',
      '🏷 2.15', '🚦 Limite da aposta: US$174,02 (R$999,00)', '🛑 1,41%', '💰 US$14,63 (R$84,00)', '🆓 Não',
      '👨‍💻 ADM: FishBot', '📆 12/12/2026 21h10', '🏆 NBA', '', 'https://99play.me/sports?x', '',
      'Sobrecarga: esta aposta já tem 0,57%; a regra agora é 1,41%. Esta aporta 0,84%.',
      '• 0,57% · 99play @2.10 · 12/12 12h29', '', 'Odd justa: 2.019', '',
      '📊 Odd mudou? Clique AQUI e calcule quanto vale.'].join('\n');
    expect(compactTipText(t, undefined).text).toBe(['🏠 99play', '🆚 Washington Wizards x Charlotte Hornets',
      '⚽️ Basquete', '📌 Hornets menos de 107,5', '🏷 2.15 · +1,41% · justa 2.019', '🚦 Limite: R$999,00', '',
      '🔗 Abrir na 99play', '', '⚠️ Sobrecarga · já saiu 0,57% (1x) · total 1,41% · esta +0,84%'].join('\n'));
  });

  it('linha da sobrecarga com o que o usuário tem', () => {
    const t = ['🏠 99play', '🆚 A x B', '⚽️ Basquete', '📌 Over', '🏷 2.15', '🛑 1,41%', '',
      'Sobrecarga: esta aposta já tem 0,57%; a regra agora é 1,41%. Esta aporta 0,84%.',
      '• 0,57% · 99play @2.10 · 12/12 12h29', '', 'Odd justa: 2.019'].join('\n');
    const r = compactTipText(t, undefined, 10000, () => '⚠️ minha linha');
    expect(r.text.split('\n').slice(-1)).toEqual(['⚠️ minha linha']);
    expect(r.text).not.toContain('•');
  });

  it('AVISO de comunicado (sem odd) não ganha emoji', () => {
    const t = ['AVISO', '', 'Retomando duplas', 'Linha dois', 'Linha três', 'Linha quatro', 'Linha cinco'].join('\n');
    expect(compactTipText(t, undefined).text).not.toMatch(/🏠|🆚|🏷/u);
  });
});
