import { Navigate, Route, Routes } from 'react-router-dom';
import { BarbeariaProvider } from '../../contexts/BarbeariaContext';
import { PainelLayout } from './PainelLayout';
import { NovaBarbearia } from './NovaBarbearia';
import { Agenda } from './Agenda';
import { Profissionais } from './Profissionais';
import { ProfissionalDetalhe } from './ProfissionalDetalhe';
import { Servicos } from './Servicos';
import { Equipe } from './Equipe';
import { Configuracoes } from './Configuracoes';
import { MinhasFolgas } from './MinhasFolgas';
import { Clientes } from './Clientes';
import { Financeiro } from './Financeiro';
import { Comissoes } from './Comissoes';
import { Mais } from './Mais';
import { Assinatura } from './Assinatura';
import { Fila } from './Fila';
import { Planos } from './Planos';
import { Avaliacoes } from './Avaliacoes';
import { Dashboard } from './Dashboard';
import { Relatorios } from './Relatorios';

/** Rotas do painel (carregadas sob demanda a partir de App.tsx). */
export function RotasPainel() {
  return (
    <BarbeariaProvider>
      <Routes>
        <Route element={<PainelLayout />}>
          <Route index element={<Navigate to="inicio" replace />} />
          <Route path="inicio" element={<Dashboard />} />
          <Route path="relatorios" element={<Relatorios />} />
          <Route path="nova-barbearia" element={<NovaBarbearia />} />
          <Route path="agenda" element={<Agenda />} />
          <Route path="folgas" element={<MinhasFolgas />} />
          <Route path="profissionais" element={<Profissionais />} />
          <Route path="profissionais/:id" element={<ProfissionalDetalhe />} />
          <Route path="servicos" element={<Servicos />} />
          <Route path="equipe" element={<Equipe />} />
          <Route path="configuracoes" element={<Configuracoes />} />
          <Route path="clientes" element={<Clientes />} />
          <Route path="financeiro" element={<Financeiro />} />
          <Route path="comissoes" element={<Comissoes />} />
          <Route path="mais" element={<Mais />} />
          <Route path="assinatura" element={<Assinatura />} />
          <Route path="fila" element={<Fila />} />
          <Route path="planos" element={<Planos />} />
          <Route path="avaliacoes" element={<Avaliacoes />} />
          <Route path="*" element={<Navigate to="agenda" replace />} />
        </Route>
      </Routes>
    </BarbeariaProvider>
  );
}
