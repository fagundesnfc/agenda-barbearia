import { useBarbeariaAtual } from '../../contexts/BarbeariaContext';
import { Bloqueios } from '../../components/Bloqueios';
import { Vazio } from '../../components/ui';

/** Colaborador lança as próprias folgas. */
export function MinhasFolgas() {
  const { barbearia, meuProfissionalId } = useBarbeariaAtual();
  if (!meuProfissionalId) return <Vazio>Seu usuário não está ligado a um profissional.</Vazio>;
  return (
    <div className="pilha" style={{ maxWidth: 640 }}>
      <h1>Minhas folgas</h1>
      <p className="suave">Nesses períodos sua agenda não aparece para os clientes.</p>
      <Bloqueios barbeariaId={barbearia.id} profissionalId={meuProfissionalId} tz={barbearia.timezone} />
    </div>
  );
}
