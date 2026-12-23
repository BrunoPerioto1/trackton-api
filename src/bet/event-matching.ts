// Casa o texto do evento de uma aposta ("Flamengo x Palmeiras") com um jogo
// real vindo do provider, pra descobrir a data/hora de inicio. Sem IA: nome
// dos times, esporte e proximidade de data.
//
// Funcao pura, sem I/O. Quem busca os candidatos e' o SportEventRepository.
//
// O algoritmo foi calibrado contra 543 eventos reais do SofaScore (24
// competicoes): 26/26 nos casos de nome que as casas de aposta usam. Levenshtein
// e nao similaridade de sequencia porque precisa ser reimplementavel sem
// dependencia.

export interface CandidateEvent {
  externalId: string;
  provider: string;
  startAt: Date;
  sport: string;
  homeName: string;
  homeShort: string | null;
  homeCode: string | null;
  awayName: string;
  awayShort: string | null;
  awayCode: string | null;
  status?: string | null;
}

const FORA_DO_AR = new Set(['postponed', 'canceled', 'cancelled']);

// Jogo remarcado ganha outro id no provider e o antigo fica como adiado: os
// dois tem os mesmos times, e o matcher podia ligar a aposta ao adiado, que
// nunca tem placar. Adiado/cancelado so' sai quando existe outro registro do
// mesmo confronto; sozinho ele fica (a aposta ainda precisa saber do jogo).
export function semAdiadosRemarcados<T extends CandidateEvent>(rows: T[]): T[] {
  const chave = (e: CandidateEvent) =>
    `${e.sport}|${e.homeName}|${e.awayName}`.toLowerCase();
  const vivos = new Set(
    rows.filter((e) => !FORA_DO_AR.has(e.status ?? '')).map(chave),
  );
  return rows.filter(
    (e) => !FORA_DO_AR.has(e.status ?? '') || !vivos.has(chave(e)),
  );
}

export interface EventMatch {
  externalId: string;
  provider: string;
  startAt: Date;
  confidence: number;
}

// Limiar deliberadamente alto: errar a data e' pior que nao ter data. Abaixo
// disso a aposta e' criada sem evento.
export const MATCH_THRESHOLD = 0.8;
// Se o segundo colocado chega perto do primeiro, os dois sao plausiveis e a
// escolha seria chute. Descarta.
export const AMBIGUITY_MARGIN = 0.03;
// Desconto do confronto com mando invertido. Maior que AMBIGUITY_MARGIN de
// proposito: o mando escrito no texto desempata sem ficar ambiguo.
export const PENALIDADE_MANDO = 0.05;
// Parecenca minima pro bonus de "token exclusivo" em scoreTeam.
export const PISO_EXCLUSIVO = 0.55;

// Sufixo de clube e preposicao que casa de aposta e provider escrevem
// diferente. "Liverpool FC" e "Liverpool" tem que colidir.
// Marca de time feminino. Sai do nome (o canal escreve "Barcelona (F)", o
// SofaScore "FC Badalona Women" ou o nome igual ao masculino, e o coletor poe
// "(F)" quando falta) e vira uma regra a parte em matchLados.
const FEMININO = /\((f|w)\)|\b(women|womens|feminino|feminina|fem|ladies|kadin|kadın)\b|\s(f|w)$/i;
const FEMININO_TOKENS = ['f', 'w', 'women', 'womens', 'feminino', 'feminina', 'fem', 'ladies', 'kadin'];

// Time de base/reserva: "Bayern U19 x Slavia U19" joga a Youth League no mesmo
// dia do principal, e sem esta regra os dois empatam e nada casa.
const BASE = /\b(u|sub)[- ]?\d{2}\b|\bii\b|\bjong\b|\breserves?\b|\s(b|2)$/i;

export function isBase(nome: string | null | undefined): boolean {
  return BASE.test((nome ?? '').replace(FEMININO, '').trim());
}

export function isFeminino(nome: string | null | undefined): boolean {
  return FEMININO.test((nome ?? '').trim());
}

const NOISE_TOKENS = new Set([
  ...FEMININO_TOKENS,
  'fc',
  'cf',
  'sc',
  'ac',
  'afc',
  'cd',
  'sk',
  'ca',
  'cr',
  'clube',
  'club',
  'de',
  'do',
  'da',
  'the',
  'regatas',
  'futebol',
  'esporte',
  'esportivo',
]);

