import { ResultIdEnum } from '../bet/dto/result-id.enum';
import { parseMarket } from './market-conditions';
import { montaPernas, SettlementLeg } from './legs';
import { MARKET_REGISTRY } from './market-registry';
import { isBasketball, settleBasketball } from './basketball';
import { evaluateOutroEsporte, outroEsporte, parseOutroEsporte } from './outros-esportes';
import { normalize } from './market-parser';
import { Condition, FinalScore, ParseResult, Reason, SettlementContext, Teams } from './settlement.types';
export type { FinalScore } from './settlement.types';
export type SettlementReason = Reason;
export interface Settlement {
  resultId: ResultIdEnum | null; reason: Reason | null; explanation: string;
  // Cada seleção avaliada, pra Conferência desenhar. Ausente quando nada foi avaliado.
  legs?: SettlementLeg[];
}
// v2: mercado no limite de 100 caracteres do canal é recusado, e rótulos de
// jogador novos. Trocar a versão faz toda sugestão antiga ser recalculada.
// v4: facts chegavam com as chaves de `periods` renomeadas pelo CamelCasePlugin;
// toda sugestão calculada antes disso pode ter "indisponível" falso.
// v5: múltipla de vários jogos liquidada por perna, e rótulos novos do canal.
// v6: formatos das casas (ordem invertida, "do jogo", prefixo do confronto, placar com os times).
// v7: linha asiatica de quarto (meio ganho/perdido), handicap e 1X2 de escanteios,
// gols de jogador, resultado e ambas marcam.
// v8: basquete (vencedor, total, handicap, total do time e props de jogador).
// v10: "Sim (Ambas marcam)" (resposta antes, rotulo entre parenteses) e
// "(1X2)" no fim da multipla deixa de ser lido como o jogo da perna.
// v11: hóquei e handebol (total de gols do jogo e do time) e vôlei (handicap,
// vencedor e total de sets), que caíam todos em ESPORTE_FORA_ESCOPO.
// v12: futebol americano (placar, quartos e props), tênis, e-sports e lutas.
// v15: múltipla com todos os palpites e depois todos os tipos.
// v16: vôlei com "haverá o Nº set", sets exatos e placar em sets; duplo-duplo
// escrito com linha ("mais de 0,5").
// v17: guarda cada seleção avaliada (legs). Regra nenhuma mudou.
export const ENGINE_VERSION = '2026-12-23-selecoes-v17';
// Múltipla perde quando QUALQUER perna perde. Então PERDEU pode sair mesmo com
// perna indefinida ou escondida pelo corte do canal — GANHOU nunca: exige todas
// as pernas vistas e decididas. Em texto cortado a última perna visível é
// ignorada sempre, porque pode estar partida no meio ("Total de cartões" pode
// ter sido "Total de cartões 1ºT"). Só entram pernas "seleção - rótulo"
// completas, lidas uma a uma pelo mesmo parser das apostas simples.
function pernasAntesDoCorte(market: string, teams: Teams, ler: (m: string, t: Teams) => ParseResult): Condition[] {
  const partes = market.split(/\s+\/\s+/).slice(0, -1).filter(p => /\s[-–—]\s/.test(p));
  return partes.flatMap(p => { const r = ler(p, teams); return r.ok ? r.conditions : []; });
}
// Callers antigos declaram implicitamente futebol/tempo normal. Produção
// fornece sempre contexto explícito lido do banco, sem esse default.
export function settleBet(market: string, teams: Teams, score: FinalScore | null, eventStatus: string | null,
  context: SettlementContext = { sport:'football',scoreScope:'REGULATION' }): Settlement {
  const undecided=(reason: Reason, explanation: string): Settlement=>({resultId:null,reason,explanation});
  if (isBasketball(context.sport)) {
    if (eventStatus==null) return undecided('SEM_PLACAR','estado do evento não coletado');
    if (eventStatus!=='finished') return undecided('JOGO_NAO_FINALIZADO',`status "${eventStatus}"`);
    return settleBasketball(market,teams,{...context,score,teams});
  }
  // Hóquei, handebol, vôlei, futebol americano, tênis, e-sports e lutas: parser e avaliador próprios, mesma junção das pernas.
  const outro=outroEsporte(context.sport);
  if (!outro && !['football','futebol','soccer'].includes(normalize(context.sport??''))) return undecided('ESPORTE_FORA_ESCOPO','esporte sem avaliador específico ou não identificado');
  if (eventStatus==null) return undecided('SEM_PLACAR','estado do evento não coletado');
  if (eventStatus!=='finished') return undecided('JOGO_NAO_FINALIZADO',`status "${eventStatus}"`);
  const avaliar=(conditions: Condition[])=>conditions.map(c=>outro ? evaluateOutroEsporte(c,{...context,score,teams}) : MARKET_REGISTRY.find(d=>d.normalizedMarket===c.normalizedMarket)!.evaluator(c,{...context,score,teams}));
  const ler=(m: string, t: Teams)=>outro ? parseOutroEsporte(m,t,outro) : parseMarket(m,t);
  const parsed=ler(market,teams);
  if (!parsed.ok) {
    if (parsed.reason==='MERCADO_TRUNCADO') {
      const lidas=pernasAntesDoCorte(market,teams,ler), avaliadas=avaliar(lidas);
      const perdidas=avaliadas.filter(o=>o.outcome==='LOST');
      if (perdidas.length) return {resultId:ResultIdEnum.LOST,reason:null,explanation:`${perdidas.map(o=>o.text).join('; ')}; texto cortado pelo canal, mas uma perna completa já perdeu`,legs:montaPernas(lidas,avaliadas,{...context,score,teams})};
    }
    return undecided(parsed.reason,parsed.detail);
  }
  const outcomes=avaliar(parsed.conditions);
  const legs=montaPernas(parsed.conditions,outcomes,{...context,score,teams});
  const explanation=outcomes.map(o=>o.text).join('; ');
  // Antes de olhar indefinida ou anulada: perna perdida já decide a múltipla.
  if (outcomes.some(o=>o.outcome==='LOST')) return {resultId:ResultIdEnum.LOST,reason:null,explanation,legs};
  const missing=outcomes.find(o=>o.outcome==='UNKNOWN');
  if (missing?.outcome==='UNKNOWN') return {...undecided(missing.reason,explanation),legs};
  // Meia (linha asiatica de quarto): sozinha vira o resultado; numa combinada
  // a odd ajustada nao e' calculada, como a perna anulada.
  const meia=outcomes.find(o=>o.outcome==='HALF_WON' || o.outcome==='HALF_LOST');
  if (meia && outcomes.length>1) return {...undecided('PERNA_ANULADA',`odd ajustada não calculada: ${explanation}`),legs};
  if (meia) return {resultId:meia.outcome==='HALF_WON' ? ResultIdEnum.HALF_WON : ResultIdEnum.HALF_LOST,reason:null,explanation,legs};
  if (outcomes.length>1 && outcomes.some(o=>o.outcome==='VOID')) return {...undecided('PERNA_ANULADA',`odd ajustada não calculada: ${explanation}`),legs};
  if (outcomes.some(o=>o.outcome==='VOID')) return {resultId:ResultIdEnum.CANCELED,reason:null,explanation,legs};
  return {resultId:ResultIdEnum.WON,reason:null,explanation,legs};
}
