import { Link } from 'react-router-dom';
import { useBarbearia } from '../../contexts/BarbeariaContext';
import { itensDoMenu } from './PainelLayout';

/** No celular, a barra de baixo mostra só os atalhos principais; o resto fica aqui. */
export function Mais() {
  const { ehDono, meuProfissionalId } = useBarbearia();
  const itens = itensDoMenu(ehDono, meuProfissionalId).filter((i) => !i.principal);

  return (
    <div className="pilha" style={{ maxWidth: 560 }}>
      <h1 style={{ margin: 0 }}>Mais</h1>
      <div className="card">
        <ul className="lista">
          {itens.map((i) => (
            <li key={i.para}>
              <Link className="item-lista" to={`/painel/${i.para}`}>
                <span><span aria-hidden="true">{i.icone}</span> {i.rotulo}</span>
                <span className="suave" aria-hidden="true">›</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