// A extracao escreve o esporte em portugues ("Futebol", "Basquete") e o
// provider grava em ingles ("Football", "Basketball"). Com mais de um esporte
// no cache, filtrar importa: sem isso "Atlanta Hawks" poderia disputar pontos
// com "Atlanta United". Esporte que nao esta no mapa (multipla de esportes
// diferentes vem como "Varios") nao filtra nada — perder recall aqui e' pior
// que o risco, porque os dois lados ainda precisam casar.
const SPORTS: Record<string, string> = {
  futebol: 'football',
  football: 'football',
  soccer: 'football',
  basquete: 'basketball',
  basquetebol: 'basketball',
  basketball: 'basketball',
  nba: 'basketball',
  'futebol americano': 'american football',
  'american football': 'american football',
  nfl: 'american football',
  // A agenda por pais (COLETA=agenda no coletor) traz estes. Sem o mapa, tip de
  // volei "Galatasaray x Panathinaikos" procuraria no futebol e no basquete
  // tambem, onde os mesmos clubes jogam.
  volei: 'volleyball',
  voleibol: 'volleyball',
  volleyball: 'volleyball',
  // O SofaScore grava hoquei no gelo como "Hockey".
  hoquei: 'hockey',
  'hoquei no gelo': 'hockey',
  'hoquei sobre o gelo': 'hockey',
  hockey: 'hockey',
  'ice hockey': 'hockey',
  nhl: 'hockey',
  // E-sports: o banco ja tem jogos com sport "E-sports" (ligas do scanner).
  'e-sports': 'esports',
  esports: 'esports',
  'counter-strike': 'esports',
  'dota 2': 'esports',
  valorant: 'esports',
  handebol: 'handball',
  andebol: 'handball',
  handball: 'handball',
  tenis: 'tennis',
  tennis: 'tennis',
  // O SofaScore junta as lutas (UFC, PFL, ONE e parte do boxe) em "Mixed
  // Martial Arts".
  mma: 'mma',
  ufc: 'mma',
  'mixed martial arts': 'mma',
  boxe: 'mma',
  boxing: 'mma',
  'counter strike': 'esports',
  cs2: 'esports',
  'league of legends': 'esports',
  lol: 'esports',
};

// Nome canonico do esporte do provider: "E-sports" e "Mixed Martial Arts" tem
// que virar o mesmo rotulo que a aposta, senao nenhum jogo passa no filtro.
const esporteDoProvider = (sport: string) =>
  SPORTS[normalizeSport(sport)] ?? normalizeSport(sport);

