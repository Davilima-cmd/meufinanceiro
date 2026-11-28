'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { MfaSetup } from '@/components/mfa-setup';
import { Badge, Card, PageHeader } from '@/components/ui';
import { API_BASE, hasConfiguredApi } from '@/lib/api';
import { fileNameFor, mimeFor } from '@/lib/export';
import { initialOf } from '@/lib/format';
import { useFinance } from '@/lib/store';

export default function SettingsPage() {
  const {
    snapshot,
    session,
    signOut,
    resetDemo,
    setHideValues,
    toggleTheme,
    deleteAccountPermanently,
    exportMyData,
  } = useFinance();
  const router = useRouter();
  const [notice, setNotice] = useState('');
  // Exclusão é irreversível: o formulário só aparece depois de o usuário pedir,
  // e ainda exige a senha atual (a API não aceita só a sessão).
  const [showDelete, setShowDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  /** Baixa o JSON com todos os dados da conta (portabilidade). */
  async function handleExport() {
    setExporting(true);
    setNotice('');
    const json = await exportMyData();
    setExporting(false);
    if (!json) {
      setNotice('Não foi possível gerar a exportação. Tente novamente.');
      return;
    }
    const blob = new Blob([json], { type: mimeFor('json') });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileNameFor('json', 'meus-dados');
    anchor.click();
    // Libera o blob: sem isto o arquivo fica preso na memória da aba.
    URL.revokeObjectURL(url);
    setNotice('Exportação gerada: o arquivo foi baixado.');
  }

  async function handleDelete(event: React.FormEvent) {
    event.preventDefault();
    setDeleteError('');
    setDeleting(true);
    const failure = await deleteAccountPermanently(deletePassword);
    setDeleting(false);
    if (failure) {
      setDeleteError(failure);
      return;
    }
    // A sessão já foi encerrada pelo store; a tela de login explica o que houve.
    router.replace('/login');
  }
  // O estado do segundo fator aparece aqui e muda nesta própria tela (ativar ou
  // desativar). Guardar no componente evita depender de refazer a sessão: a
  // resposta da API já diz o estado novo.
  const [mfaEnabled, setMfaEnabled] = useState<boolean | null>(null);

  const user = session?.user;
  const isMfaEnabled = mfaEnabled ?? Boolean(user?.mfaEnabled);

  return (
    <AppShell>
      <PageHeader
        eyebrow="Preferências"
        title="Configurações"
        description="Aparência, privacidade dos valores e informações da sessão."
      />

      <div className="settings-grid">
        <Card>
          <div className="card-heading">
            <div>
              <h2>Aparência</h2>
              <p>Ajustes salvos neste navegador</p>
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong>Tema escuro</strong>
              <small>Alterna entre escuro e claro</small>
            </div>
            <button
              aria-label="Alternar tema"
              aria-pressed={snapshot.settings.theme === 'dark'}
              className={`switch ${snapshot.settings.theme === 'dark' ? 'is-on' : ''}`}
              onClick={toggleTheme}
              role="switch"
              type="button"
            />
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong>Ocultar valores</strong>
              <small>Mostra •••• no lugar dos saldos, útil em lugares públicos</small>
            </div>
            <button
              aria-label="Ocultar valores"
              aria-pressed={snapshot.settings.hideValues}
              className={`switch ${snapshot.settings.hideValues ? 'is-on' : ''}`}
              onClick={() => setHideValues(!snapshot.settings.hideValues)}
              role="switch"
              type="button"
            />
          </div>
        </Card>

        <Card>
          <div className="card-heading">
            <div>
              <h2>Sessão</h2>
              <p>Quem está usando este painel</p>
            </div>
            <Badge tone={session?.mode === 'demo' ? 'warning' : 'positive'}>
              {session?.mode === 'demo' ? 'demonstração' : 'API'}
            </Badge>
          </div>
          <div className="partner-row">
            <span aria-hidden="true" className="avatar">
              {initialOf(user?.name ?? '?')}
            </span>
            <span className="user-copy">
              <strong>{user?.name}</strong>
              <small>{user?.email}</small>
            </span>
          </div>
          <div className="stack" style={{ gap: 10, marginTop: 16 }}>
            <div className="mini-stat">
              <span>Modo</span>
              <strong>{session?.mode === 'demo' ? 'Dados de exemplo locais' : 'API real'}</strong>
            </div>
            <div className="mini-stat">
              <span>API configurada</span>
              <strong>{hasConfiguredApi() ? API_BASE : 'padrão local'}</strong>
            </div>
            <div className="entity-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="button button-ghost" onClick={() => void signOut()} type="button">
                Sair
              </button>
              {session?.mode === 'demo' ? (
                <button
                  className="button button-danger"
                  onClick={() => {
                    resetDemo();
                    setNotice('Dados de demonstração restaurados.');
                    window.setTimeout(() => setNotice(''), 2500);
                  }}
                  type="button"
                >
                  Restaurar dados de exemplo
                </button>
              ) : null}
            </div>
          </div>
        </Card>

        <Card>
          <div className="card-heading">
            <div>
              <h2>Privacidade e dados</h2>
              <p>Modelo de segurança do produto</p>
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong>Contas privadas por padrão</strong>
              <small>Todo compartilhamento é explícito e reversível a qualquer momento</small>
            </div>
            <Badge tone="positive">ativo</Badge>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong>Valores em centavos</strong>
              <small>Sem arredondamento: cálculos feitos com inteiros</small>
            </div>
            <Badge tone="accent">inteiro</Badge>
          </div>
          {session?.mode === 'api' ? (
            <MfaSetup enabled={isMfaEnabled} onChanged={setMfaEnabled} />
          ) : (
            <div className="settings-row">
              <div className="settings-row-copy">
                <strong>Autenticação de dois fatores</strong>
                <small>Disponível apenas em contas reais: no modo demonstração não há login.</small>
              </div>
              <Badge tone="neutral">indisponível</Badge>
            </div>
          )}
          <div className="settings-row">
            <div className="settings-row-copy">
              {/* O texto anterior prometia cifragem de "documento, conta e chave
                  Pix" — campos que nem existem no banco. Aqui está o que o
                  código realmente faz. */}
              <strong>Seus dados são criptografados</strong>
              <small>
                Os identificadores do provedor bancário são guardados com AES-256-GCM; a senha usa
                argon2 e a sessão fica em cookie HttpOnly, fora do alcance de scripts da página.
              </small>
            </div>
            <Badge tone="positive">ativo</Badge>
          </div>
        </Card>

        <Card>
          <div className="card-heading">
            <div>
              <h2>Seus dados</h2>
              <p>Portabilidade e exclusão (LGPD, art. 18)</p>
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong>Baixar uma cópia</strong>
              <small>
                JSON com contas, lançamentos, orçamentos, metas, patrimônio e recorrências
              </small>
            </div>
            <button
              className="button button-ghost"
              disabled={exporting}
              onClick={() => void handleExport()}
              type="button"
            >
              {exporting ? 'Gerando…' : 'Exportar'}
            </button>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong>Excluir minha conta</strong>
              <small>
                Apaga a conta e todo o histórico. A ação é irreversível e encerra as sessões
                abertas.
              </small>
            </div>
            {session?.mode === 'api' ? (
              <button
                aria-expanded={showDelete}
                className="button button-danger"
                onClick={() => {
                  setShowDelete((current) => !current);
                  setDeleteError('');
                }}
                type="button"
              >
                {showDelete ? 'Cancelar' : 'Excluir conta'}
              </button>
            ) : (
              <Badge tone="neutral">só em conta real</Badge>
            )}
          </div>
          {showDelete && session?.mode === 'api' ? (
            <form className="stack" onSubmit={handleDelete} style={{ gap: 10, marginTop: 8 }}>
              <label className="field">
                <span>Confirme com sua senha</span>
                <input
                  autoComplete="current-password"
                  className="input"
                  onChange={(event) => setDeletePassword(event.target.value)}
                  required
                  type="password"
                  value={deletePassword}
                />
              </label>
              {deleteError ? <p className="form-error">{deleteError}</p> : null}
              <p className="page-description">
                Todos os lançamentos, contas, metas e conexões bancárias serão apagados. Não há como
                desfazer.
              </p>
              <button className="button button-danger" disabled={deleting} type="submit">
                {deleting ? 'Excluindo…' : 'Excluir definitivamente'}
              </button>
            </form>
          ) : null}
        </Card>
      </div>

      {notice ? (
        <div className="toast" role="status">
          {notice}
        </div>
      ) : null}
    </AppShell>
  );
}
