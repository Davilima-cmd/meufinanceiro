import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Cliente da API da Pluggy (Open Finance).
 *
 * Fluxo documentado em https://docs.pluggy.ai (Authentication / Quick Start):
 * 1. `POST /auth` com `clientId` e `clientSecret` devolve uma API Key
 *    (válida por 2h).
 * 2. `POST /connect_token` com o header `X-API-KEY` devolve o Connect Token
 *    (`accessToken`, válido por 30 min), usado pelo widget Pluggy Connect.
 *
 * `clientId` e `clientSecret` nunca saem do servidor: o frontend recebe
 * apenas o Connect Token, de escopo limitado. Sem novas dependências — usa o
 * `fetch` global do Node. A API Key é obtida a cada chamada (não há cache):
 * o custo é uma requisição a mais por token, em troca de nenhuma expiração
 * para gerenciar.
 */
@Injectable()
export class PluggyService {
  private readonly logger = new Logger(PluggyService.name);
  private readonly apiUrl: string;

  constructor(private readonly config: ConfigService) {
    const configured = config.get<string>('PLUGGY_API_URL')?.trim();
    this.apiUrl = (configured || 'https://api.pluggy.ai').replace(/\/$/, '');
  }

  /**
   * Cria um Connect Token da Pluggy para o usuário autenticado.
   *
   * `clientUserId` vincula o token ao usuário no app; quando omitido, usa o
   * id do usuário autenticado. `itemId` só é enviado para atualizar um Item
   * existente no widget.
   */
  async createConnectToken(input: {
    userId: string;
    clientUserId?: string;
    itemId?: string;
  }): Promise<{ accessToken: string }> {
    const clientId = this.config.get<string>('PLUGGY_CLIENT_ID')?.trim();
    const clientSecret = this.config
      .get<string>('PLUGGY_CLIENT_SECRET')
      ?.trim();

    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException(
        'Integração Pluggy não configurada: defina PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET',
      );
    }

    const apiKey = await this.createApiKey(clientId, clientSecret);

    const options: Record<string, unknown> = {
      clientUserId: input.clientUserId ?? input.userId,
    };
    const webhookUrl = this.config.get<string>('PLUGGY_WEBHOOK_URL')?.trim();
    if (webhookUrl) {
      options.webhookUrl = webhookUrl;
    }

    const body: Record<string, unknown> = { options };
    if (input.itemId) {
      body.itemId = input.itemId;
    }

    const data = await this.postToPluggy(
      '/connect_token',
      apiKey,
      body,
      'Falha ao criar o Connect Token da Pluggy',
    );
    if (typeof data.accessToken !== 'string' || !data.accessToken) {
      throw new BadGatewayException(
        'Resposta inválida da Pluggy ao criar o Connect Token',
      );
    }
    return { accessToken: data.accessToken };
  }

  /** Autentica na Pluggy e devolve a API Key (válida por 2h). */
  private async createApiKey(
    clientId: string,
    clientSecret: string,
  ): Promise<string> {
    const data = await this.postToPluggy(
      '/auth',
      null,
      { clientId, clientSecret },
      'Falha ao autenticar na Pluggy',
    );
    if (typeof data.apiKey !== 'string' || !data.apiKey) {
      throw new BadGatewayException(
        'Resposta inválida da Pluggy na autenticação',
      );
    }
    return data.apiKey;
  }

  /**
   * POST JSON na API da Pluggy. Erros de rede e respostas não-2xx viram
   * `BadGatewayException` com mensagem genérica — o corpo da resposta do
   * provedor nunca é repassado ao cliente.
   */
  private async postToPluggy(
    path: string,
    apiKey: string | null,
    body: unknown,
    errorMessage: string,
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers['X-API-KEY'] = apiKey;
    }

    let res: Response;
    try {
      res = await fetch(`${this.apiUrl}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    } catch {
      throw new BadGatewayException('Falha de comunicação com a Pluggy');
    }

    if (!res.ok) {
      this.logger.warn(`Pluggy ${path} falhou (HTTP ${res.status})`);
      throw new BadGatewayException(errorMessage);
    }

    try {
      return (await res.json()) as Record<string, unknown>;
    } catch {
      throw new BadGatewayException('Resposta inválida da Pluggy');
    }
  }
}
