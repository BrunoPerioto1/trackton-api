import {
  RetryError,
  isTransientTelegramError,
  withTelegramRetry,
} from './telegram-retry.util';

const tgError = (code: number, retryAfter?: number) =>
  Object.assign(new Error(`${code}: erro`), {
    code,
    response: {
      error_code: code,
      parameters: retryAfter ? { retry_after: retryAfter } : undefined,
    },
  });

describe('withTelegramRetry', () => {
  const sleep = jest.fn(async () => {});
  beforeEach(() => sleep.mockClear());

  it('tenta de novo depois de falha de rede e devolve o resultado', async () => {
    const fn = jest
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValue('ok');
    await expect(withTelegramRetry(fn, { sleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('espera o retry_after do 429, com teto', async () => {
    const fn = jest
      .fn()
      .mockRejectedValueOnce(tgError(429, 30))
      .mockResolvedValue('ok');
    await withTelegramRetry(fn, { sleep, maxDelayMs: 5000 });
    expect(sleep).toHaveBeenCalledWith(5000);
  });

  it('não repete erro que vai falhar igual (403: bloqueou o bot)', async () => {
    const fn = jest.fn<Promise<string>, []>().mockRejectedValue(tgError(403));
    const err = await withTelegramRetry(fn, { sleep }).then(
      () => {
        throw new Error('devia ter falhado');
      },
      (e: unknown) => e as RetryError,
    );
    expect(err).toBeInstanceOf(RetryError);
    expect(err.attempts).toBe(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('desiste depois do número de tentativas e diz quantas foram', async () => {
    const fn = jest.fn<Promise<string>, []>().mockRejectedValue(tgError(502));
    const err = await withTelegramRetry(fn, { sleep, attempts: 3 }).then(
      () => {
        throw new Error('devia ter falhado');
      },
      (e: unknown) => e as RetryError,
    );
    expect(err.attempts).toBe(3);
    expect(err.message).toBe('502: erro');
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe('isTransientTelegramError', () => {
  it('rede, 429 e 5xx são passageiros; 400 não', () => {
    expect(isTransientTelegramError(new TypeError('fetch failed'))).toBe(true);
    expect(isTransientTelegramError(tgError(429))).toBe(true);
    expect(isTransientTelegramError(tgError(500))).toBe(true);
    expect(isTransientTelegramError(tgError(400))).toBe(false);
  });
});
