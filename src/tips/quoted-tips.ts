import { parseOverloadNote } from '../telegram/utils/overload-note.util';
import { isQuotedTip, quotedSnippet, quotedText, type QuotedTip } from '../telegram/utils/quoted-tip.util';

interface DatedTip {
  id: number | string;
  text: string;
  createdAt: Date;
}

type FindTips = (
  snippets: string[],
  since: Date,
) => Promise<{ id: number | string; text: string; percent: number | string | null; createdAt: Date }[]>;

// O canal cita tip de no máximo uns 2 dias atrás (jogo que ainda vai sair).
const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_LEVELS = 15;
const MAX_CACHED = 2000;

/**
 * Cadeia de tips citadas (ver quoted-tip.util). O banco não guarda qual tip a
 * mensagem respondeu, então a citada é achada pelo texto. Quem citou quem não
 * muda, por isso fica lembrado: a lista do site recarrega a cada minuto.
 */
export class QuotedTips {
  private readonly parents = new Map<number, (QuotedTip & { createdAt: Date })[]>();

  constructor(private readonly find: FindTips) {}

  /** Por tip: as citadas, da mais próxima pra mais antiga. */
  async chains(tips: DatedTip[]): Promise<Map<number, QuotedTip[][]>> {
    if (this.parents.size > MAX_CACHED) this.parents.clear();
    let frontier = tips;
    for (let level = 0; level < MAX_LEVELS && frontier.length; level++) {
      await this.load(frontier);
      const next = new Map<number, DatedTip>();
      for (const tip of frontier) {
        const parent = this.parents.get(Number(tip.id))?.[0];
        if (parent && this.continues(parent)) next.set(parent.id, parent);
      }
      frontier = [...next.values()];
    }

    return new Map(
      tips.map((tip) => {
        const chain: QuotedTip[][] = [];
        let at = this.parents.get(Number(tip.id));
        while (at?.length && chain.length < MAX_LEVELS) {
          chain.push(at);
          at = this.continues(at[0]) ? this.parents.get(at[0].id) : undefined;
        }
        return [Number(tip.id), chain];
      }),
    );
  }

  // Só segue a citação de quem também é aporte/sobrecarga: um comentário que
  // responde uma tip não é entrada do mesmo lado.
  private continues(tip: { text: string }): boolean {
    return !!parseOverloadNote(tip.text)?.mode;
  }

  private async load(tips: DatedTip[]): Promise<void> {
    const missing = tips.flatMap((tip) => {
      const quoted = this.parents.has(Number(tip.id)) ? null : quotedText(tip.text);
      return quoted ? [{ id: Number(tip.id), quoted, at: new Date(tip.createdAt).getTime() }] : [];
    });
    if (!missing.length) return;

    const oldest = Math.min(...missing.map((m) => m.at));
    const rows = await this.find(
      [...new Set(missing.map((m) => quotedSnippet(m.quoted)))],
      new Date(oldest - LOOKBACK_MS),
    );
    const found = rows
      .map((r) => ({
        id: Number(r.id),
        text: r.text,
        percent: r.percent === null ? null : Number(r.percent),
        createdAt: new Date(r.createdAt),
      }))
      .sort((a, b) => b.id - a.id);
    for (const { id, quoted } of missing) {
      const parents = found.filter((t) => t.id < id && isQuotedTip(quoted, t.text));
      // Não achada não fica lembrada: tenta de novo na próxima.
      if (parents.length) this.parents.set(id, parents);
    }
  }
}
