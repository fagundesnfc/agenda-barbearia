# 💈 Agenda Barbearia

Sistema de agendamento e gestão para barbearias no modelo SaaS: várias barbearias usam o mesmo sistema, e cada uma tem o próprio link público de agendamento (ex.: `/b/navalha-de-ouro`).

- **Front-end:** React + Vite + TypeScript, mobile-first, publicado de graça no GitHub Pages.
- **Back-end:** Supabase (Postgres, Auth, Row Level Security, Realtime), no plano gratuito.
- **Cliente final:** não instala app nem cria conta. Agenda só com nome e WhatsApp.
- Português do Brasil, valores em R$ e fuso `America/Sao_Paulo` (configurável por barbearia).

## Status das fases

| Fase | Conteúdo | Status |
|---|---|---|
| 1 | Banco + autenticação + cadastro de barbearia, profissionais e serviços + agendamento público + agenda | ✅ pronta |
| 2 | CRM, financeiro e comissões | ✅ pronta |
| Extra | Assinatura no Asaas (R$ 9,90 no 1º mês, depois R$ 49,90) e indicação com mês grátis | ✅ pronta |
| Novidades | Fila por ordem de chegada, reagendar pelo link, avaliações, fotos, lista de espera, pacotes e assinaturas dos clientes, sinal via Pix, visual novo | ✅ pronta |
| 3 | WhatsApp automático (lembretes e reativação) | ⏳ |
| 4 | Upsell e relatórios | ⏳ |

### O que a Fase 1 entrega

**Página pública** (`/b/:slug`), sem login:
- Fluxo em 4 passos: serviço(s) → profissional (ou "sem preferência") → dia e horário → nome e WhatsApp.
- Só aparecem horários realmente livres, respeitando:
  - expediente e almoço de cada profissional;
  - bloqueios (folgas, férias, feriados);
  - duração e preço do serviço, inclusive valores próprios de cada profissional;
  - antecedência mínima e janela máxima de dias.
- **Atualização em tempo real**: se outra pessoa reservar o horário enquanto o cliente decide, ele some da tela e o cliente é avisado.
- **Sem horário duplicado, garantido no banco**: uma *exclusion constraint* do Postgres recusa dois agendamentos sobrepostos para o mesmo profissional, mesmo que cheguem no mesmo instante.
- Link do agendamento (`/a/:token`) para o cliente confirmar, cancelar (até o prazo configurado) ou adicionar à agenda do celular.

**Painel** (`/painel`), com login:
- Cadastro da barbearia com escolha do endereço do link.
- **Agenda do dia**: colunas por profissional, agendamento de balcão/encaixe com busca de cliente, mudança de status (confirmado, atendido, faltou, cancelado) e atualização em tempo real.
- **Profissionais**: dados, serviços que realizam (com preço/duração próprios), horário por dia da semana com várias faixas (intervalo de almoço) e bloqueios.
- **Serviços**: preço, duração, ativo/inativo e ordem.
- **Equipe**: convite por link, papéis dono/colaborador e vínculo com o profissional.
- **Ajustes**: dados da barbearia, cor, regras da agenda, feriados e o link para divulgar.

**Papéis:**
- **Dono:** vê e gerencia tudo da barbearia.
- **Colaborador:** vê só a própria agenda, os clientes que atende e as próprias folgas.

O isolamento é feito por RLS no banco, não só escondendo telas no front.

---

### O que a Fase 2 entrega

**Fechamento do atendimento:** ao tocar em *Atendido* na agenda, informa-se o valor pago (com desconto ou cortesia, se houver) e a forma de pagamento (Pix, dinheiro, débito, crédito). O banco lança a entrada no caixa e calcula a comissão na hora. *Desfazer* remove os dois, e *Corrigir pagamento* ajusta valor e forma.

**Clientes (CRM)** (`/painel/clientes`):
- Lista com busca por nome ou WhatsApp, número de visitas, total gasto, última visita e próximo horário.
- Filtros: **Sumidos** (sem voltar há 30/45/60/90 dias e sem horário marcado), **Aniversariantes do mês** e **Novos**.
- Ficha do cliente com histórico, ticket médio, faltas, observações e data de nascimento.
- Botão de WhatsApp com mensagem pronta de "sentimos sua falta" ou de aniversário, respeitando quem não quer promoções.
- O colaborador vê só os clientes que ele atende.

**Financeiro** (`/painel/financeiro`, só o dono):
- Mês a mês: entradas, saídas, saldo, ticket médio e número de atendimentos.
- Gráficos de entradas por forma de pagamento, atendimentos por profissional e saídas por categoria.
- Lançamentos manuais (aluguel, produtos, venda de produto etc.).
- Entradas de atendimento só mudam pela agenda, então o caixa sempre bate com os atendimentos.

