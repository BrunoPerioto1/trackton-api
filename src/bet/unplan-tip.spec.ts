import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BetService } from './bet.service';
import { ResultIdEnum } from './dto/result-id.enum';

function setup(bet?: { id: number; resultId: number | null }) {
  const repository = {
    findByTipId: jest.fn().mockResolvedValue(bet && { id: bet.id }),
    findById: jest.fn().mockResolvedValue(bet),
    delete: jest.fn().mockResolvedValue(bet),
  };
  const service = Object.create(BetService.prototype) as BetService;
  Object.assign(service, { betRepository: repository });
  return { service, repository };
}

describe('BetService.unplanTip', () => {
  it.each([null, ResultIdEnum.PENDING])(
    'apaga a aposta sem resultado (%s)',
    async (resultId) => {
      const { service, repository } = setup({ id: 7, resultId });
      await service.unplanTip(1, 2);
      expect(repository.findByTipId).toHaveBeenCalledWith(1, 2);
      expect(repository.delete).toHaveBeenCalledWith(7, 2);
    },
  );

  it('recusa aposta com resultado', async () => {
    const { service, repository } = setup({
      id: 7,
      resultId: ResultIdEnum.CASHOUT,
    });
    await expect(service.unplanTip(1, 2)).rejects.toThrow(BadRequestException);
    expect(repository.delete).not.toHaveBeenCalled();
  });

  it('avisa quando a tip não tem aposta', async () => {
    const { service, repository } = setup();
    await expect(service.unplanTip(1, 2)).rejects.toThrow(NotFoundException);
    expect(repository.delete).not.toHaveBeenCalled();
  });
});
