import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PluggyService } from '../src/open-finance/pluggy.service';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

const PLUGGY_CONFIG = {
  PLUGGY_CLIENT_ID: 'client-id',
  PLUGGY_CLIENT_SECRET: 'client-secret',
};

describe('PluggyService', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('falha com 503 quando as credenciais não estão configuradas', async () => {
    const service = new PluggyService(makeConfig({}));

    await expect(service.createConnectToken({ userId: 'user-1' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('cria o Connect Token autenticando antes na Pluggy', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { apiKey: 'api-key' }))
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'connect-token' }));

    const service = new PluggyService(makeConfig(PLUGGY_CONFIG));

    await expect(
      service.createConnectToken({ userId: 'user-1' }),
    ).resolves.toEqual({ accessToken: 'connect-token' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://api.pluggy.ai/auth',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    const tokenCall = fetchMock.mock.calls[1];
    expect(tokenCall[0]).toBe('https://api.pluggy.ai/connect_token');
    expect(tokenCall[1].headers['X-API-KEY']).toBe('api-key');
    expect(JSON.parse(tokenCall[1].body as string)).toEqual({
      options: { clientUserId: 'user-1' },
    });
  });

  it('usa clientUserId, itemId, webhookUrl e URL base configurados', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { apiKey: 'api-key' }))
      .mockResolvedValueOnce(jsonResponse(200, { accessToken: 'connect-token' }));

    const service = new PluggyService(
      makeConfig({
        ...PLUGGY_CONFIG,
        PLUGGY_API_URL: 'https://api.pluggy.ai/',
        PLUGGY_WEBHOOK_URL: 'https://api.exemplo.com/open-finance/webhooks/pluggy',
      }),
    );

    await expect(
      service.createConnectToken({
        userId: 'user-1',
        clientUserId: 'cliente-42',
        itemId: 'item-1',
      }),
    ).resolves.toEqual({ accessToken: 'connect-token' });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://api.pluggy.ai/auth',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({
      options: {
        clientUserId: 'cliente-42',
        webhookUrl: 'https://api.exemplo.com/open-finance/webhooks/pluggy',
      },
      itemId: 'item-1',
    });
  });

  it('falha com 502 quando a autenticação na Pluggy falha', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { error: 'invalid' }));

    const service = new PluggyService(makeConfig(PLUGGY_CONFIG));

    await expect(service.createConnectToken({ userId: 'user-1' })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falha com 502 quando a criação do token falha', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { apiKey: 'api-key' }))
      .mockResolvedValueOnce(jsonResponse(500, { error: 'boom' }));

    const service = new PluggyService(makeConfig(PLUGGY_CONFIG));

    await expect(service.createConnectToken({ userId: 'user-1' })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  it('falha com 502 quando a Pluggy devolve resposta sem token', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { apiKey: 'api-key' }))
      .mockResolvedValueOnce(jsonResponse(200, {}));

    const service = new PluggyService(makeConfig(PLUGGY_CONFIG));

    await expect(service.createConnectToken({ userId: 'user-1' })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });
});
