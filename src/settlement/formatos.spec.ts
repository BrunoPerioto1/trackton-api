import { ResultIdEnum } from '../bet/dto/result-id.enum';
import { parseMarket } from './market-conditions';
import { settleBet } from './settle';

// Formatos reais das tips (2026-11-08 a 2026-12-07) que o parser recusava por
// estarem fora da ordem "selecao - rotulo". Cada um tem de ler a MESMA condicao
// da forma canonica: o teste compara as duas, nao um resultado escolhido a mao.
const TIMES = { home: 'Norwich', away: 'Wrexham' };
const cond = (market: string) => {
  const r = parseMarket(market, TIMES);
  return r.ok ? r.conditions : r.reason;
};

describe('formatos das casas', () => {
  it('time com palavra em "U" ou "O" não vira under/over', () => {
    for (const home of ['Manchester United', 'Real Oviedo'])
      expect(parseMarket(`${home} menos de 2,5 - Total de gols do time`, { home, away: 'RB Leipzig' })).toMatchObject({
        ok: true, conditions: [{ normalizedMarket: 'TIME_TOTAL_GOLS', side: 'HOME', operator: 'UNDER', line: 2.5 }],
      });
  });

  it.each([
    ['Total - Mais de 2,5', 'Mais de 2.5 - Total de gols'],
    ['Total - Menos de 4,5', 'Menos de 4.5 - Total de gols'],
    ['Total de escanteios - Mais de 11,5', 'Mais de 11.5 - Total de escanteios'],
    ['Menos de 10,5 - Total de escanteios do jogo', 'Menos de 10.5 - Total de escanteios'],
    ['Mais de 2,5 - Total de gols do jogo', 'Mais de 2.5 - Total de gols'],
    ['Menos de 4,5 - Total de escanteios do jogo - 1º tempo', 'Menos de 4.5 - Total de escanteios 1º tempo'],
    ['Resultado Correto - 1:1', '1-1 - Resultado correto'],
    ['Norwich 2 x 1 Wrexham - Placar correto', '2-1 - Resultado correto'],
    ['Wrexham 2 x 1 Norwich - Placar correto', '1-2 - Resultado correto'],
    ['1x2 - Wrexham', 'Wrexham - Resultado final'],
    ['Wrexham - Para vencer', 'Wrexham - Resultado final'],
    // Super odds da 99play, 19/12/2026.
    ['1:1 - Resultado Correto', '1-1 - Resultado correto'],
    ['Mais de 0.5 - Chutes a Gol - Nicolas Paz Martinez ( COM)', 'Nicolas Paz Martinez mais de 0.5 - Chutes a gol'],
    ['Mais de 2.5 - Jogador - Georges Mikautadze (VIL) Total de Chutes', 'Georges Mikautadze mais de 2.5 - Chutes'],
    ['Qualq. Altura - Marcador - Goncalo Ramos (MIL)', 'Goncalo Ramos - Marcar a qualquer momento'],
    ['Goncalo Ramos (MIL) - Marcar a qualquer momento', 'Goncalo Ramos - Marcar a qualquer momento'],
    ['Mais de 0.5 - Jogador marcar ou dar assistência Francesco Camarda', 'Francesco Camarda - Gol ou assistência'],
    // Como a IA devolve o print: a linha colada depois do nome.
    ['Matias Soulé - Mais de 0,5 para marcar ou dar assistência', 'Matias Soulé - Gol ou assistência'],
    ['Matias Soulé (ROM) - Mais de 0,5 - Para Marcar ou Dar Assistência', 'Matias Soulé - Gol ou assistência'],
    ['Matias Soulé - Mais de 1,5 chutes ao gol', 'Matias Soulé mais de 1.5 - Chutes a gol'],
    ['Matias Soulé - Mais de 2,5 total de chutes', 'Matias Soulé mais de 2.5 - Chutes'],
    ['Matias Soulé - Mais de 0,5 gols', 'Matias Soulé - Marcar a qualquer momento'],
    ['Matias Soulé - Mais de 0,5 assistências', 'Matias Soulé - Jogador assistência'],
    ['Norwich - Mais de 1,5 gols', 'Norwich mais de 1.5 - Total de gols'],
    ['Norwich - Mais de 4,5 escanteios', 'Norwich mais de 4.5 - Escanteios'],
    ['Menos de 5.5 - Norwich - Total de escanteios', 'Norwich menos de 5.5 - Total de escanteios'],
    ['Resultado Final - Norwich / Ambos Marcam - Não', 'Norwich - Resultado final / Não - Ambas marcam'],
    ['Norwich x Wrexham: Ambas as equipes marcam - sim', 'Sim - Ambas marcam'],
    ['Wrexham mais de 0,5 - Total de gols do time', 'Wrexham mais de 0.5 - Total de gols'],
    ['Norwich menos de 1,5 - Total de cartões do time', 'Norwich menos de 1.5 - Total de cartões'],
    ['Norwich total - Mais de 1,5', 'Norwich mais de 1.5 - Total de gols'],
    ['Norwich - Total de Gols - Mais de 1,5', 'Norwich mais de 1.5 - Total de gols'],
    ['Wrexham (-0,5) - Handicap de gols', 'Wrexham -0.5 - Handicap'],
    ['Total de Faltas - Mais de 21,5 - Turbinada', 'Mais de 21.5 - Total de faltas'],
    ['Total (mais/menos) Chutes Wrexham - Mais de 6,5 - Turbinada', 'Wrexham mais de 6.5 - Total de chutes'],
    // Resposta antes, rótulo entre parênteses (tips de 2026-12-12 que caíram em "Na mão").
    ['Sim (Ambas marcam)', 'Sim - Ambas marcam'],
    ['Não (Ambas marcam)', 'Não - Ambas marcam'],
    ['Norwich · Sim (Marca nos dois tempos)', 'Sim - Norwich marca em ambos os tempos'],
  ])('%s = %s', (casa, canonico) => {
    const lida = cond(casa);
    expect(Array.isArray(lida)).toBe(true);
    expect(lida).toEqual(cond(canonico));
  });

  it('placar com time desconhecido nao vira placar', () => {
    expect(Array.isArray(cond('Chelsea 1 x 0 Arsenal - Placar correto'))).toBe(false);
  });

  it('liquida o formato invertido igual ao canonico', () => {
    const r = settleBet('Total - Mais de 2,5', TIMES, { home: 2, away: 1 }, 'finished');
    expect(r.resultId).toBe(ResultIdEnum.WON);
  });
});
