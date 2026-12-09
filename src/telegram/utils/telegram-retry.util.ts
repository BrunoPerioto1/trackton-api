// Nova tentativa pras chamadas do fan-out que falham por motivo passageiro.
// Antes uma falha de rede numa DM fazia a cópia sumir sem segunda chance (tip
// 6647, 09/12). Só repete o que pode dar certo na próxima: rede, 429 (espera o
// retry_after que o Telegram manda) e 5xx. 400/403 (bloqueou o bot, texto
// inválido) falham igual de novo, então desistem na hora.
//
// Risco aceito: um erro de rede depois de o Telegram já ter entregado pode
// virar DM repetida. Melhor que a tip não chegar.

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  // Teto de espera: a função da Vercel tem 60s pro fan-out inteiro.
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class RetryError extends Error {
  constructor(
    readonly cause: unknown,
    readonly attempts: number,
  ) {
    super(describeError(cause));
  }
}

interface TelegramLikeError {
  code?: number | string;
  response?: { error_code?: number; parameters?: { retry_after?: number } };
}

function errorCode(error: unknown): number | undefined {
  const e = error as TelegramLikeError | undefined;
  const code = e?.response?.error_code ?? e?.code;
  return typeof code === 'number' ? code : undefined;
}

export function isTransientTelegramError(error: unknown): boolean {
  const code = errorCode(error);
  if (code !== undefined) return code === 429 || code >= 500;
  // Sem código HTTP: não chegou resposta (fetch failed, ETIMEDOUT, ECONNRESET…).
  return true;
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

const defaultSleep = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, ms));

export async function withTelegramRetry<T>(
  fn: () => Promise<T>,
  {
    attempts = 3,
    baseDelayMs = 500,
    maxDelayMs = 5000,
    sleep = defaultSleep,
  }: RetryOptions = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= attempts || !isTransientTelegramError(error)) {
        throw new RetryError(error, attempt);
      }
      const retryAfter = (error as TelegramLikeError)?.response?.parameters
        ?.retry_after;
      const wait = retryAfter ? retryAfter * 1000 : baseDelayMs * attempt;
      await sleep(Math.min(wait, maxDelayMs));
    }
  }
}
