import {
  TIP_BOILERPLATE_PATTERNS,
  compactTipText,
  stripBoilerplateParagraphs,
  tidyLinkEntities,
} from './tip-text.util';

type E = { type: string; offset: number; length: number; url?: string };

describe('links da tip na cópia do privado', () => {
  const text = [
    '🏠 99play',
    '🆚 Boston Celtics x Charlotte Hornets',
    '⚽ Basquete',
    '📌 Paul George mais de 19.5 - Pontos, rebotes e assistências',
    '🏷 1.50',
    '🚦 Limite da aposta: US$??,00',
    '🛑 9,71%',
    '💰 US$174,37 (R$971,00)',
    '🆓 Não',
    '👨‍💻 ADM: victylty',
    '',
    'https://99play.me/sports?shareCode=O2ZHD3YZGFQ',
    '',
    'Odd justa: 1.256',
    '',
    '📊 Odd mudou? Clique AQUI e calcule quanto vale.',
    '',
    '🧬 CLONES DA 99play',
    '',
    '🦈 PLANILHAR COM SHARK TRACK',
  ].join('\n');

  it('link deslocado do CLONES (pega o "\\n" e perde o "C") continua na cópia', () => {
    const at = text.indexOf('CLONES DA 99play');
    // Como chega do canal: um à direita, passando do fim da linha.
    const entities: E[] = [{ type: 'text_link', offset: at + 1, length: 16, url: 'https://clones.example' }];
    const s = stripBoilerplateParagraphs(text, tidyLinkEntities(text, entities), TIP_BOILERPLATE_PATTERNS);
    const c = compactTipText(s.text, s.entities);
    const links = (c.entities ?? []).map((e) => [c.text.slice(e.offset, e.offset + e.length), e.url]);
    expect(links).toContainEqual(['CLONES DA 99play', 'https://clones.example']);
    expect(links).toContainEqual(['🔗 Abrir na 99play', 'https://99play.me/sports?shareCode=O2ZHD3YZGFQ']);
  });

  it('link certo não muda', () => {
    const at = text.indexOf('CLONES DA 99play');
    const e = [{ type: 'text_link', offset: at, length: 16 }];
    expect(tidyLinkEntities(text, e)).toEqual(e);
  });
});
