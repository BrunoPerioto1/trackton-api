import { montaPernas, SettlementLeg } from './legs';
import { ResultIdEnum } from '../bet/dto/result-id.enum';
import { compare, ESCOPO_PT, handicap, unknown, validCount, validScore } from './market-evaluators';
import { normalize, teamPick } from './market-parser';
import { LIMITE_DO_CANAL } from './market-conditions';
import { Condition, Decided, Evaluation, EvaluationContext, FinalScore, ParseResult, Reason, Scope, Teams } from './settlement.types';

// Basquete. Regras das casas, decididas em 2026-12-08:
// - vencedor, total, handicap e props de jogador contam a prorrogação, mesmo
//   sem "(c/ prorrog.)" no texto: é o padrão do basquete. O placar principal
//   gravado pelo coletor já é o do jogo inteiro (scoreScope FULL_GAME), e as
//   estatísticas de jogador também (soma dos pontos = placar com prorrogação);
// - "Resultado final" é 1X2 do tempo regulamentar. Com palpite num time, só
//   fica indefinido quando o regulamentar empatou: é o único caso em que essa
//   leitura e a de "vencedor com prorrogação" dão resultados diferentes;
// - "1º tempo"/"2º tempo" é metade do jogo (Q1+Q2 na NBA; o NCAA já joga em 2
//   tempos). Quarto não é lido. Prop de jogador por tempo não existe no dado.
const fail = (reason: Reason, detail: string): ParseResult => ({ ok: false, reason, detail });
export const BASQUETE = ['basquete', 'basketball', 'basquetebol'];
export const isBasketball = (sport: string | null | undefined) => BASQUETE.includes(normalize(sport ?? ''));

const NUM = '(\\d+(?:[.,]\\d+)?)';
const num = (s: string) => Number(s.replace(',', '.'));
const linhaOk = (n: number) => Number.isFinite(n) && n >= 0 && n <= 400 && (n * 4) % 1 === 0;

// Métricas do coletor (BASKETBALL_PLAYER_KEYS): points, rebounds, assists, threes, steals, blocks.
const PALAVRA: Record<string, string> = {
  pontos: 'points', pts: 'points', rebotes: 'rebounds', reb: 'rebounds', rebs: 'rebounds',
  assistencias: 'assists', ast: 'assists', asts: 'assists', assist: 'assists',
  roubos: 'steals', bloqueios: 'blocks', bloq: 'blocks', tocos: 'blocks',
};
const METRICA_PT: Record<string, string> = {
  points: 'pontos', rebounds: 'rebotes', assists: 'assistências', threes: 'cestas de 3', steals: 'roubos de bola', blocks: 'tocos',
};
// Sem dado no coletor: só servem pra achar o preço. Na liquidação saem como
// estatística indisponível.
const SO_PRECO: Record<string, string> = {
  turnovers: 'turnovers',
  'tentativas de arremessos de 3 pontos': 'threesAttempted',
  'tentativas de arremessos de 2 pontos': 'twosAttempted',
  'arremessos de 2 pontos convertidos': 'twosMade',
  'arremessos de campo convertidos': 'fieldGoalsMade',
  'lances livres convertidos': 'freeThrowsMade',
  'tentativas de lances livres': 'freeThrowsAttempted',
};
// Rótulo do canal -> métricas somadas. Combos ("pontos + rebotes + assistências",
// "pontos, rebotes e assistências") são lidos pela lista de palavras.
function metricas(label: string): string[] | null {
  const l = label.replace(/^total de /, '').replace(/ do jogador$/, '').replace(/\./g, '').trim();
  if (/^(?:pra|p\+r\+a)$/.test(l)) return ['points', 'rebounds', 'assists'];
  if (/^(?:3 pontos|cestas de 3(?: pontos)?|(?:arremessos|cestas) de 3(?: pontos)?(?: convertid[oa]s)?|3 pontos (?:conseguidos|convertidos|marcados)|3 ?pt(?:s)?(?: conseguidos| convertidos| marcados)?|triplos|bolas de 3)$/.test(l)) return ['threes'];
  if (/^(?:roubos de bola|roubadas de bola|roubos|roubadas|steals)$/.test(l)) return ['steals'];
  if (/^(?:tocos|bloqueios|blocks|tocos do jogador)$/.test(l)) return ['blocks'];
  if (SO_PRECO[l]) return [SO_PRECO[l]];
  // O hífen também soma: "Pts-Reb", "Reb.-Ast" (Betaro).
  const partes = l.split(/\s*(?:\+|,|-|\be\b)\s*/).filter(Boolean);
  if (!partes.length || partes.some(p => !PALAVRA[p])) return null;
  const ms = partes.map(p => PALAVRA[p]);
  return new Set(ms).size === ms.length ? ms : null;
}

