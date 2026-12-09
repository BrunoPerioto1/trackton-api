import { ConsoleLogger } from '@nestjs/common';

// Na Vercel cada cold start imprimia ~116 linhas de "Mapped {/rota}" e
// "XModule dependencies initialized" — ~90% do log, escondendo o que importa.
// Corta só o log() desses contextos do boot; warn/error deles continuam.
const BOOT_CONTEXTS = new Set([
  'RouterExplorer',
  'RoutesResolver',
  'InstanceLoader',
  'NestFactory',
  'NestApplication',
]);

export class QuietBootLogger extends ConsoleLogger {
  log(message: unknown, ...optionalParams: unknown[]) {
    const context = optionalParams[optionalParams.length - 1];
    if (typeof context === 'string' && BOOT_CONTEXTS.has(context)) return;
    super.log(message, ...optionalParams);
  }
}
