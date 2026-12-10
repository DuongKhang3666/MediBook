import { type ArgumentsHost, HttpStatus, NotFoundException } from '@nestjs/common';
import { ErrorCode } from '@medibook/shared';
import { AppException } from '../exceptions/app.exception';
import { AllExceptionsFilter } from './all-exceptions.filter';

function mockHost() {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const req = { method: 'GET', url: '/x', header: () => 'req-1' };
  const host = {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ArgumentsHost;
  return { host, res };
}

describe('AllExceptionsFilter', () => {
  const filter = new AllExceptionsFilter();

  it('renders AppException with its code', () => {
    const { host, res } = mockHost();
    filter.catch(new AppException(ErrorCode.SLOT_ALREADY_HELD, HttpStatus.CONFLICT, 'held'), host);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error: { code: 'SLOT_ALREADY_HELD', message: 'held', details: undefined },
      requestId: 'req-1',
    });
  });

  it('maps HttpException status to a generic code', () => {
    const { host, res } = mockHost();
    filter.catch(new NotFoundException(), host);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json.mock.calls[0][0].error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('hides unknown errors behind INTERNAL_ERROR', () => {
    const { host, res } = mockHost();
    jest.spyOn(filter['logger'], 'error').mockImplementation(() => undefined);
    filter.catch(new Error('db password leaked'), host);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('leaked');
  });
});