// Escopo e sufixos do rótulo. Devolve null quando há escopo que não lemos (quarto).
function limpa(text: string): { text: string; scope: Scope; comProrrogacao: boolean } | null {
  let t = text;
  if (/\b[1-4]o quarto\b|\bquarto\b/.test(t)) return null;
  const primeiro = /(?:\s*-\s*|\s+)?\b(?:1o tempo|primeiro tempo|1a metade|1o t)\b/, segundo = /(?:\s*-\s*|\s+)?\b(?:2o tempo|segundo tempo|2a metade|2o t)\b/;
  const scope: Scope = primeiro.test(t) ? 'FIRST_HALF' : segundo.test(t) ? 'SECOND_HALF' : 'FULL_GAME';
  t = t.replace(primeiro, '').replace(segundo, '');
  const comProrrogacao = /\((?:c\/ prorrog\.?|com prorrogacao|incluindo prorrogacao|inclui prorrogacao)\)|incluindo prorrogacao/.test(t);
  t = t.replace(/\s*\((?:c\/ prorrog\.?|com prorrogacao|incluindo prorrogacao|inclui prorrogacao|sem empate)\)/g, '')
    .replace(/\s+(?:incluindo prorrogacao|sem empate)\b/g, '')
    .replace(/\s+(?:do jogo|da partida)(?=\s*$|\s*-)/g, '')
    .replace(/\s+/g, ' ').trim();
  return { text: t, scope, comProrrogacao };
}

const SEL_LINHA = new RegExp(`^(?:(.+?)\\s+)?(mais|menos|acima|abaixo|over|under)\\s*(?:de\\s*)?${NUM}$`);
const SEL_PLUS = new RegExp(`^(.+?)\\s+(\\d+)\\+$`);
// "Tristan Da Silva +1.5 - Cestas de 3": sinal de mais com linha quebrada = mais de.
const SEL_SINAL = new RegExp(`^(.+?)\\s+\\+${NUM}$`);

const COM_LINHA = '(?:mais|menos|acima|abaixo|over|under)\\s+(?:de\\s+)?\\d';
const SIGLA_DO_TIME = new RegExp(`\\s+\\([a-z]{2,4}\\)(?=\\s+(?:[-–—]\\s|${COM_LINHA}))`, 'g');
const NOME_REPETIDO = new RegExp(`^(.+?)\\s+[-–—]\\s+\\1(?=\\s+(?:[-–—]\\s+)?${COM_LINHA})`);
const TOTAL_DO_TIME = new RegExp(`^((?:mais|menos) (?:de )?${NUM})\\s+[-–—]\\s+(.+?)\\s+(pontos totais|total de pontos|total(?: [12]o tempo)?)((?:\\s*\\([^)]*\\))?)$`);
const METRICA_COLADA = new RegExp(`^(.+?)\\s+[-–—]\\s+((?:mais|menos) (?:de )?${NUM})\\s+([a-z0-9](?:(?!\\s[-–—]\\s).)*)$`);

// Como a casa imprime no bilhete: "Moussa Diabate — Moussa Diabate (CHA) mais
// 9,5 - Reb.-Ast" (nome repetido e sigla do time) e "LeBron James - Mais de 0,5
// 3 pontos conseguidos" (a estatística colada na linha).
function formaDoBilhete(text: string, teams: Teams): string {
  const t = text
    // O nome do mercado na casa: "Pontos Mais de/Menos de", "Pontos - Rebotes- Assistências".
    .replace(/\s+mais de\/menos de\b/, '')
    .replace(/\bpontos\s*-\s*rebotes\s*-\s*assistencias\b/, 'pts-reb-ast')
    // "Mais de 108,5 - 1º tempo - total": o tempo na frente do rótulo.
    .replace(/(\s[-–—]\s+)([12]o tempo)\s+[-–—]\s+(.+)$/, '$1$3 $2')
    .replace(SIGLA_DO_TIME, '').replace(NOME_REPETIDO, '$1');
  // "Menos de 116,5 - Denver Nuggets Pontos Totais" (Betaro e Br365).
  const total = TOTAL_DO_TIME.exec(t);
  if (total && teamPick(total[3], teams)) return `${total[3]} ${total[1]} - ${total[4]}${total[5]}`;
  const colada = METRICA_COLADA.exec(t);
  // Time não: "Atlanta Hawks - Mais de 3 pontos" pode ser a margem de vitória.
  // Time só com "pontos totais" ou linha alta demais pra ser margem.
  const time = colada && teamPick(colada[1], teams);
  if (time && (/^(?:pontos totais|total de pontos)\b/.test(colada[4]) || (/^pontos\b/.test(colada[4]) && num(colada[3]) >= 40)))
    return `${colada[1]} ${colada[2]} - ${colada[4]}`;
  return colada && !time ? `${colada[1]} ${colada[2]} - ${colada[4]}` : t;
}