**Comissões** (`/painel/comissoes`):
- % padrão por profissional, com % opcional por serviço (em *Profissionais*).
- Calculada sobre o valor pago: desconto reduz a comissão.
- Períodos rápidos (esta semana, semana passada, este mês, mês passado) ou datas livres.
- O dono registra o pagamento, que vira uma saída no caixa. Para estornar, basta apagar essa saída no Financeiro.
- Comissão já paga impede desfazer o atendimento, para não gerar diferença.
- O colaborador vê só as próprias comissões, em *Minhas comissões*.

No celular, a barra de baixo mostra Agenda, Clientes, Financeiro e Comissões. O resto fica em **Mais**.

### Assinatura e indicação

- Barbearia nova tem **7 dias** para configurar e pagar. Depois disso o painel pausa (só a tela *Assinatura* abre). A página de agendamento dos clientes continua no ar.
- **1º mês:** cobrança avulsa de R$ 9,90 no Asaas, com Pix, cartão ou boleto. Quando ela é paga, o sistema cria sozinho a **mensalidade de R$ 49,90**, que vence 1 mês depois. O Asaas não permite mudar o valor de uma assinatura pela API, por isso o 1º mês é separado.
- **Indicação:** cada barbearia tem um código e um link (`/?indicacao=CÓDIGO`). A indicada paga normalmente o 1º mês de R$ 9,90. Quando ela paga a **primeira mensalidade de R$ 49,90**, quem indicou ganha **1 mês grátis**: a próxima mensalidade dela é pulada no Asaas. O limite é de **3 meses grátis por barbearia**.
- Barbearias que já existiam antes desta atualização ficam **isentas**. Para isentar outra: *Table Editor → assinaturas → status = `isenta`*.
- Os preços cobrados ficam nos segredos das funções. Se mudar, ajuste também `web/src/lib/assinatura.ts`, que é o preço mostrado no site.

### Novidades (dezembro de 2026)

**Fila por ordem de chegada**
- Cada profissional escolhe como atende: *só agenda*, *só ordem de chegada* ou *os dois*. O próprio barbeiro muda na tela **Fila**; o dono muda de qualquer um em *Profissionais*.
- Quem atende só por ordem de chegada some dos horários do agendamento online.
- O cliente entra na fila pelo link `/b/<slug>/fila` (ou pelo QR Code da porta) e acompanha a posição e a espera estimada no celular. Quando é chamado, a página avisa e o celular vibra.
- A equipe adiciona quem chegou no balcão, chama o próximo e inicia o atendimento. Isso cria um agendamento "agora" (origem *fila*), que é fechado na agenda como os outros, então caixa e comissão continuam certos.

**Agendamento e página pública**
- Página da barbearia com capa, logo, nota média, WhatsApp, Instagram e "Como chegar", e abas de Serviços (com foto), Equipe (com portfólio), Fotos, Avaliações e Planos.
- **Trocar horário pelo link**, dentro do mesmo prazo do cancelamento. O horário antigo fica como cancelado e aponta para o novo.
- **Lista de espera:** sem horário bom no dia, o cliente deixa o nome. Na agenda aparece o botão *Lista de espera* do dia, com mensagem pronta de "abriu um horário". Quem consegue agendar sai da lista sozinho.
- **Avaliações:** depois do atendimento, o cliente dá a nota de 1 a 5 pelo mesmo link. Na agenda há o botão *Pedir avaliação*. O dono responde ou esconde em *Avaliações*.
- **Agendamento online pode ser desligado** em *Ajustes* (época de só ordem de chegada, por exemplo).

**Sinal via Pix**
- Em *Ajustes → Sinal via Pix*: porcentagem ou valor fixo e a chave Pix da barbearia.
- O cliente vê o Pix copia-e-cola e o QR no link do agendamento. O dinheiro vai **direto para a conta da barbearia**, sem passar pelo sistema. A equipe marca *Recebi o Pix* no agendamento. Ao fechar o atendimento, o sinal já pago é somado ao valor.

**Pacotes e assinaturas dos clientes** (tela *Planos*)
- *Pacote:* N atendimentos em X dias. *Assinatura:* ilimitado (ou N) por X dias. Pode valer só para alguns serviços.
- A venda lança a entrada no caixa. Ao fechar o atendimento com a forma **Plano**, não entra dinheiro de novo e o uso é descontado. A comissão é calculada sobre o preço de tabela do serviço.
- Renovar = vender de novo. A tela mostra quem está para vencer, com mensagem pronta no WhatsApp.

**Fotos:** as fotos ficam no Storage do Supabase (bucket `fotos`, criado pela migration). O celular reduz a foto antes de enviar, para economizar espaço.

> QR Codes (fila e Pix) são gerados no próprio aparelho por `web/src/lib/qrcode.ts`, sem depender de serviço de fora.