export function normalizeSport(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

// Nome em portugues de clube estrangeiro. O provider nao tem traducao pt (o
// SofaScore so traduz pra ar/ru/hi/bn), entao essa lista e' manual. Cresce sob
// demanda, quando aparecer aposta que nao casou.
const ALIASES: Record<string, string> = {
  // As chaves ja estao na forma normalizada (sem acento, sem preposicao) —
  // o alias e' consultado DEPOIS da limpeza de tokens.
  'inter milao': 'inter',
  internazionale: 'inter',
  'bayern munique': 'bayern munchen',
  napoles: 'napoli',
  florentina: 'fiorentina',
  sevilha: 'sevilla',
  colonia: 'koln',
  'juventus turim': 'juventus',
  'atletico madri': 'atletico madrid',
  // Canal escreve "B. Monchengladbach"; SofaScore grava "Borussia M'gladbach".
  // (o nome por extenso ja esta mais abaixo, na lista da planilha)
  'b monchengladbach': 'borussia m gladbach',
  monchengladbach: 'borussia m gladbach',
  gladbach: 'borussia m gladbach',
  'manchester utd': 'manchester united',
  'psv eindhoven': 'psv',
  // Dinamarca: a casa escreve o nome em ingles, o provider em danes.
  copenhagen: 'kobenhavn',
  copenhague: 'kobenhavn',
  // Espanha: a casa usa a cidade, o provider o nome oficial.
  'racing santander': 'real racing',
  // Brasil: a casa abrevia o estado, o provider escreve por extenso.
  'atletico mg': 'atletico mineiro',
  // "Operario Ferroviario EC" — a casa corta o comeco e sobra so o sufixo. Nao
  // colide com a Ferroviaria de Araraquara, que normaliza "ferroviaria".
  ferroviario: 'operario pr',
  // Franca: a casa usa o nome em portugues/curto, o provider o nome completo.
  marselha: 'olympique marseille',
  lyon: 'olympique lyonnais',
  marseille: 'olympique marseille',
  'athletic bilbao': 'athletic',
  // Alemanha: a casa escreve em portugues/ingles, o provider em alemao.
  nuremberg: 'nurnberg',
  nuremberga: 'nurnberg',
  hamburgo: 'hamburger sv',
  hamburg: 'hamburger sv',
  'america mg': 'america mineiro',
  // Da planilha de apelidos do grupo (2026-09-16): nomes que nao casavam com
  // o time do provider nem por contencao nem por similaridade.
  estrasburgo: 'strasbourg',
  'aek atenas': 'aek athens',
  'borussia monchengladbach': 'borussia m gladbach',
  'deportivo la coruna': 'deportivo a coruna',
  'olympique lyon': 'olympique lyonnais',
  atleti: 'atletico madrid',
  'atl madrid': 'atletico madrid',
  'a madrid': 'atletico madrid',
  'atletico bilbao': 'athletic',
  'sporting lisboa': 'sporting cp',
  'sporting lisbon': 'sporting cp',
  'inter milan': 'inter',
  'dyn kiev': 'dynamo kyiv',
  'dynamo kiev': 'dynamo kyiv',
  'deportivo toluca': 'toluca',
  'man united': 'manchester united',
  'man city': 'manchester city',
  // Tres Botafogos disputam o mesmo texto: sem o estado explicito a margem de
  // desempate derruba os tres, e a aposta fica sem evento.
  'botafogo rj': 'botafogo',
  // NFL: a casa abrevia a cidade, e a sigla nao lembra o nome inteiro.
  'kc chiefs': 'kansas city chiefs',
  'phi eagles': 'philadelphia eagles',
  'den broncos': 'denver broncos',
  'la chargers': 'los angeles chargers',
  'la rams': 'los angeles rams',
  'sf 49ers': 'san francisco 49ers',
  // Selecoes: a casa escreve em portugues e o provider em ingles — nao ha
  // similaridade nem contencao que resolva "Alemanha" contra "Germany". Cada
  // nome do lado direito foi conferido contra a busca do provider em
  // 2026-09-15; os que ja coincidem (Peru, Chile, Senegal, Mexico) ficam fora,
  // e "Brasil" tambem: colide com o Clube de Regatas Brasil.
  alemanha: 'germany',
  espanha: 'spain',
  inglaterra: 'england',
  escocia: 'scotland',
  gales: 'wales',
  irlanda: 'ireland',
  franca: 'france',
  italia: 'italy',
  holanda: 'netherlands',
  'paises baixos': 'netherlands',
  belgica: 'belgium',
  suica: 'switzerland',
  suecia: 'sweden',
  noruega: 'norway',
  dinamarca: 'denmark',
  finlandia: 'finland',
  islandia: 'iceland',
  polonia: 'poland',
  croacia: 'croatia',
  servia: 'serbia',
  grecia: 'greece',
  hungria: 'hungary',
  turquia: 'turkiye',
  ucrania: 'ukraine',
  romenia: 'romania',
  'republica tcheca': 'czechia',
  eslovaquia: 'slovakia',
  eslovenia: 'slovenia',
  marrocos: 'morocco',
  argelia: 'algeria',
  egito: 'egypt',
  camaroes: 'cameroon',
  gana: 'ghana',
  // O apostrofo cai na limpeza, entao a forma canonica tem espaco.
  'costa marfim': 'cote d ivoire',
  'africa sul': 'south africa',
  japao: 'japan',
  uzbequistao: 'uzbekistan',
  jordania: 'jordan',
  tailandia: 'thailand',
  eua: 'usa',
  'coreia sul': 'south korea',
  ira: 'iran',
  catar: 'qatar',
  'arabia saudita': 'saudi arabia',
  'estados unidos': 'usa',
  uruguai: 'uruguay',
  paraguai: 'paraguay',
  equador: 'ecuador',
  'nova zelandia': 'new zealand',
  // Tips de 12 a 17/12/2026 que nao casaram, cada par conferido pelo adversario
  // e pela data do jogo.
  cologne: 'koln',
  'olimpia milano': 'ea7 emporio armani milano',
  'ginasio olhanense': 'ginasio pates manna',
  'novy urengoy': 'fakel yamal novyi urengoy',
  'vk uralochka': 'uralochka ntmk',
  'ks arka tempo chelm': 'inpost chks chelm',
};

// Time feminino com nome proprio no provider. So' vale no jogo feminino (ver
// matchLados); a chave ja' vem com o apelido de cima aplicado.
const ALIASES_FEMININO: Record<string, string> = {
  'olympique lyonnais': 'ol lyonnes',
};

// Cidade sozinha que tambem e' outro time: "Bilbao" e' o Athletic no futebol e
// o Bilbao Basket no basquete. Aqui o nome escrito continua valendo e o apelido
// entra como segunda leitura; a pontuacao escolhe a que tem jogo.
const ALIASES_ALTERNATIVOS: Record<string, string> = {
  bilbao: 'athletic',
};

function leituras(nome: string): string[] {
  const outra = ALIASES_ALTERNATIVOS[normalizeTeamName(nome)];
  return outra ? [nome, outra] : [nome];
}

// NFD so separa acento de letra base. Estas sao letras proprias do alfabeto —
// nao decompoem, e a limpeza de `[^a-z0-9 ]` as apagaria, partindo o nome em
// dois tokens ("Kobenhavn" virava "k benhavn" e nao casava com nada).
const LETRAS_ESTRANGEIRAS: Record<string, string> = {
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  ð: 'd',
  đ: 'd',
  þ: 'th',
  ł: 'l',
  ı: 'i',
  ə: 'a',
};

export function normalizeTeamName(value: string): string {
  const semAcento = value
    .toLowerCase()
    .replace(/[øæœßðđþłıə]/g, (c) => LETRAS_ESTRANGEIRAS[c])
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  const tokens = semAcento
    .replace(/[-.]/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((token) => token && !NOISE_TOKENS.has(token));
  const normalizado = tokens.join(' ');
  return ALIASES[normalizado] ?? normalizado;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length || !b.length) return a.length || b.length;
  let anterior = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    for (let j = 1; j <= b.length; j++) {
      atual[j] = Math.min(
        anterior[j] + 1,
        atual[j - 1] + 1,
        anterior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    anterior = atual;
  }
  return anterior[b.length];
}

export function similarity(a: string, b: string): number {
  const maior = Math.max(a.length, b.length);
  return maior === 0 ? 1 : 1 - levenshtein(a, b) / maior;
}

// "Flamengo x Palmeiras", "Real Madrid vs Barcelona", "A versus B".
const SEPARATOR = /\s+(?:x|vs\.?|versus)\s+/i;

export interface Lados {
  home: string;
  away: string;
}

// O canal escreve o confronto com " x " no meio, mas troca por " x " tambem o
// hifen de dentro do nome do time: "Athletico-PR" chega como "Athletico x PR",
// "Paris St-Germain" como "Paris St x Germain". Ai o texto tem tres pedacos e
// nao da pra saber pelo texto onde e' a divisao de verdade — o hifen tanto
// pode estar no time da casa quanto no de fora.
//
// Em vez de chutar, devolve TODAS as divisoes possiveis e deixa a pontuacao
// escolher: quem casa dos dois lados vence. Teto de pedacos porque acima disso
// o texto nao e' um confronto, e' outra coisa (lista, multipla sem separador).
const MAX_PEDACOS = 4;

export function splitCandidatos(texto: string): Lados[] {
  const partes = texto
    .split(SEPARATOR)
    .map((parte) => parte.trim())
    .filter(Boolean);
  if (partes.length < 2 || partes.length > MAX_PEDACOS) return [];
  const opcoes: Lados[] = [];
  for (let corte = 1; corte < partes.length; corte++) {
    // Junta com espaco porque e' assim que normalizeTeamName deixaria o nome
    // com hifen de qualquer jeito ("athletico pr").
    opcoes.push({
      home: partes.slice(0, corte).join(' '),
      away: partes.slice(corte).join(' '),
    });
  }
  return opcoes;
}

export function splitConfronto(texto: string): Lados | null {
  return splitCandidatos(texto)[0] ?? null;
}

// Multipla de varios confrontos: o game vira "Múltipla (2 jogos)" e os
// confrontos descem pro mercado, separados por " / " — ver foldMultiEventGame
// e BET_EXTRACTION_RULES. Dois formatos chegam aqui:
//
//   "Real Madrid vs Osasuna - vitória / Barcelona vs Getafe - vitória"
//   "Barcelona x Feyenoord / Stuttgart x Viking · Barcelona e Stuttgart vencem"
//
// No segundo o normalizador anexa a selecao depois de " · ", porque a IA
// devolveu o mercado sem prefixar cada confronto. Corta nos dois separadores.
// Alem do " / " canonico, casas escrevem a multipla com virgula e "&"
// ("A x B, C x D & E x F"). Fragmento que nao e' confronto e' descartado pelo
// filtro de quem chama, entao virgula dentro de nome de time nao quebra nada.
// O " e " so separa quando ha confronto dos dois lados ("A x B e C x D"): sem
// isso "Bosnia e Herzegovina x Italia" perderia metade do nome.
export const SEPARADOR_DE_CONFRONTOS =
  /\s+\/\s+|\s+&\s+|,\s+|(?<=\s(?:x|vs\.?|versus)\s.*)\s+e\s+(?=.*\s(?:x|vs\.?|versus)\s)/i;

function fragmentos(texto: string): string[] {
  return texto
    .split(SEPARADOR_DE_CONFRONTOS)
    .map((parte) => parte.split(' · ')[0].split(' - ')[0].trim())
    .filter(Boolean);
}

export function extractConfrontos(game: string, market: string): string[] {
  const fontes = [game, market ?? ''];
  const porFragmento = (fonte: string) =>
    fragmentos(fonte).filter((fragmento) => splitConfronto(fragmento) !== null);

  // Multipla ANTES de tentar ler o texto inteiro como um confronto so. Desde
  // que o split aceita mais de dois pedacos, "A x B / C x D" tambem "divide",
  // e sem esta ordem viraria um confronto de "A" contra "B / C x D".
  for (const fonte of fontes) {
    if (!SEPARADOR_DE_CONFRONTOS.test(fonte)) continue;
    const achados = porFragmento(fonte);
    if (achados.length) return achados;
  }

  if (splitConfronto(game)) return [game];
  for (const fonte of fontes) {
    const achados = porFragmento(fonte);
    if (achados.length) return achados;
  }
  return [];
}

// Todos os apelidos que o provider ja da pro time. shortName e nameCode vem
// prontos do SofaScore ("Man City", "MCI") e sozinhos resolvem a maioria das
// variacoes que as casas escrevem.
function teamKeys(
  name: string,
  short: string | null,
  code: string | null,
): string[] {
  const chaves = [name, short, code]
    .filter((v): v is string => !!v)
    .map(normalizeTeamName)
    .filter(Boolean);
  return [...new Set(chaves)];
}

// token -> times distintos que o usam, dentro da janela coletada. Um token que
// pertence a um unico time e' identificador sozinho: a casa escreve "Operário
// Ferroviário" e o provider "Operário-PR" — nem contencao nem Levenshtein
// resolvem, mas "operario" so existe num time. Token compartilhado ("botafogo",
// "atletico", "inter") nao ganha esse peso, entao homonimo continua caindo no
// desempate normal.
type TokenIndex = Map<string, Set<string>>;

// Casar uma LISTA de textos contra o mesmo conjunto de candidatos repetia a
// filtragem por esporte e a construcao do indice a cada chamada — com algumas
// centenas de eventos isso e' a parte cara, e ela nao depende do texto. O cache
// guarda esse preparo por esporte. So vale pro mesmo array de candidatos.
export type MatchCache = Map<string, Preparo>;

export function createMatchCache(): MatchCache {
  return new Map();
}

// Pontuar TODO candidato custa Levenshtein contra cada evento da janela — com
// algumas centenas de eventos e uma lista de tips, isso trava o request. Este
// indice invertido reduz os candidatos aos que tem alguma chance antes de
// pontuar. Duas chaves por evento:
//   token  — "flamengo" acha "Flamengo RJ";
//   prefixo de 3 — "fla" acha "Flamenco", grafia errada que nao compartilha
//   token nenhum mas ainda passaria do limiar por similaridade.
// Quem nao entra por nenhuma das duas so poderia casar por Levenshtein entre
// nomes sem inicio em comum: abaixo do limiar de 0.8 na pratica.
const PREFIXO = 3;

interface Preparo {
  elegiveis: CandidateEvent[];
  index: TokenIndex;
  porChave: Map<string, Set<CandidateEvent>>;
}

function chavesDeBusca(chaves: string[]): string[] {
  const busca: string[] = [];
  for (const chave of chaves) {
    for (const token of chave.split(' ')) {
      if (!token) continue;
      busca.push(token);
      if (token.length >= PREFIXO) busca.push(token.slice(0, PREFIXO));
    }
  }
  return busca;
}

function buildPreparo(elegiveis: CandidateEvent[]): Preparo {
  const porChave = new Map<string, Set<CandidateEvent>>();
  for (const evento of elegiveis) {
    const chaves = [
      ...teamKeys(evento.homeName, evento.homeShort, evento.homeCode),
      ...teamKeys(evento.awayName, evento.awayShort, evento.awayCode),
    ];
    for (const chave of chavesDeBusca(chaves)) {
      if (!porChave.has(chave)) porChave.set(chave, new Set());
      porChave.get(chave)!.add(evento);
    }
  }
  return { elegiveis, index: buildTokenIndex(elegiveis), porChave };
}

// Uniao, nao intersecao: o evento entra se QUALQUER lado der sinal, e a
// pontuacao depois e' que exige os dois lados baterem.
function shortlist(
  home: string,
  away: string,
  preparo: Preparo,
): CandidateEvent[] {
  const lado = (nome: string) => {
    const achados = new Set<CandidateEvent>();
    for (const chave of chavesDeBusca([nome])) {
      const eventos = preparo.porChave.get(chave);
      if (eventos) for (const evento of eventos) achados.add(evento);
    }
    return achados;
  };
  const deCasa = lado(home);
  const deFora = lado(away);
  // Com a agenda por pais o cache passa de 15 mil jogos, e "Real", "United" ou
  // "San" sozinhos trazem milhares: pontuar todos custava ~25 ms por tip.
  // Evento em que os DOIS lados dao sinal vem primeiro; a uniao fica de
  // reserva pro caso de nenhum (nome muito diferente de um dos lados).
  const ambos = [...deCasa].filter((evento) => deFora.has(evento));
  if (ambos.length) return ambos;
  return [...new Set([...deCasa, ...deFora])];
}

function teamId(evento: CandidateEvent, lado: 'home' | 'away'): string {
  return normalizeTeamName(lado === 'home' ? evento.homeName : evento.awayName);
}

function buildTokenIndex(candidatos: CandidateEvent[]): TokenIndex {
  const index: TokenIndex = new Map();
  for (const evento of candidatos) {
    for (const lado of ['home', 'away'] as const) {
      const id = teamId(evento, lado);
      const chaves =
        lado === 'home'
          ? teamKeys(evento.homeName, evento.homeShort, evento.homeCode)
          : teamKeys(evento.awayName, evento.awayShort, evento.awayCode);
      for (const token of chaves.flatMap((chave) => chave.split(' '))) {
        if (!index.has(token)) index.set(token, new Set());
        index.get(token)!.add(id);
      }
    }
  }
  return index;
}

function scoreTeam(
  alvo: string,
  chaves: string[],
  id: string,
  index: TokenIndex,
): number {
  if (!alvo || !chaves.length) return 0;
  const tokensAlvo = new Set(alvo.split(' '));
  let melhor = 0;
  for (const chave of chaves) {
    if (chave === alvo) return 1;
    // Contencao nos dois sentidos: "nottingham" dentro de "nottingham forest",
    // e "athletico pr" contendo "athletico". A unicidade e' garantida pelo
    // desempate contra o segundo colocado, la fora.
    const tokensChave = new Set(chave.split(' '));
    const contido =
      [...tokensAlvo].every((t) => tokensChave.has(t)) ||
      [...tokensChave].every((t) => tokensAlvo.has(t));
    melhor = Math.max(melhor, contido ? 0.95 : similarity(alvo, chave));
  }
  // Piso: o indice exclusivo agora e' o dos jogos pre-selecionados (matchLados),
  // bem menor que o cache. Sem piso, "BC Khimki Moscow" virava "Spartak Moscow"
  // (0,50) so' por "moscow" ser unico ali. Menor caso certo medido: "O. de
  // Marseille" x "Olympique de Marseille", 0,58.
  if (melhor < 0.9 && melhor >= PISO_EXCLUSIVO) {
    const exclusivo = [...tokensAlvo].some((token) => {
      const donos = index.get(token);
      return donos?.size === 1 && donos.has(id);
    });
    if (exclusivo) melhor = Math.max(melhor, 0.9);
  }
  return melhor;
}

function scoreEvent(
  home: string,
  away: string,
  evento: CandidateEvent,
  index: TokenIndex,
): number {
  // Os dois lados precisam casar. E' o que impede "Botafogo-PB" de virar
  // "Botafogo-SP": o adversario nao bate.
  const chavesHome = teamKeys(
    evento.homeName,
    evento.homeShort,
    evento.homeCode,
  );
  const chavesAway = teamKeys(
    evento.awayName,
    evento.awayShort,
    evento.awayCode,
  );
  const idHome = teamId(evento, 'home');
  const idAway = teamId(evento, 'away');

  const direto = Math.min(
    scoreTeam(home, chavesHome, idHome, index),
    scoreTeam(away, chavesAway, idAway, index),
  );
  // A casa nem sempre respeita o mando ("Palmeiras x Gremio" pra um jogo que o
  // provider tem como Gremio x Palmeiras). A penalidade e' maior que a margem
  // de desempate, entao quando o jogo existe no mando certo ele ganha sozinho —
  // ida e volta na mesma janela continua indo pro jogo com o mando do texto.
  const invertido =
    Math.min(
      scoreTeam(home, chavesAway, idAway, index),
      scoreTeam(away, chavesHome, idHome, index),
    ) - PENALIDADE_MANDO;

  return Math.max(direto, invertido);
}

function matchConfronto(
  confronto: string,
  preparo: Preparo,
  referencia?: Referencia,
): EventMatch | null {
  const achados = splitCandidatos(confronto)
    .flatMap(({ home, away }) =>
      leituras(home).flatMap((h) =>
        leituras(away).map((a) => ({ home: h, away: a })),
      ),
    )
    .map((lados) => matchLados(lados, preparo, referencia))
    .filter((m): m is EventMatch => m !== null)
    .sort((a, b) => b.confidence - a.confidence);

  const melhor = achados[0];
  if (!melhor) return null;

  // Duas divisoes diferentes apontando pra jogos diferentes com confianca
  // parecida e' chute: nao da pra saber qual pedaco era o hifen. Mesma regra
  // do desempate entre eventos — data errada e' pior que nenhuma.
  const outro = achados.find((m) => m.externalId !== melhor.externalId);
  if (outro && melhor.confidence - outro.confidence < AMBIGUITY_MARGIN)
    return null;

  return melhor;
}

/** Quando e' o jogo, pra separar o mesmo confronto jogado em dias diferentes. */
export interface Referencia {
  /** Hora da aposta ou da tip. */
  hora: Date;
  /** Data do jogo escrita na tip (📆). Quando existe, manda. */
  jogo?: Date | null;
}

// Depois disso o jogo ja' acabou pra qualquer esporte: quem aposta agora nao
// esta' falando dele se o mesmo confronto se repete mais adiante.
const JOGO_ENCERRADO_MS = 4 * 60 * 60 * 1000;

/**
 * "📆 16/12/2026 21h10" -> a data do jogo, que o canal escreve em horario de
 * Brasilia. So' a tip em si: a citada em "RESPONDENDO A" pode ser de outro dia.
 */
export function dataDoJogoNaTip(texto: string | null | undefined): Date | null {
  const m = /📆\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2})h(\d{2})/u.exec(
    (texto ?? '').split('RESPONDENDO A')[0],
  );
  if (!m) return null;
  const data = new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00-03:00`);
  return Number.isNaN(data.getTime()) ? null : data;
}

// Os mesmos dois times jogam de novo em poucos dias: na NBA em outra cidade, com
// o mando trocado (76ers x Magic em 12/12/2026, Magic x 76ers em 14/12), ou no
// mesmo ginasio (Celtics x Wizards em 14 e 16/12). O nome nao separa um jogo do
// outro, so' a data. Deixa um jogo por dupla quando a tip traz a data; sem ela,
// tira os que ja' acabaram se houver outro por vir e deixa o mando do texto
// decidir o resto, como na ida e volta de mata-mata.
function semJogoDeOutroDia(
  eventos: CandidateEvent[],
  referencia: Referencia,
): CandidateEvent[] {
  const duplas = new Map<string, CandidateEvent[]>();
  for (const evento of eventos) {
    const chave = [evento.sport, ...[teamId(evento, 'home'), teamId(evento, 'away')].sort()].join('|');
    duplas.set(chave, [...(duplas.get(chave) ?? []), evento]);
  }
  const maisPerto = (lista: CandidateEvent[], data: Date) =>
    lista.reduce((a, b) =>
      Math.abs(b.startAt.getTime() - data.getTime()) <
      Math.abs(a.startAt.getTime() - data.getTime())
        ? b
        : a,
    );
  return [...duplas.values()].flatMap((lista) => {
    if (lista.length === 1) return lista;
    if (referencia.jogo) return [maisPerto(lista, referencia.jogo)];
    const porVir = lista.filter(
      (e) =>
        e.startAt.getTime() > referencia.hora.getTime() - JOGO_ENCERRADO_MS,
    );
    return porVir.length ? porVir : [maisPerto(lista, referencia.hora)];
  });
}

function matchLados(
  lados: Lados,
  preparo: Preparo,
  referencia?: Referencia,
): EventMatch | null {
  let home = normalizeTeamName(lados.home);
  let away = normalizeTeamName(lados.away);
  if (!home || !away) return null;

  // Jogo feminino so' casa com tip feminina e vice-versa: com a agenda por pais,
  // "Barcelona x Espanyol" existe nos dois, com o mesmo nome.
  // Mesma regra pra base/reserva (U19, Sub-20, II, B, Jong).
  const feminino = isFeminino(lados.home) || isFeminino(lados.away);
  if (feminino) {
    home = ALIASES_FEMININO[home] ?? home;
    away = ALIASES_FEMININO[away] ?? away;
  }
  const base = isBase(lados.home) || isBase(lados.away);
  const possiveis = shortlist(home, away, preparo).filter(
    (evento) =>
      (isFeminino(evento.homeName) || isFeminino(evento.awayName)) === feminino &&
      (isBase(evento.homeName) || isBase(evento.awayName)) === base,
  );
  const elegiveis = referencia
    ? semJogoDeOutroDia(possiveis, referencia)
    : possiveis;
  // "Token exclusivo" (scoreTeam) medido entre os jogos que sobraram aqui, nao
  // no cache inteiro: com a agenda por pais sempre existe outro "Slavia" ou
  // "Marseille" (Sofia, sub-17, 2a divisao), e "Slavia Prague" x "Slavia
  // Praha" deixava de casar. A pre-selecao ja exige sinal dos dois lados.
  const index = buildTokenIndex(elegiveis);
  const pontuados = elegiveis
    .map((evento) => ({
      evento,
      score: scoreEvent(home, away, evento, index),
    }))
    .sort((a, b) => b.score - a.score);

  const melhor = pontuados[0];
  if (!melhor || melhor.score < MATCH_THRESHOLD) return null;

  const empatados = pontuados.filter(
    (p) => melhor.score - p.score < AMBIGUITY_MARGIN,
  );
  // Empate entre times diferentes e' chute. Mas o MESMO confronto duas vezes na
  // janela (copa e liga, ida e volta com mando igual) nao e' ambiguidade: a
  // aposta e' do jogo mais proximo. Caso real: Atletico-MG x Santos pela
  // Sul-Americana em 16/09 e pelo Brasileirao em 11/10 derrubava os dois.
  const mesmoConfronto = empatados.every(
    (p) =>
      teamId(p.evento, 'home') === teamId(melhor.evento, 'home') &&
      teamId(p.evento, 'away') === teamId(melhor.evento, 'away'),
  );
  if (!mesmoConfronto) return null;
  const escolhido = empatados.reduce((a, b) =>
    b.evento.startAt < a.evento.startAt ? b : a,
  );

  return {
    externalId: escolhido.evento.externalId,
    provider: escolhido.evento.provider,
    startAt: escolhido.evento.startAt,
    confidence: Number(escolhido.score.toFixed(3)),
  };
}

export interface ConfrontoMatch {
  confronto: string;
  /** Ordem em extractConfrontos: e' a posicao que bet_events grava. */
  position: number;
  match: EventMatch | null;
}

/**
 * Um resultado por confronto, na ordem de extractConfrontos. Confronto sem
 * match confiavel vem com `match: null` — nunca um jogo chutado.
 *
 * E' o que a multipla de varios jogos precisa guardar pra liquidar: cada perna
 * olha o placar do proprio jogo, e perna com jogo casado ainda pode decidir
 * PERDEU mesmo que outro confronto nao tenha casado.
 *
 * `referencia` separa o mesmo confronto jogado em dias diferentes.
 */
export function matchEvents(
  game: string,
  market: string,
  candidatos: CandidateEvent[],
  sport?: string,
  cache?: MatchCache,
  referencia?: Referencia,
): ConfrontoMatch[] {
  if (!game || !candidatos.length) return [];
  const preparo = preparar(candidatos, sport, cache);
  if (!preparo) return [];
  return extractConfrontos(game, market ?? '').map((confronto, position) => ({
    confronto,
    position,
    match: matchConfronto(confronto, preparo, referencia),
  }));
}

/**
 * Retorna o evento correspondente a aposta, ou null quando nao ha confianca
 * suficiente. Nunca lanca e nunca chuta uma data.
 *
 * Multipla: casa cada confronto. Se algum nao casar, a multipla inteira fica
 * sem data — meia informacao aqui e' pior que nenhuma. A data e' a do primeiro
 * jogo (quando a aposta comeca a valer) e a confianca e' a menor das partes.
 */
export function matchEvent(
  game: string,
  market: string,
  candidatos: CandidateEvent[],
  sport?: string,
  cache?: MatchCache,
  referencia?: Referencia,
): EventMatch | null {
  const confrontos = matchEvents(game, market, candidatos, sport, cache, referencia);
  if (!confrontos.length || confrontos.some((c) => !c.match)) return null;

  const casados = confrontos
    .map((c) => c.match!)
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  return {
    ...casados[0],
    confidence: Math.min(...casados.map((m) => m.confidence)),
  };
}

function preparar(
  candidatos: CandidateEvent[],
  sport: string | undefined,
  cache: MatchCache | undefined,
): Preparo | null {
  const esporte = SPORTS[normalizeSport(sport)];
  // Chave por esporte porque e' o que muda o conjunto elegivel; '*' e' o caso
  // sem esporte reconhecido, em que todo candidato entra.
  const chave = esporte ?? '*';
  let preparo = cache?.get(chave);
  if (!preparo) {
    const elegiveis = esporte
      ? candidatos.filter((c) => esporteDoProvider(c.sport) === esporte)
      : candidatos;
    preparo = buildPreparo(elegiveis);
    cache?.set(chave, preparo);
  }
  return preparo.elegiveis.length ? preparo : null;
}

// Busca no banco so' os jogos que podem casar com estes textos, em vez da
// tabela inteira: com a agenda por pais sao ~20 mil jogos (~6 MB por leitura),
// e o Supabase Free conta o trafego de saida. Um par por confronto: o inicio
// de cada palavra (PREFIXO caracteres, como a shortlist) de cada lado, sem
// acento e com apelido aplicado. O banco traz o jogo em que um lado bate com
// um e o outro com o outro, em qualquer mando — a mesma exigencia da
// shortlist, entao nada que casaria fica de fora. Medido em 2026-12-08 com 19
// mil jogos: ~110 linhas (~33 KB) por pagina de 50 tips, casamento identico.
export type ParDeBusca = [string[], string[]];
export const PREFIXO_BUSCA = PREFIXO;

export function paresDeBusca(
  jogos: Array<{ game: string | null; market?: string | null }>,
): ParDeBusca[] {
  const termos = (nome: string) => [
    ...new Set(
      leituras(nome)
        .flatMap((leitura) => normalizeTeamName(leitura).split(' '))
        .filter((token) => token.length >= PREFIXO)
        .map((token) => token.slice(0, PREFIXO)),
    ),
  ];
  const pares = new Map<string, ParDeBusca>();
  for (const { game, market } of jogos) {
    if (!game) continue;
    for (const confronto of extractConfrontos(game, market ?? '')) {
      for (const lados of splitCandidatos(confronto)) {
        const par: ParDeBusca = [termos(lados.home), termos(lados.away)];
        if (!par[0].length && !par[1].length) continue;
        pares.set(JSON.stringify(par), par);
      }
    }
  }
  return [...pares.values()];
}

// Mesma limpeza de normalizeTeamName, em SQL: translate() troca letra a letra
// (por isso so' letras de 1 pra 1; "ß" vira "s", o que basta pra prefixo).
const SQL_LETRAS: Record<string, string> = {
  a: 'áàâãäåāăąə',
  c: 'çćč',
  d: 'ďđð',
  e: 'éèêëēėęě',
  g: 'ğ',
  i: 'íìîïīįı',
  l: 'ł',
  n: 'ńñň',
  o: 'óòôõöőø',
  r: 'ř',
  s: 'śšşß',
  t: 'ţť',
  u: 'úùûüūůű',
  y: 'ýÿ',
  z: 'źžż',
};
export const SQL_SEM_ACENTO = {
  // U+0307 no fim, sem par em 'para': translate() o apaga. E' o ponto que
  // lower('İ') deixa depois do i em algumas colacoes.
  de: Object.values(SQL_LETRAS).join('') + String.fromCharCode(0x307),
  para: Object.entries(SQL_LETRAS)
    .map(([letra, acentos]) => letra.repeat([...acentos].length))
    .join(''),
};
