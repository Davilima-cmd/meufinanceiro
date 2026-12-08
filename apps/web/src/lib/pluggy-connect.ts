/**
 * Carregador do widget Pluggy Connect (https://docs.pluggy.ai).
 *
 * Usa o script oficial da Pluggy via CDN (`pluggy-connect-sdk`), sem nova
 * dependência npm — a CI usa `--frozen-lockfile`, então nada é instalado.
 * O script expõe o construtor global `window.PluggyConnect`:
 * `new PluggyConnect({ connectToken, onSuccess, onError, onClose })`
 * seguido de `.init()`, que abre o widget em um modal.
 *
 * O frontend nunca recebe credenciais da Pluggy (`PLUGGY_CLIENT_ID` /
 * `PLUGGY_CLIENT_SECRET` ficam só no servidor): só o `accessToken`
 * devolvido por `POST /api/open-finance/connect-token`.
 */

export type PluggyConnectItem = {
  id: string;
  [key: string]: unknown;
};

export type PluggyConnectSuccessData = {
  item: PluggyConnectItem;
};

export type PluggyConnectError = {
  message: string;
  code?: string;
  data?: { item: PluggyConnectItem };
};

export type PluggyConnectOptions = {
  /** Connect Token devolvido pela API (válido por 30 min). Obrigatório. */
  connectToken: string;
  /**
   * Mostra os conectores de sandbox na seleção de instituição.
   * Não é para produção (padrão: false). Ative só para testar com
   * bancos de mentira, como o Pluggy Bank.
   */
  includeSandbox?: boolean;
  /** Executado quando um Item é criado/atualizado com sucesso. */
  onSuccess?: (data: PluggyConnectSuccessData) => void | Promise<void>;
  /** Executado em erro geral do widget ou quando o Item não conecta. */
  onError?: (error: PluggyConnectError) => void | Promise<void>;
  /** Executado quando o modal do widget é aberto. */
  onOpen?: () => void | Promise<void>;
  /** Executado quando o modal é fechado (inclusive sem concluir). */
  onClose?: () => void | Promise<void>;
};

export type PluggyConnectInstance = {
  /** Abre o widget. Resolve quando ele é renderizado; rejeita se falhar. */
  init: () => Promise<void>;
  /** Mostra o modal, se estava minimizado. */
  show: () => Promise<void>;
  /** Minimiza o modal, sem fechá-lo. */
  hide: () => Promise<void>;
  /** Destrói a instância e libera os recursos do widget. */
  destroy: () => Promise<void>;
};

export type PluggyConnectConstructor = new (
  options: PluggyConnectOptions,
) => PluggyConnectInstance;

const PLUGGY_CONNECT_SCRIPT_URL =
  'https://cdn.pluggy.ai/pluggy-connect/v2.7.0/pluggy-connect.js';
const PLUGGY_CONNECT_SCRIPT_ID = 'pluggy-connect-sdk';

declare global {
  interface Window {
    PluggyConnect?: PluggyConnectConstructor;
  }
}

let loadPromise: Promise<PluggyConnectConstructor> | null = null;

/**
 * Carrega o script do Pluggy Connect (uma única vez por sessão) e devolve
 * o construtor do widget. Rejeita com mensagem clara se o script não
 * carregar ou se o widget não ficar disponível.
 */
export function loadPluggyConnect(): Promise<PluggyConnectConstructor> {
  if (typeof window === 'undefined') {
    return Promise.reject(
      new Error('Pluggy Connect só pode ser carregado no navegador'),
    );
  }
  if (window.PluggyConnect) {
    return Promise.resolve(window.PluggyConnect);
  }
  if (loadPromise) {
    return loadPromise;
  }

  loadPromise = new Promise<PluggyConnectConstructor>((resolve, reject) => {
    const onLoad = () => {
      if (window.PluggyConnect) {
        resolve(window.PluggyConnect);
      } else {
        loadPromise = null;
        reject(
          new Error(
            'Script do Pluggy Connect carregou, mas o widget não ficou disponível',
          ),
        );
      }
    };
    const onError = () => {
      loadPromise = null;
      reject(
        new Error(
          'Não foi possível carregar o widget Pluggy Connect. Verifique sua conexão e tente novamente.',
        ),
      );
    };

    const existing = document.getElementById(
      PLUGGY_CONNECT_SCRIPT_ID,
    ) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', onLoad);
      existing.addEventListener('error', onError);
      return;
    }

    const script = document.createElement('script');
    script.id = PLUGGY_CONNECT_SCRIPT_ID;
    script.src = PLUGGY_CONNECT_SCRIPT_URL;
    script.async = true;
    script.addEventListener('load', onLoad);
    script.addEventListener('error', onError);
    document.head.appendChild(script);
  });

  return loadPromise;
}