## Estrutura

```
supabase/
  migrations/        SQL versionado (aplicar em ordem)
  seed.sql           dados de exemplo: "Barbearia Navalha de Ouro"
  tests/             testes de segurança (RLS) e de regras da agenda
scripts/
  test-db.sh         roda migrations + seed + testes num Postgres local
  db-local/          simulação mínima do Supabase para esses testes
web/                 app React (Vite)
.github/workflows/   deploy no GitHub Pages e testes automáticos
```

---

## 1. Configurar o Supabase

1. Crie um projeto em [supabase.com](https://supabase.com) (plano Free). Na região, escolha **South America (São Paulo)**.
2. Aplique as migrations, **em ordem**, por um destes caminhos:
   - **SQL Editor (mais simples):** abra cada arquivo de `supabase/migrations/` em ordem de nome, cole e clique em *Run*.
   - **Atualizando um projeto que já roda a Fase 1?** Rode só os arquivos novos, na ordem: `…000400_permissoes.sql` (pode repetir sem problema) e `…000500_fase2_crm_financeiro.sql` (**uma vez só**).
   - **Supabase CLI:**

     ```bash
     npx supabase init
     ```

     ```bash
     npx supabase link --project-ref SEU_PROJECT_REF
     ```

     ```bash
     npx supabase db push
     ```

     Se o `init` perguntar, mantenha a pasta `supabase/migrations` existente.
3. **Dados de exemplo (opcional):** rode `supabase/seed.sql` no SQL Editor. Ele tenta criar os usuários de teste. Se o Supabase recusar, crie à mão em *Authentication → Users → Add user* (marque *Auto Confirm User*) e rode o seed de novo:
   - `dono@demo.local` / `demo1234`
   - `colaborador@demo.local` / `demo1234`
4. Em **Authentication → URL Configuration**:
   - *Site URL:* `https://fagundesnfc.github.io/agenda-barbearia/`
   - *Redirect URLs:* `https://fagundesnfc.github.io/agenda-barbearia/**` e `http://localhost:5173/**`
5. Em **Authentication → Providers → Email**, deixe *Confirm email* ligado em produção. Para testar rápido, pode desligar.
6. Em **Project Settings → API**, copie a *Project URL* e a chave *anon / publishable*.

> A chave `anon` é pública por design (vai no JavaScript do site). Quem protege os dados é o RLS. **Nunca** coloque a chave `service_role` no front-end.

## 1b. Ligar o pagamento (Asaas)

1. Rode a migration `…000600_assinatura_indicacao.sql` no SQL Editor (**uma vez só**).
2. No Asaas, em *Integrações → Chaves de API*, gere a chave. Para testar, use uma conta do **Sandbox** (sandbox.asaas.com).
3. No Supabase, em **Edge Functions → Secrets**, crie:
   - `ASAAS_API_KEY`: a chave do passo 2
   - `ASAAS_AMBIENTE`: `sandbox` para testar ou `producao` para cobrar de verdade
   - `ASAAS_WEBHOOK_TOKEN`: uma senha longa que você inventa (vai no passo 5)
   - `PRECO_PRIMEIRO_MES`: `9.90` e `PRECO_MENSAL`: `49.90` (opcionais)
4. Em **Edge Functions → Deploy a new function → Via Editor**, crie duas funções, colando o código:
   - `assinar` ← `supabase/functions/assinar/index.ts`
   - `asaas-webhook` ← `supabase/functions/asaas-webhook/index.ts`. Nesta, **desligue "Verify JWT"**, porque quem chama é o Asaas.
5. No Asaas, em *Integrações → Webhooks → Adicionar*:
   - URL: `https://SEU-PROJETO.supabase.co/functions/v1/asaas-webhook`
   - Token de autenticação: o mesmo `ASAAS_WEBHOOK_TOKEN`
   - Eventos: **Cobranças**, **Assinaturas** e **Checkout** (todos). Deixe o webhook ativo, com fila ligada.

## 1c. Atualizar com as novidades (dezembro de 2026)

Rode no **SQL Editor** do Supabase, **uma vez cada, nesta ordem**:

1. `supabase/migrations/20261208000100_fotos_avaliacoes_reagendar.sql`
2. `supabase/migrations/20261208000200_fila_e_lista_espera.sql`
3. `supabase/migrations/20261208000300_planos_clientes.sql`
4. `supabase/migrations/20261208000400_sinal_pix_e_vitrine.sql`

Depois confira em **Storage** que apareceu o bucket `fotos` (público). As Edge Functions do Asaas não mudam.

### Pix do barbeiro e convite com 1º mês grátis

Rode `…000500_pix_profissional.sql` e `…000600_convites.sql` no SQL Editor. O segundo mostra no final o **link de convite** (até 20 barbearias, 30 dias grátis). Depois, atualize a função `assinar` (Edge Functions → assinar → colar o código novo → Deploy) e ligue no webhook do Asaas os eventos de **Assinaturas** e **Checkout**.

- Link normal: `https://fagundesnfc.github.io/agenda-barbearia/` (1º mês de entrada)
- Link de convidadas: o que aparece em `select * from public.links_convite;`
- Novo convite: `insert into public.convites_assinatura (descricao, limite) values ('Turma 2', 10);`

### Sinal para entrar na fila

Rode `…20261210000100_sinal_fila.sql` no SQL Editor (uma vez). Depois, em **Configurações → Sinal via Pix → Para entrar na fila**, a barbearia escolhe: sem sinal, % do valor ou valor fixo (usa a mesma chave Pix). Quem entra pela fila do link fica em **Esperando o Pix** até a equipe tocar em **Recebi o Pix** (ou **Liberar sem sinal**) na tela da Fila; a ordem conta a partir daí. Quem é colocado pelo balcão não paga sinal.

### Uma fila para cada barbeiro

Rode `…20261210000200_fila_por_barbeiro.sql` no SQL Editor (uma vez). Cada barbeiro que atende por ordem de chegada passa a ter a sua fila: o cliente escolhe o barbeiro ao entrar (com um só, vai direto), a página mostra a fila de cada um e o painel separa as filas por barbeiro.

## 2. Rodar localmente

Precisa de Node.js 20 ou mais novo.

```bash
cd web
```

```bash
npm install
```

```bash
cp .env.example .env.local
```

Edite `web/.env.local` com a URL e a chave anon do seu projeto e rode:

```bash
npm run dev
```

Abra `http://localhost:5173/`:
- `/b/navalha-de-ouro` → página pública da barbearia de exemplo;
- `/entrar` → painel (use `dono@demo.local` / `demo1234`, ou crie sua conta).

Outros comandos (dentro de `web/`):

```bash
npm test
```

```bash
npm run build
```

## 3. Publicar no GitHub Pages

1. No repositório, abra **Settings → Pages → Build and deployment → Source** e escolha **GitHub Actions**.
2. Em **Settings → Secrets and variables → Actions → Variables**, crie:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
3. Faça push na `main` (ou rode o workflow *Deploy GitHub Pages* manualmente). O site fica em `https://fagundesnfc.github.io/agenda-barbearia/`.

O GitHub Pages não entende rotas de SPA. Por isso o build copia `index.html` para `404.html`, e links como `/b/navalha-de-ouro` funcionam direto.

> **Observação:** no plano gratuito do GitHub, o Pages de organização exige repositório **público**. Isso é seguro, porque não há segredos no código.

## 4. Testes do banco

Os testes rodam num Postgres 16 comum, sem Docker e sem Supabase CLI, e verificam:
- isolamento entre barbearias;
- colaborador restrito à própria agenda;
- anônimo sem acesso a dados pessoais;
- bloqueio de agendamento duplo;
- almoço, expediente e limites da agenda;
- convites.

```bash
PGHOST=localhost PGUSER=postgres ./scripts/test-db.sh
```

O workflow **Testes** roda isso automaticamente em todo push.

---

## Decisões técnicas

- **Dinheiro em centavos** (`integer`). Nada de ponto flutuante.
- **Horários:** o expediente é salvo como "dia da semana + hora local" e convertido no fuso da barbearia. Os agendamentos são `tstzrange` (início/fim absolutos).
- **Preço e duração congelados** em `agendamento_itens`: mudar o preço de um serviço não altera o histórico.
- **O cliente anônimo nunca lê tabelas.** Ele só chama funções RPC (`barbearia_publica`, `horarios_livres`, `criar_agendamento_publico`, ...). O Realtime público escuta `ocupacao_publica`, que guarda só profissional e horário, sem nome nem telefone.
- **Anti-abuso:** limite configurável de agendamentos futuros por WhatsApp.
- **Fila sem dados pessoais para o público:** a página do cliente só vê a própria vaga (pelo token) e o total de pessoas esperando. A página atualiza consultando a cada 10–20 s, em vez de abrir o Realtime da tabela `fila` para anônimos.
- **Usos de plano não são um contador:** são contados pelos atendimentos concluídos ligados ao plano. Assim, "Desfazer" um atendimento devolve o uso sem risco de o número ficar errado.
- **Visual:** as cores, cantos, sombras e a fonte ficam nas variáveis do topo de `web/src/estilos.css`. Mudando ali, muda o sistema inteiro.

## Limites do plano gratuito

- O **Supabase Free pausa o projeto após cerca de 7 dias sem uso**. Com barbearias usando de verdade isso não acontece. Para produção séria, considere o plano Pro.
- O Free tem 500 MB de banco, o que é suficiente para muitas barbearias.
