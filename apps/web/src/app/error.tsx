'use client';

/**
 * Fronteira de erro do App Router.
 *
 * Sem este arquivo, uma exceção em qualquer tela virava página branca: o
 * usuário perdia o conteúdo, o menu e o caminho de volta, sem saber o que
 * aconteceu. Aqui a tela continua dentro da identidade do app e oferece duas
 * saídas — tentar de novo (o erro pode ser de rede, temporário) e voltar ao
 * painel.
 */
import { useEffect } from 'react';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // O stack completo já vai para o console do navegador; num app que roda no
    // cliente é a única trilha disponível quando o Sentry não está ligado.
    console.error('[app] erro de renderização', error);
  }, [error]);

  return (
    <div className="boot" role="alert">
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24 }}>Algo saiu do previsto</h1>
      <p className="page-description" style={{ maxWidth: 420, textAlign: 'center' }}>
        Não conseguimos mostrar esta tela. Seus dados continuam salvos — tente novamente ou volte
        para a visão geral.
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="button button-primary" onClick={reset} type="button">
          Tentar de novo
        </button>
        <a className="button button-ghost" href="/">
          Ir para o painel
        </a>
      </div>
    </div>
  );
}