function perna(original: string, teams: Teams): Condition | null {
  // "Franz Wagner · Mais de 4,5 (Assistências)" -> "franz wagner mais de 4,5 - assistencias"
  const text = formaDoBilhete(original, teams).replace(/^(.+?)\s+·\s+((?:mais|menos) de [\d.,]+)\s+\((.+)\)$/, '$1 $2 - $3')
    // "Portland x New Orleans: Moneyline - Portland": prefixo do confronto.
    .replace(/^[^:]+?\sx\s[^:]+?:\s+/, '')
    .replace(/\(incl\.? prorrogacao\)/g, '(incluindo prorrogacao)')
    // "LA Clippers Pontos Totais (incluindo Prorrogação) - Mais de 111,5".
    .replace(/^(.+?)\s+(pontos totais|total de pontos)((?:\s*\([^)]*\))?)\s+-\s+((?:mais|menos) de [\d.,]+)$/, '$1 $4 - $2$3')
    // "Jaquez Jr, Jaime menos de 3.5": sobrenome primeiro, como na súmula.
    .replace(/^([a-z][a-z .'-]*?),\s*([a-z][a-z'-]*)(\s+(?:mais|menos) de )/, '$2 $1$3')
    // "San Antonio Spurs vence - Resultado final".
    .replace(/^(.+?)\s+vence(?=\s+-\s+(?:resultado|vencedor))/, '$1');
  const partes = text.split(/\s+[-–—]\s+/);
  if (partes.length < 2) return null;
  // Rótulo é a última parte; "Vencedor (incluindo prorrogação) - NY Knicks" vem invertido.
  let selection = partes.slice(0, -1).join(' - '), label = partes[partes.length - 1];
  const invertido = (l: string) => /^(?:vencedor|resultado final|moneyline|handicap)/.test(l);
  if (!invertido(label) && invertido(selection) && partes.length === 2) [selection, label] = [label, selection];
  // "Total de pontos - 1º tempo": o escopo pode ter virado a última parte.
  if (/^(?:[12]o tempo|primeiro tempo|segundo tempo)$/.test(label) && partes.length >= 3) {
    selection = partes.slice(0, -2).join(' - '); label = `${partes[partes.length - 2]} ${label}`;
  }
  // "Pontos (incluindo Prorrogação) - Coby White mais 21,5": mercado na frente.
  const naFrente = partes.length === 2 && SEL_LINHA.exec(label)?.[1] ? limpa(selection) : null;
  if (naFrente && metricas(naFrente.text)) [selection, label] = [label, selection];
  const lim = limpa(label); if (!lim) return null;
  const { scope, comProrrogacao } = lim; label = lim.text;
  selection = selection.trim();

  if (/^(?:vencedor|vencedor da partida|vencedor do encontro|vitoria|para vencer|moneyline|money line|ml|resultado final|resultado|1x2)$/.test(label)) {
    if (/^(?:empate|x)$/.test(selection)) return scope === 'FULL_GAME' ? { normalizedMarket: 'BB_RESULTADO_1X2', scope: 'REGULATION', pick: 'DRAW' } : { normalizedMarket: 'BB_RESULTADO_1X2', scope, pick: 'DRAW' };
    const side = teamPick(selection, teams); if (!side) return null;
    if (scope !== 'FULL_GAME') return { normalizedMarket: 'BB_RESULTADO_1X2', scope, pick: side };
    // "Resultado final" sem prorrogação explícita é o 1X2 do regulamentar.
    return /^(?:resultado final|resultado|1x2)$/.test(label) && !comProrrogacao
      ? { normalizedMarket: 'BB_RESULTADO_1X2', scope: 'REGULATION', pick: side }
      : { normalizedMarket: 'BB_VENCEDOR', scope, side };
  }
  // Empate devolve = handicap 0.
  if (/^empate (?:anula|devolve)(?: a)?(?: aposta)?$/.test(label)) {
    const side = teamPick(selection, teams);
    return side ? { normalizedMarket: 'BB_HANDICAP', scope, side, line: 0 } : null;
  }
  if (/^handicap(?: de pontos)?$/.test(label)) {
    const m = new RegExp(`^(.+?)\\s*\\(?([+-]?)${NUM}\\)?$`).exec(selection);
    if (!m) return null;
    const side = teamPick(m[1], teams), line = num(m[3]) * (m[2] === '-' ? -1 : 1);
    if (!side || !linhaOk(Math.abs(line))) return null;
    return { normalizedMarket: 'BB_HANDICAP', scope, side, line };
  }
  if (/^(?:para fazer um )?duplo[- ]duplo$/.test(label)) {
    // "mais de 0,5" é o sim e "menos de 0,5" é o não. Outra linha não existe.
    const linha = SEL_LINHA.exec(selection);
    if (linha && (!linha[1] || num(linha[3]) !== 0.5)) return null;
    const sim = /^(.+?)(?:\s+(sim|nao))?$/.exec(linha ? linha[1] : selection)!;
    if (teamPick(sim[1], teams)) return null;
    const expected = linha ? /^(?:mais|acima|over)$/.test(linha[2]) : sim[2] !== 'nao';
    return scope === 'FULL_GAME' ? { normalizedMarket: 'BB_DUPLO_DUPLO', scope, participant: sim[1], expected } : null;
  }

  const sinal = SEL_SINAL.exec(selection);
  if (sinal && Number.isInteger(num(sinal[2]))) return null; // "+2" pode ser 2+ ou mais de 2
  if (sinal) selection = `${sinal[1]} mais de ${sinal[2]}`;
  const ml = SEL_LINHA.exec(selection), plus = SEL_PLUS.exec(selection);
  if (!ml && !plus) return null;
  const sujeito = (ml ? ml[1] : plus![1])?.trim() ?? '';
  const line = ml ? num(ml[3]) : Number(plus![2]);
  const operator = plus ? 'AT_LEAST' as const : /^(?:mais|acima|over)$/.test(ml![2]) ? 'OVER' as const : 'UNDER' as const;
  if (!linhaOk(line)) return null;
  const totalDePontos = /^(?:total de pontos|pontos totais|total|pontos|total de pontos do time|total de pontos da equipe|total do time|pontos do time)$/.test(label);
  if (totalDePontos && !sujeito) return /do time|da equipe/.test(label) ? null : { normalizedMarket: 'BB_TOTAL_PONTOS', scope, operator, line };
  const side = sujeito ? teamPick(sujeito, teams) : null;
  if (side) return totalDePontos ? { normalizedMarket: 'BB_TIME_TOTAL_PONTOS', scope, side, operator, line } : null;
  if (/do time|da equipe/.test(label) || !sujeito || scope !== 'FULL_GAME') return null;
  const ms = metricas(label); if (!ms) return null;
  // Nome de jogador: letras, ponto, apóstrofo e hífen ("De'Andre Hunter", "Derrick Jones Jr.").
  if (!/^[a-z][a-z .'-]*$/.test(sujeito) || /\b(?:e|ou|sim|nao|mais|menos)\b/.test(sujeito)) return null;
  return { normalizedMarket: 'BB_JOGADOR', scope, participant: sujeito, metric: ms.join('+'), operator, line };
}

export function parseBasketball(market: string, teams: Teams): ParseResult {
  if ([...(market ?? '')].length === LIMITE_DO_CANAL) return fail('MERCADO_TRUNCADO', `texto no limite de ${LIMITE_DO_CANAL} caracteres do canal; pode faltar perna`);
  const text = normalize(market ?? '');
  if (!text) return fail('MERCADO_NAO_RECONHECIDO', 'mercado vazio');
  const pernas = text.split(/\s+\/\s+/);
  const conditions = pernas.map(p => perna(p, teams));
  if (conditions.every((c): c is Condition => !!c)) return { ok: true, conditions };
  // Formato "Seleção / Seleção - Rótulo / Rótulo" não aparece no basquete: não tenta.
  return fail('MERCADO_NAO_RECONHECIDO', `mercado de basquete não reconhecido: "${market}"`);
}

// Pernas completas antes do corte do canal, pra perder a múltipla cedo (mesma regra do futebol).
function pernasAntesDoCorte(market: string, teams: Teams): Condition[] {
  return normalize(market).split(/\s+\/\s+/).slice(0, -1).map(p => perna(p, teams)).filter((c): c is Condition => !!c);
}

const result = (s: FinalScore) => (s.home === s.away ? 'DRAW' : s.home > s.away ? 'HOME' : 'AWAY');
const decided = (won: boolean, text: string): Decided => ({ outcome: won ? 'WON' : 'LOST', text });
const chave = (s: string) => normalize(s).replace(/['’`.]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\b(?:jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();

function placar(scope: Scope, ctx: EvaluationContext): FinalScore | null {
  if (scope === 'FULL_GAME') return ctx.scoreScope === 'FULL_GAME' && validScore(ctx.score) ? ctx.score : null;
  if (scope === 'REGULATION') return validScore(ctx.regulation) ? ctx.regulation : null;
  const p = ctx.periods?.[scope];
  return validScore(p) ? p : null;
}

// Jogador pelo nome da tip. Exato primeiro; senão, um único jogador do jogo
// cujo nome contém todas as palavras da tip ("Sabonis" -> "Domantas Sabonis",
// "Nikola Jokic" -> "Nikola Jokić"). Dois candidatos = indefinido.
export function jogador(participant: string, ctx: EvaluationContext) {
  const itens = ctx.playerStats?.items.filter(p => p.scope === 'FULL_GAME') ?? [];
  const alvo = chave(participant);
  const porId = (pred: (nome: string) => boolean) => [...new Set(itens.filter(p => pred(chave(p.name))).map(p => p.participantId))];
  let ids = porId(n => n === alvo);
  if (!ids.length) {
    const palavras = alvo.split(' ');
    ids = porId(n => palavras.every(w => n.split(' ').includes(w)));
  }
  return ids.length === 1 ? itens.filter(p => p.participantId === ids[0]) : null;
}

export function evaluateBasketball(c: Condition, ctx: EvaluationContext): Evaluation {
  const { home, away } = ctx.teams;
  if (c.normalizedMarket === 'BB_JOGADOR' || c.normalizedMarket === 'BB_DUPLO_DUPLO') {
    if (!ctx.playerStats?.complete) return unknown('estatísticas completas de jogadores indisponíveis');
    const rows = jogador(c.participant!, ctx);
    if (!rows) return unknown(`jogador "${c.participant}" não jogou, não foi achado ou é homônimo`);
    const nome = rows[0].name;
    // Fora do jogo (banco sem minuto ou lista de desfalques): a casa anula a prop.
    if (rows.every(r => r.played === false)) return { outcome: 'VOID', text: `${nome} não entrou em quadra` };
    if (rows.some(r => r.played !== true)) return unknown(`participação de ${nome} ambígua`);
    const valor = (m: string) => { const r = rows.filter(x => x.metric === m); return r.length === 1 && validCount(r[0].value) ? r[0].value : null; };
    if (c.normalizedMarket === 'BB_DUPLO_DUPLO') {
      const vals = ['points', 'rebounds', 'assists', 'steals', 'blocks'].map(valor);
      // Sem roubos/tocos no dado, só dá pra afirmar o "sim" com 2 das 3 principais.
      const dois = vals.filter(v => v !== null && v >= 10).length >= 2;
      if (!dois && vals.some(v => v === null)) return unknown('estatística do duplo-duplo indisponível');
      return {
        ...decided(dois === c.expected, `${nome}: ${vals.map((v, i) => `${v ?? '?'} ${['pts', 'reb', 'ast', 'rb', 'tocos'][i]}`).join(', ')}`),
        values: vals.flatMap((value, i) => (value === null ? [] : [{ unit: ['points', 'rebounds', 'assists', 'steals', 'blocks'][i], value }])),
      };
    }
    let total = 0;
    for (const m of c.metric!.split('+')) {
      const v = valor(m);
      if (v === null) return unknown(`${METRICA_PT[m] ?? m} de ${nome} indisponível`);
      total += v;
    }
    const rotulo = c.metric!.split('+').map(m => METRICA_PT[m] ?? m).join(' + ');
    return compare(total, c, `${nome}: ${total} ${rotulo}${ctx.overtime ? ' (com prorrogação)' : ''}`);
  }
  const s = placar(c.scope, ctx);
  const ondeTxt = c.scope === 'REGULATION' ? ' no tempo regulamentar' : ESCOPO_PT[c.scope];
  if (!s) return unknown(`placar indisponível${ondeTxt}`);
  const ot = c.scope === 'FULL_GAME' && ctx.overtime ? ' (com prorrogação)' : '';
  const text = `${home} ${s.home} x ${s.away} ${away}${ondeTxt}${ot}`;
  switch (c.normalizedMarket) {
    case 'BB_VENCEDOR':
      if (s.home === s.away) return unknown(`empate no placar final? ${text}`);
      return decided(result(s) === c.side, text);
    case 'BB_RESULTADO_1X2': {
      const r = result(s);
      // Palpite num time com regulamentar empatado: a casa pode ter liquidado
      // como "vencedor com prorrogação". Fica pra conferência.
      if (r === 'DRAW' && c.pick !== 'DRAW' && c.scope === 'REGULATION') return unknown(`regulamentar empatado (${text}); confira se a casa contou a prorrogação`, 'REGRA_NAO_SUPORTADA');
      return decided(r === c.pick, text);
    }
    case 'BB_TOTAL_PONTOS': return compare(s.home + s.away, c, `${s.home + s.away} pontos: ${text}`);
    case 'BB_TIME_TOTAL_PONTOS': {
      const v = c.side === 'HOME' ? s.home : s.away;
      return compare(v, c, `${c.side === 'HOME' ? home : away} fez ${v}: ${text}`);
    }
    case 'BB_HANDICAP': return handicap(c.side === 'HOME' ? s.home - s.away : s.away - s.home, c.line!, text);
    default: return unknown('avaliador ausente', 'MERCADO_NAO_RECONHECIDO');
  }
}

export interface BasketballSettlement { resultId: ResultIdEnum | null; reason: Reason | null; explanation: string; legs?: SettlementLeg[] }
export function settleBasketball(market: string, teams: Teams, ctx: EvaluationContext): BasketballSettlement {
  const parsed = parseBasketball(market, teams);
  if (!parsed.ok) {
    if (parsed.reason === 'MERCADO_TRUNCADO') {
      const lidas = pernasAntesDoCorte(market, teams), avaliadas = lidas.map(c => evaluateBasketball(c, ctx));
      const perdidas = avaliadas.filter(o => o.outcome === 'LOST');
      if (perdidas.length) return { resultId: ResultIdEnum.LOST, reason: null, explanation: `${perdidas.map(o => o.text).join('; ')}; texto cortado pelo canal, mas uma perna completa já perdeu`, legs: montaPernas(lidas, avaliadas, ctx) };
    }
    return { resultId: null, reason: parsed.reason, explanation: parsed.detail };
  }
  const outcomes = parsed.conditions.map(c => evaluateBasketball(c, ctx));
  const legs = montaPernas(parsed.conditions, outcomes, ctx);
  const explanation = outcomes.map(o => o.text).join('; ');
  if (outcomes.some(o => o.outcome === 'LOST')) return { resultId: ResultIdEnum.LOST, reason: null, explanation, legs };
  const missing = outcomes.find(o => o.outcome === 'UNKNOWN');
  if (missing?.outcome === 'UNKNOWN') return { resultId: null, reason: missing.reason, explanation, legs };
  const meia = outcomes.find(o => o.outcome === 'HALF_WON' || o.outcome === 'HALF_LOST');
  if (meia && outcomes.length > 1) return { resultId: null, reason: 'PERNA_ANULADA', explanation: `odd ajustada não calculada: ${explanation}`, legs };
  if (meia) return { resultId: meia.outcome === 'HALF_WON' ? ResultIdEnum.HALF_WON : ResultIdEnum.HALF_LOST, reason: null, explanation, legs };
  if (outcomes.length > 1 && outcomes.some(o => o.outcome === 'VOID')) return { resultId: null, reason: 'PERNA_ANULADA', explanation: `odd ajustada não calculada: ${explanation}`, legs };
  if (outcomes.some(o => o.outcome === 'VOID')) return { resultId: ResultIdEnum.CANCELED, reason: null, explanation, legs };
  return { resultId: ResultIdEnum.WON, reason: null, explanation, legs };
}
