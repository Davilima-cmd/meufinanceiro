/**
 * 404 do App Router.
 *
 * Antes, um endereço errado caía na página padrão do Next, fora da identidade
 * do app e sem caminho de volta.
 */
import Link from 'next/link';
import { BrandMark } from '@/components/brand';

export default function NotFound() {
  return (
    <div className="boot">
      <BrandMark size={48} />
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24 }}>Página não encontrada</h1>
      <p className="page-description" style={{ maxWidth: 420, textAlign: 'center' }}>
        O endereço que você abriu não existe neste app. Talvez o link esteja incompleto ou a tela
        tenha sido renomeada.
      </p>
      <Link className="button button-primary" href="/">
        Voltar para o painel
      </Link>
    </div>
  );
}
