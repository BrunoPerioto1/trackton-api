import { QuietBootLogger } from './quiet-boot-logger';

describe('QuietBootLogger', () => {
  const logger = new QuietBootLogger();
  let print: jest.SpyInstance;
  beforeEach(() => {
    print = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });
  afterEach(() => print.mockRestore());

  it('cala a lista de rotas do boot', () => {
    logger.log('Mapped {/tips, GET} route', 'RouterExplorer');
    logger.log('JwtModule dependencies initialized', 'InstanceLoader');
    expect(print).not.toHaveBeenCalled();
  });

  it('mantém os logs da aplicação', () => {
    logger.log('📨 handleTipsMessage: percent=1', 'TipFanoutService');
    expect(print).toHaveBeenCalled();
  });

  it('não cala erro de contexto de boot', () => {
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    logger.error('falhou', undefined, 'RoutesResolver');
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
