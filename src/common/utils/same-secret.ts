import { timingSafeEqual } from 'crypto';

/** Compara segredo de webhook sem vazar, pelo tempo, quanto dele bateu. */
export const sameSecret = (received: string | undefined, expected: string | undefined) =>
  !!received &&
  !!expected &&
  received.length === expected.length &&
  timingSafeEqual(Buffer.from(received), Buffer.from(expected));
