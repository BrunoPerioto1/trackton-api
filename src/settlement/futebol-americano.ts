import { jogador } from './basketball';
import { LINHA, comSinal, linhaInteiraOuMeia, num, operador } from './linhas';
import { compare, ESCOPO_PT, handicap, unknown, validScore } from './market-evaluators';
import { teamPick } from './market-parser';
import { Condition, Evaluation, EvaluationContext, FinalScore, Scope, Teams } from './settlement.types';

// Futebol americano (NFL e NCAA). Mesmas regras do basquete:
// - vencedor, total, handicap e props contam a prorrogação, com ou sem
//   "(c/ prorrog.)" no texto. "Resultado final" é 1X2 do tempo regulamentar;
// - "1º tempo" é Q1+Q2. "1º quarto" sai de ctx.parts;
// - "Vencedor" e "Empate anula" com empate no placar devolvem a aposta.
// Prop de jogador: quem está na lista de cortados anula. Quem foi relacionado
// mas não registrou nada fica pra conferência, porque o dado não separa quem
// jogou sem produzir de quem nem entrou.
const METRICAS: [RegExp, string][] = [
  [/^recepcoes(?: completadas)?$/, 'receptions'],
  [/^jardas (?:recebidas|de recepcao|em recepcoes)$/, 'receivingYards'],
  [/^maior recepcao(?: \(jardas\))?$/, 'longestReception'],
  [/^(?:tentativas de corrida|corridas tentadas)$/, 'rushingAttempts'],
  [/^jardas (?:corridas|de corrida|terrestres)$/, 'rushingYards'],
  [/^maior corrida(?: \(jardas\))?$/, 'longestRush'],
  [/^(?:tentativas de (?:passe|passada)|passes tentados)$/, 'passingAttempts'],
  [/^passes (?:completos|completados|certos)$/, 'passingCompletions'],
  [/^jardas (?:passadas|de passe|de passes)$/, 'passingYards'],
  [/^maior passe(?: completo)?(?: \(jardas\))?$/, 'longestPass'],
  [/^(?:touchdowns (?:passados|de passe)|passes para touchdown)$/, 'passingTouchdowns'],
  [/^touchdowns$/, 'touchdowns'],
  [/^field (?:goals|gols)$/, 'fieldGoals'],
  // Só a soma: "tackles" sozinho pode ser só o tackle solo.
  [/^tackles (?:\+|e) assistencias$/, 'tackles'],
];
const METRICA_PT: Record<string, string> = {
  receptions: 'recepções', receivingYards: 'jardas recebidas', longestReception: 'jardas na maior recepção',
  rushingAttempts: 'tentativas de corrida', rushingYards: 'jardas corridas', longestRush: 'jardas na maior corrida',
  passingAttempts: 'tentativas de passe', passingCompletions: 'passes completos', passingYards: 'jardas passadas',
  longestPass: 'jardas no maior passe', passingTouchdowns: 'touchdowns de passe', touchdowns: 'touchdowns',
  fieldGoals: 'field goals', tackles: 'tackles + assistências',
};
const metrica = (label: string) => {
  const l = label.replace(/^total de /, '').replace(/ do jogador$/, '');
  return METRICAS.find(([r]) => r.test(l))?.[1] ?? null;
};

const PRORROGACAO = /\s*\((?:c\/ prorrog\.?|com prorrogacao|incl\.? prorrogacao|incluindo prorrogacao|inclui prorrogacao)\)|\s+incluindo prorrogacao\b/g;
const ROTULO_RESULTADO = /^(?:vencedor(?: d[ao] (?:jogo|partida|encontro))?|moneyline|money line|ml|resultado final|resultado|1x2|empate anula)$/;
const ESCOPOS: [RegExp, Scope][] = [
  [/(?:\s+-)?\s+(?:1o tempo|primeiro tempo|1a (?:metade|parte))$/, 'FIRST_HALF'],
  [/(?:\s+-)?\s+(?:2o tempo|segundo tempo|2a (?:metade|parte))$/, 'SECOND_HALF'],
];

