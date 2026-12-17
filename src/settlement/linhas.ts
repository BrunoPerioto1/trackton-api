// Leitura de "mais de 2,5", "(-1,5)" e afins, comum aos esportes com parser
// próprio. Os textos chegam já normalizados (minúsculas, sem acento).
export const NUM = '(\\d+(?:[.,]\\d+)?)';
export const num = (s: string) => Number(s.replace(',', '.'));
export const LINHA = new RegExp(`^(?:(.+?)\\s+)?(mais|menos|acima|abaixo|over|under)\\s*(?:de\\s*)?${NUM}$`);
export const operador = (s: string) => (/^(?:mais|acima|over)$/.test(s) ? ('OVER' as const) : ('UNDER' as const));
/** Inteira ou meia. Linha de quarto não aparece nesses esportes. */
export const linhaInteiraOuMeia = (n: number) => Number.isFinite(n) && (n * 2) % 1 === 0;

/** "Zhetysu (F) (-1,5)" -> nome e linha. Sem sinal não dá pra saber o lado. */
export function comSinal(selection: string): { nome: string; line: number } | null {
  const m = new RegExp(`^(.+?)\\s*\\(?([+-])${NUM}\\)?$`).exec(selection);
  return m ? { nome: m[1], line: num(m[3]) * (m[2] === '-' ? -1 : 1) } : null;
}
