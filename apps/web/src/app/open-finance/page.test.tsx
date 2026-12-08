import { test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/lib/api', () => ({
  api: {
    getConnections: vi.fn(),
    getAccounts: vi.fn(),
    createConnectToken: vi.fn(),
  },
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

vi.mock('@/lib/pluggy-connect', () => ({
  loadPluggyConnect: vi.fn(),
}));

vi.mock('@/contexts/auth-context', () => ({
  useAuth: vi.fn(),
  apiErrorMessage: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/open-finance',
}));

import { api, ApiError } from '@/lib/api';
import { loadPluggyConnect } from '@/lib/pluggy-connect';
import { useAuth } from '@/contexts/auth-context';
import type { PluggyConnectOptions } from '@/lib/pluggy-connect';
import OpenFinancePage from './page';

const mockGetConnections = vi.mocked(api.getConnections);
const mockGetAccounts = vi.mocked(api.getAccounts);
const mockCreateConnectToken = vi.mocked(api.createConnectToken);
const mockLoadPluggyConnect = vi.mocked(loadPluggyConnect);
const mockUseAuth = vi.mocked(useAuth);

const user = {
  id: 'u-1',
  email: 'ana@email.com',
  name: 'Ana',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
} as never;

const mockInit = vi.fn().mockResolvedValue(undefined);
const mockDestroy = vi.fn().mockResolvedValue(undefined);
let capturedOptions: PluggyConnectOptions | null = null;

/** Widget falso: captura as opções e deixa os callbacks serem disparados no teste. */
class FakePluggyConnect {
  init = mockInit;
  destroy = mockDestroy;
  constructor(options: PluggyConnectOptions) {
    capturedOptions = options;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  capturedOptions = null;
  mockGetConnections.mockResolvedValue([]);
  mockGetAccounts.mockResolvedValue([]);
  mockCreateConnectToken.mockResolvedValue({ accessToken: 'tok-pluggy-123' });
  mockLoadPluggyConnect.mockResolvedValue(FakePluggyConnect as never);
  mockUseAuth.mockReturnValue({
    user,
    isLoading: false,
    hideValues: false,
    setHideValues: vi.fn(),
    logout: vi.fn(),
  } as never);
});

async function openPluggyButton() {
  render(<OpenFinancePage />);
  const button = await waitFor(() =>
    screen.getByRole('button', { name: 'Conectar conta com a Pluggy' }),
  );
  fireEvent.click(button);
  return button;
}

test('exibe a seção para conectar conta real com a Pluggy', async () => {
  render(<OpenFinancePage />);

  await waitFor(() =>
    screen.getByRole('heading', { name: 'Conectar conta real' }),
  );
  screen.getByRole('button', { name: 'Conectar conta com a Pluggy' });
});

test('abre o widget Pluggy Connect com o token devolvido pela API', async () => {
  await openPluggyButton();

  await waitFor(() => expect(mockCreateConnectToken).toHaveBeenCalled());
  await waitFor(() => expect(mockLoadPluggyConnect).toHaveBeenCalled());
  await waitFor(() => expect(mockInit).toHaveBeenCalled());
  expect(capturedOptions?.connectToken).toBe('tok-pluggy-123');
  expect(capturedOptions?.includeSandbox).toBe(false);
});

test('mostra sucesso quando o widget conecta a conta', async () => {
  await openPluggyButton();

  await waitFor(() => expect(capturedOptions).not.toBeNull());
  capturedOptions?.onSuccess?.({ item: { id: 'item-1' } });

  await waitFor(() => screen.getByText('Conta conectada com sucesso'));
});

test('mostra mensagem clara quando a Pluggy não está configurada na API (503)', async () => {
  mockCreateConnectToken.mockRejectedValue(
    new ApiError('Integração Pluggy não configurada', 503),
  );

  await openPluggyButton();

  await waitFor(() =>
    screen.getByText(/Integração Pluggy não configurada no servidor/),
  );
  expect(mockLoadPluggyConnect).not.toHaveBeenCalled();
});

test('mostra o erro do widget sem travar a página', async () => {
  await openPluggyButton();

  await waitFor(() => expect(capturedOptions).not.toBeNull());
  capturedOptions?.onError?.({ message: 'Falha na instituição' });

  await waitFor(() => screen.getByText('Falha na instituição'));
});

test('fechar o widget sem concluir não mostra erro', async () => {
  const button = await openPluggyButton();

  await waitFor(() => expect(capturedOptions).not.toBeNull());
  capturedOptions?.onClose?.();

  await waitFor(() =>
    expect(button.textContent).toBe('Conectar conta com a Pluggy'),
  );
  expect(screen.queryByRole('status')).toBeNull();
});
