import { Condition, Decided, Evaluation, EvaluationContext, FinalScore, Reason, Scope } from './settlement.types';
import { normalize } from './market-parser';
export const unknown = (text: string, reason: Reason = 'DADO_INDISPONIVEL'): Evaluation => ({ outcome: 'UNKNOWN', reason, text });
const decided = (won: boolean, text: string): Decided => ({ outcome: won ? 'WON' : 'LOST', text });
export const validCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
export const validScore = (s: FinalScore | null | undefined): s is FinalScore => !!s && validCount(s.home) && validCount(s.away);
const result = (s: FinalScore) => s.home === s.away ? 'DRAW' : s.home > s.away ? 'HOME' : 'AWAY';
export function scoreFor(scope: Scope, ctx: EvaluationContext): FinalScore | null {
  if (scope === 'REGULATION') return ctx.scoreScope === 'REGULATION' && validScore(ctx.score) ? ctx.score : null;
  if (scope === 'FULL_GAME') return null; // só basquete, que tem avaliador próprio
  const score = ctx.periods?.[scope];
  if (!validScore(score)) return null;
  if (validScore(ctx.score) && ctx.scoreScope === 'REGULATION') {
    if (score.home > ctx.score.home || score.away > ctx.score.away) return null;
    const first = ctx.periods?.FIRST_HALF, second = ctx.periods?.SECOND_HALF;
    if (validScore(first) && validScore(second) && (first.home + second.home !== ctx.score.home || first.away + second.away !== ctx.score.away)) return null;
  }
  return score;
}
// Linha de quarto (x.25 / x.75) e' asiatica: metade da aposta em cada linha
// vizinha. "Mais de 1.25" = metade em 1.0 + metade em 1.5. Ganha/perde inteira
// quando as duas metades concordam; anulada numa e decidida na outra vira meia.
export const isQuarter = (line: number | undefined) => line !== undefined && (line * 4) % 2 !== 0 && (line * 4) % 1 === 0;
export function asiatico(line: number, avalia: (linha: number) => 'WON' | 'LOST' | 'VOID'): 'WON' | 'LOST' | 'VOID' | 'HALF_WON' | 'HALF_LOST' {
  if (!isQuarter(line)) return avalia(line);
  const a = avalia(line - 0.25), b = avalia(line + 0.25);
  if (a === b) return a;
  const par = [a, b].sort().join('+');
  if (par === 'VOID+WON') return 'HALF_WON';
  if (par === 'LOST+VOID') return 'HALF_LOST';
  return 'VOID'; // LOST+WON nao acontece com linhas a 0.5 de distancia
}
const MEIA_PT: Record<string, string> = { HALF_WON: ', meio ganho (linha asiática)', HALF_LOST: ', meio perdido (linha asiática)', VOID: '', WON: '', LOST: '' };
export function compare(value: number, c: Condition, text: string): Evaluation {
  if (c.operator !== 'AT_LEAST' && isQuarter(c.line)) {
    const outcome = asiatico(c.line!, (l) => (value === l ? 'VOID' : (c.operator === 'UNDER' ? value < l : value > l) ? 'WON' : 'LOST'));
    return { outcome, value, text: `${text}${MEIA_PT[outcome]}` };
  }
  if (value === c.line && c.operator !== 'AT_LEAST') return { outcome: 'VOID', value, text: `${text}, exatamente a linha ${c.line}` };
  return { ...decided(c.operator === 'UNDER' ? value < c.line! : c.operator === 'AT_LEAST' ? value >= c.line! : value > c.line!, text), value };
}
// Handicap (gols ou escanteios): diferenca do lado escolhido mais a linha.
export function handicap(diffSemLinha: number, line: number, text: string): Evaluation {
  const outcome = asiatico(line, (l) => { const d = diffSemLinha + l; return d === 0 ? 'VOID' : d > 0 ? 'WON' : 'LOST'; });
  return { outcome, text: outcome === 'VOID' ? `handicap empatado: ${text}` : `handicap ${line}: ${text}${MEIA_PT[outcome]}` };
}
// Europeu: a linha inteira entra no placar e o empate ajustado é a 3ª saída.
export function europeuEval(c: Condition, s: FinalScore, text: string): Evaluation {
  const diff = (c.side === 'HOME' ? s.home - s.away : s.away - s.home) + c.line!;
  const ajustado = diff === 0 ? 'DRAW' : diff > 0 ? c.side! : c.side === 'HOME' ? 'AWAY' : 'HOME';
  return decided(ajustado === c.pick, `handicap europeu ${c.line! > 0 ? '+' : ''}${c.line}: ${text}`);
}
export function evaluateScore(c: Condition, ctx: EvaluationContext): Evaluation {
  const s = scoreFor(c.scope, ctx);
  if (!s) return unknown(`placar indisponível${ESCOPO_PT[c.scope]}`);
  const text = `${s.home}x${s.away}${ESCOPO_PT[c.scope]}`;
  switch (c.normalizedMarket) {
    case 'TOTAL_GOLS': case 'TOTAL_GOLS_HT': return compare(s.home+s.away,c,`${s.home+s.away} gols no jogo, ${text}`);
    case 'TIME_TOTAL_GOLS': {
      const value = c.side === 'HOME' ? s.home : s.away;
      return compare(value,c,`${c.side === 'HOME' ? ctx.teams.home : ctx.teams.away} fez ${value}, ${text}`);
    }
    case 'AMBAS_MARCAM': return decided((s.home>0 && s.away>0) === c.expected,text);
    case 'RESULTADO_FINAL': case 'RESULTADO_1T': return decided(result(s)===c.pick,text);
    case 'RESULTADO_CORRETO': return decided(s.home===c.home && s.away===c.away,text);
    case 'DUPLA_CHANCE': return decided(c.picks!.includes(result(s)),text);
    case 'HANDICAP_EUROPEU': return europeuEval(c, s, text);
    case 'HANDICAP': return handicap(c.side === 'HOME' ? s.home-s.away : s.away-s.home, c.line!, text);
    case 'CLEAN_SHEET': case 'VENCER_SEM_SOFRER': {
      const clean = (c.side === 'HOME' ? s.away : s.home)===0;
      const met = clean && (c.normalizedMarket !== 'VENCER_SEM_SOFRER' || result(s)===c.side);
      return decided(met===c.expected,text);
    }
    default: return unknown('avaliador ausente','MERCADO_NAO_RECONHECIDO');
  }
}
export function evaluatePeriods(c: Condition, ctx: EvaluationContext): Evaluation {
  const first = scoreFor('FIRST_HALF',ctx), second = scoreFor('SECOND_HALF',ctx);
  if (!first) return unknown('placar do primeiro tempo indisponível');
  if (c.normalizedMarket==='INTERVALO_FINAL') {
    const ft = scoreFor('REGULATION',ctx);
    return ft ? decided(result(first)===c.picks![0] && result(ft)===c.picks![1],`intervalo ${first.home}x${first.away}; final ${ft.home}x${ft.away}`) : unknown('placar de tempo normal indisponível');
  }
  if (!second) return unknown('placar do segundo tempo indisponível');
  if (c.normalizedMarket==='VENCER_AMBOS_TEMPOS') {
    const venceu=result(first)===c.side && result(second)===c.side;
    return decided(venceu===c.expected,`1T ${first.home}x${first.away}; 2T ${second.home}x${second.away}`);
  }
  if (c.normalizedMarket==='VENCER_UM_DOS_TEMPOS') {
    const venceu=result(first)===c.side || result(second)===c.side;
    return decided(venceu===c.expected,`1T ${first.home}x${first.away}; 2T ${second.home}x${second.away}`);
  }
  const met = c.side ? (c.side==='HOME' ? first.home>0 && second.home>0 : first.away>0 && second.away>0) : first.home+first.away>0 && second.home+second.away>0;
  return decided(met===c.expected,`1T ${first.home}x${first.away}; 2T ${second.home}x${second.away}`);
}
export function evaluateTeamStat(c: Condition, ctx: EvaluationContext): Evaluation {
  const rows = ctx.teamStats?.filter(s=>s.scope===c.scope && s.metric===c.metric) ?? [];
  if (rows.length!==1 || !validCount(rows[0].home) || !validCount(rows[0].away)) return unknown(`${METRICA_PT[c.metric!] ?? c.metric} indisponível/duplicado${ESCOPO_PT[c.scope]}`);
  if (c.metric==='cardPoints' && ctx.cardCounting!=='RED_COUNTS_TWO') return unknown('contagem de cartões da casa não confirmada','REGRA_NAO_SUPORTADA');
  const s=rows[0];
  // Empate na estatística perde pra quem apostou num time: "maior número de"
  // tem a opção empate própria.
  const placarStat = `${METRICA_PT[c.metric!] ?? c.metric}${ESCOPO_PT[c.scope]}: ${ctx.teams.home} ${s.home} x ${s.away} ${ctx.teams.away}`;
  if (c.normalizedMarket.startsWith('HANDICAP_EUROPEU_')) return europeuEval(c, s, placarStat);
  if (c.normalizedMarket==='HANDICAP_CARTOES') return handicap(c.side==='HOME' ? s.home-s.away : s.away-s.home, c.line!, placarStat);
  if (c.normalizedMarket==='HANDICAP_ESCANTEIOS') return handicap(c.side==='HOME' ? s.home-s.away : s.away-s.home, c.line!, `escanteios${ESCOPO_PT[c.scope]}: ${ctx.teams.home} ${s.home} x ${s.away} ${ctx.teams.away}`);
  if (c.normalizedMarket.startsWith('EQUIPE_MAIS_')) return decided(result(s)===c.pick,`${METRICA_PT[c.metric!] ?? c.metric}${ESCOPO_PT[c.scope]}: ${ctx.teams.home} ${s.home} x ${s.away} ${ctx.teams.away}`);
  const value=c.side==='HOME' ? s.home : c.side==='AWAY' ? s.away : s.home+s.away;
  // A explicação é o que o usuário lê na conferência pra aceitar ou não: sem
  // dizer de quem é o número, "shots: 9" não deixava checar se o lado estava certo.
  const rotulo=`${value} ${METRICA_PT[c.metric!] ?? c.metric}${ESCOPO_PT[c.scope]}`;
  const quem=c.side==='HOME' ? ctx.teams.home : c.side==='AWAY' ? ctx.teams.away : null;
  // "no jogo" só quando é o jogo inteiro: "3 escanteios no 1º tempo" já diz o escopo.
  return compare(value,c,quem ? `${quem}: ${rotulo}` : c.scope==='REGULATION' ? `${rotulo} no jogo` : rotulo);
}
export function evaluateIncidents(c: Condition, ctx: EvaluationContext): Evaluation {
  const feed=ctx.incidents;
  if (!feed?.complete || !Array.isArray(feed.items)) return unknown('incidentes completos indisponíveis');
  if (feed.items.some(i=>!['GOAL','PENALTY_AWARDED','RED_CARD'].includes(i.type) || !['HOME','AWAY'].includes(i.side) || !['REGULATION','FIRST_HALF','SECOND_HALF'].includes(i.scope) || !validCount(i.sequence))) return unknown('incidentes inválidos');
  const items=feed.items.filter(i=>i.scope===c.scope);
  if (c.normalizedMarket==='PENALTI_NO_JOGO' || c.normalizedMarket==='CARTAO_VERMELHO') {
    const type=c.normalizedMarket==='PENALTI_NO_JOGO' ? 'PENALTY_AWARDED' : 'RED_CARD';
    return decided(items.some(i=>i.type===type)===c.expected,`${type}: ${items.filter(i=>i.type===type).length}`);
  }
  const goals=items.filter(i=>i.type==='GOAL').sort((a,b)=>a.sequence-b.sequence), s=scoreFor(c.scope,ctx);
  if (!s || goals.filter(g=>g.side==='HOME').length!==s.home || goals.filter(g=>g.side==='AWAY').length!==s.away || new Set(goals.map(g=>g.sequence)).size!==goals.length) return unknown('gols do feed não reconciliam com o placar/ordem');
  const goal=c.normalizedMarket==='ULTIMO_GOL' ? goals[goals.length-1] : goals[(c.ordinal??1)-1];
  return decided((goal?.side??'NONE')===c.pick,`gol selecionado: ${goal?.side??'nenhum'}`);
}
/** "Time X classifica": quem avançou vem pronto do coletor (agregado e pênaltis já contados). */
export function evaluateQualification(c: Condition, ctx: EvaluationContext): Evaluation {
  if (!ctx.qualified) return unknown('quem avançou não informado: jogo de ida, fase de liga ou dado ainda não coletado');
  return decided(ctx.qualified===c.side,`${ctx.qualified==='HOME' ? ctx.teams.home : ctx.teams.away} avançou`);
}
export function evaluatePlayer(c: Condition, ctx: EvaluationContext): Evaluation {
  const feed=ctx.playerStats;
  if (!feed?.complete || !Array.isArray(feed.items)) return unknown('estatísticas completas de jogadores indisponíveis');
  const rows=feed.items.filter(p=>typeof p.name==='string' && normalize(p.name)===c.participant && p.scope===c.scope);
  if (!rows.length || new Set(rows.map(p=>p.participantId)).size!==1 || rows.some(p=>!p.participantId || p.played!==true)) return unknown('jogador ausente, homônimo ou participação não confirmada');
  // "Tocar na bola": premissa do usuário (2026-10-03) — quem entrou em campo
  // tocou. É mercado de promoção de odd; reserva que não entrou nem aparece
  // aqui (sem linha = "jogador ausente" acima) e fica pra conferência manual.
  if (c.metric==='played') return decided(true,`${rows[0].name} entrou em campo`);
  const metrics=c.metric==='goalsAssists' ? ['goals','assists'] : [c.metric!];
  let value=0;
  for (const metric of metrics) {
    const matching=rows.filter(r=>r.metric===metric);
    if (matching.length!==1 || !validCount(matching[0].value)) return unknown(`estatística ${metric} indisponível/duplicada`);
    value+=matching[0].value;
  }
  if (c.metric==='cards' && ctx.cardCounting!=='RED_COUNTS_TWO') return unknown('regra de cartões da casa não confirmada','REGRA_NAO_SUPORTADA');
  // Nome como veio do provider ("José Manuel López"), não o normalizado da aposta.
  return compare(value,c,`${rows[0].name}: ${value} ${METRICA_PT[c.metric!] ?? c.metric}`);
}
const METRICA_PT: Record<string,string> = {
  corners:'escanteios', shots:'chutes', shotsOnTarget:'chutes a gol', fouls:'faltas', offsides:'impedimentos',
  saves:'defesas', cards:'pts de cartão (vermelho vale 2)', cardPoints:'cartões (vermelho vale 2)', yellowCards:'cartões amarelos', goals:'gols', assists:'assistências', foulsSuffered:'faltas sofridas', tackles:'desarmes', goalsAssists:'gols + assistências',
};
export const ESCOPO_PT: Record<Scope,string> = { REGULATION:'', FIRST_HALF:' no 1º tempo', SECOND_HALF:' no 2º tempo', FULL_GAME:'' };