export function pernaFutebolAmericano(original: string, teams: Teams): Condition | null {
  const comProrrogacao = /prorrog/.test(original);
  const semEmpate = /\(sem empate\)/.test(original);
  let text = original.replace(PRORROGACAO, '').replace(/\s*\((?:sem empate|1x2)\)/g, '').replace(/\s+/g, ' ').trim();
  let scope: Scope = 'FULL_GAME';
  for (const [r, s] of ESCOPOS) if (r.test(text)) { scope = s; text = text.replace(r, ''); }
  const quarto = /(?:\s+-)?\s+([1-4])o quarto$/.exec(text);
  if (quarto) { if (scope !== 'FULL_GAME') return null; text = text.slice(0, quarto.index); }
  // Escopo que sobrou no meio do texto não foi entendido: não adivinha.
  if (/\bquarto\b|\btempo\b|\bmetade\b|\bparte\b/.test(text)) return null;
  const onde = quarto ? { scope, part: Number(quarto[1]) } : { scope };
  const jogoInteiro = !quarto && scope === 'FULL_GAME';

  const partes = text.split(/\s+[-–—]\s+/);
  if (partes.length !== 2) return null;
  let [selection, label] = partes;
  // "Vencedor (incluindo prorrogação) - Denver Broncos": ordem invertida.
  if (!ROTULO_RESULTADO.test(label) && ROTULO_RESULTADO.test(selection)) [selection, label] = [label, selection];

  if (ROTULO_RESULTADO.test(label)) {
    const empate = /^(?:empate|x)$/.test(selection);
    const side = empate ? null : teamPick(selection.replace(/\s+vence$/, ''), teams);
    if (!empate && !side) return null;
    const anulaEmpate = label === 'empate anula' || semEmpate || (jogoInteiro && !/^(?:resultado|1x2)/.test(label));
    if (side && (anulaEmpate || (jogoInteiro && comProrrogacao))) return { normalizedMarket: 'AF_VENCEDOR', ...onde, side };
    if (empate && label === 'empate anula') return null;
    return { normalizedMarket: 'AF_1X2', ...onde, scope: jogoInteiro ? 'REGULATION' : scope, pick: side ?? 'DRAW' };
  }
  if (/^handicap(?: de pontos)?$/.test(label)) {
    const h = comSinal(selection);
    const side = h && teamPick(h.nome, teams);
    return h && side && linhaInteiraOuMeia(h.line) && Math.abs(h.line) <= 80 ? { normalizedMarket: 'AF_HANDICAP', ...onde, side, line: h.line } : null;
  }

  const plus = /^(.+?)\s+(\d+)\+$/.exec(selection), m = plus ? null : LINHA.exec(selection);
  if (!plus && !m) return null;
  const sujeito = (plus ? plus[1] : m![1])?.trim() ?? '';
  const line = plus ? Number(plus[2]) : num(m![3]);
  if (!linhaInteiraOuMeia(line) || line > 700) return null;
  const operator = plus ? ('AT_LEAST' as const) : operador(m![2]);
  if (/^(?:total de pontos|pontos totais|total|pontos)(?: do jogo| da partida| do time| da equipe)?$/.test(label)) {
    if (!sujeito) return /do time|da equipe/.test(label) ? null : { normalizedMarket: 'AF_TOTAL', ...onde, operator, line };
    const side = teamPick(sujeito, teams);
    return side ? { normalizedMarket: 'AF_TIME_TOTAL', ...onde, side, operator, line } : null;
  }
  // Prop não passa por teamPick: "Dallas Goedert" não é o Dallas.
  const metric = metrica(label);
  if (!metric || !jogoInteiro) return null;
  const nome = sujeito.replace(/^([a-z][a-z .'-]*?),\s*([a-z][a-z.'-]*)$/, '$2 $1');
  if (!/^[a-z][a-z .'-]*$/.test(nome) || /\b(?:e|ou|sim|nao|mais|menos)\b/.test(nome)) return null;
  return { normalizedMarket: 'AF_JOGADOR', scope: 'FULL_GAME', participant: nome, metric, operator, line };
}

function placar(c: Condition, ctx: EvaluationContext): FinalScore | null {
  const s = c.part ? ctx.parts?.[c.part - 1]
    : c.scope === 'FULL_GAME' ? (ctx.scoreScope === 'FULL_GAME' ? ctx.score : null)
    : c.scope === 'REGULATION' ? ctx.regulation
    : ctx.periods?.[c.scope];
  return validScore(s) ? s : null;
}

export function evaluateFutebolAmericano(c: Condition, ctx: EvaluationContext): Evaluation {
  const { home, away } = ctx.teams;
  if (c.normalizedMarket === 'AF_JOGADOR') {
    if (!ctx.playerStats?.complete) return unknown('estatísticas completas de jogadores indisponíveis');
    const rows = jogador(c.participant!, ctx);
    if (!rows) return unknown(`jogador "${c.participant}" sem estatística no jogo, não achado ou homônimo; confira se ele entrou`);
    const nome = rows[0].name;
    if (rows.every((r) => !r.played)) return { outcome: 'VOID', text: `${nome} ficou fora do jogo` };
    if (!ctx.playerStats.metrics?.includes(c.metric!)) return unknown(`${METRICA_PT[c.metric!]}: dado não conferido neste jogo`);
    const achadas = rows.filter((r) => r.metric === c.metric);
    if (achadas.length > 1) return unknown(`${METRICA_PT[c.metric!]} de ${nome} em duplicidade`);
    const v = achadas[0]?.value ?? 0;
    return compare(v, c, `${nome}: ${v} ${METRICA_PT[c.metric!]}`);
  }
  const s = placar(c, ctx);
  const onde = c.part ? ` no ${c.part}º quarto` : c.scope === 'REGULATION' ? ' no tempo regulamentar' : ESCOPO_PT[c.scope];
  if (!s) return unknown(`placar indisponível${onde}`);
  const text = `${home} ${s.home} x ${s.away} ${away}${onde}${!c.part && c.scope === 'FULL_GAME' && ctx.overtime ? ' (com prorrogação)' : ''}`;
  const lado = s.home === s.away ? 'DRAW' : s.home > s.away ? 'HOME' : 'AWAY';
  switch (c.normalizedMarket) {
    case 'AF_VENCEDOR': return { outcome: lado === 'DRAW' ? 'VOID' : lado === c.side ? 'WON' : 'LOST', text };
    case 'AF_1X2':
      // Mesmo cuidado do basquete: com o regulamentar empatado, a casa pode ter
      // contado a prorrogação.
      if (lado === 'DRAW' && c.pick !== 'DRAW' && c.scope === 'REGULATION') return unknown(`regulamentar empatado (${text}); confira se a casa contou a prorrogação`, 'REGRA_NAO_SUPORTADA');
      return { outcome: lado === c.pick ? 'WON' : 'LOST', text };
    case 'AF_HANDICAP': return handicap(c.side === 'HOME' ? s.home - s.away : s.away - s.home, c.line!, text);
    case 'AF_TOTAL': return compare(s.home + s.away, c, `${s.home + s.away} pontos: ${text}`);
    case 'AF_TIME_TOTAL': {
      const v = c.side === 'HOME' ? s.home : s.away;
      return compare(v, c, `${c.side === 'HOME' ? home : away} fez ${v}: ${text}`);
    }
    default: return unknown('avaliador ausente', 'MERCADO_NAO_RECONHECIDO');
  }
}
