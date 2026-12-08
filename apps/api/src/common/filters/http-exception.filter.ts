import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';

/** Nome do erro HTTP padrão por status (campo `error` do envelope). */
const REASON_PHRASES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'Bad Request',
  [HttpStatus.UNAUTHORIZED]: 'Unauthorized',
  [HttpStatus.FORBIDDEN]: 'Forbidden',
  [HttpStatus.NOT_FOUND]: 'Not Found',
  [HttpStatus.CONFLICT]: 'Conflict',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'Unprocessable Entity',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Too Many Requests',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'Internal Server Error',
};

/**
 * Envelope de erro padronizado, compatível com o cliente web, que espera
 * `{ statusCode, message, error }` com `message` sempre string
 * (ver `ApiError.fromResponse` em apps/web/src/lib/api.ts).
 *
 * Erros de validação chegam com `message` como array — aqui são unidos em
 * uma única string. Erros não tratados viram 500 genérico, sem vazar
 * detalhes internos (o erro original vai para o log do servidor).
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      let message: string;
      let error: string | undefined;
      if (typeof body === 'string') {
        message = body;
      } else {
        const rawMessage = (body as { message?: unknown }).message;
        if (typeof rawMessage === 'string') {
          message = rawMessage;
        } else if (Array.isArray(rawMessage)) {
          message = rawMessage.map((item) => String(item)).join('; ');
        } else {
          message = exception.message;
        }
        error = (body as { error?: unknown }).error as string | undefined;
      }
      response.status(status).json({
        statusCode: status,
        message,
        error: error ?? REASON_PHRASES[status] ?? 'Error',
      });
      return;
    }

    console.error(
      `[${request?.method ?? '?'} ${request?.url ?? '?'}] Erro interno não tratado:`,
      exception,
    );
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Erro interno do servidor',
      error: 'Internal Server Error',
    });
  }
}
