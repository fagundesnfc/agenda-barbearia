// Teste visual do site publicado (só leitura: não agenda nem entra na fila).
// Abre as páginas públicas num celular simulado, tira prints e anota erros.
// Uso: SLUG=minha-barbearia BASE=https://usuario.github.io/agenda-barbearia node teste.mjs
import { chromium, devices } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = (process.env.BASE ?? '').replace(/\/$/, '');
const SLUG = process.env.SLUG ?? '';
const SAIDA = process.env.SAIDA ?? 'prints';
mkdirSync(SAIDA, { recursive: true });

const relatorio = { base: BASE, slug: SLUG, passos: [], erros: [] };
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
const page = await ctx.newPage();
page.on('pageerror', (e) => relatorio.erros.push({ tipo: 'pageerror', url: page.url(), msg: String(e) }));
page.on('console', (m) => m.type() === 'error' && relatorio.erros.push({ tipo: 'console', url: page.url(), msg: m.text() }));

let n = 0;
async function print(nome) {
  n += 1;
  const arquivo = `${SAIDA}/${String(n).padStart(2, '0')}-${nome}.png`;
  await page.screenshot({ path: arquivo, fullPage: true });
  relatorio.passos.push({ nome, arquivo, url: page.url() });
}
async function tentar(nome, fn) {
  try {
    await fn();
  } catch (e) {
    relatorio.erros.push({ tipo: 'passo', passo: nome, msg: String(e).slice(0, 400) });
    await print(`falhou-${nome}`).catch(() => {});
  }
}
const esperar = () => page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});

await tentar('vitrine', async () => {
  await page.goto(`${BASE}/b/${SLUG}`);
  await page.locator('h1').first().waitFor({ timeout: 20000 });
  await esperar();
  await print('vitrine');
});

for (const aba of ['Equipe', 'Fotos', 'Avaliações', 'Planos']) {
  const botao = page.getByRole('tab', { name: aba });
  if (await botao.count()) {
    await tentar(`aba-${aba}`, async () => {
      await botao.click();
      await page.waitForTimeout(400);
      await print(`aba-${aba.normalize('NFD').replace(/[^\w]/g, '').toLowerCase()}`);
    });
  }
}

await tentar('agendar', async () => {
  const servicos = page.getByRole('tab', { name: 'Serviços' });
  if (await servicos.count()) await servicos.click();
  const primeiro = page.locator('button.servico:not([disabled])').first();
  if (!(await primeiro.count())) {
    relatorio.passos.push({ nome: 'agendar', obs: 'sem serviço clicável (agendamento online desligado?)' });
    return;
  }
  await primeiro.click();
  await print('servico-escolhido');
  await page.getByRole('button', { name: 'Escolher horário' }).click();
  await print('profissional');
  await page.locator('button.opcao').first().click();
  await page.getByRole('button', { name: 'Ver horários' }).click();
  await esperar();
  await page.waitForTimeout(800);
  await print('horarios');
  const horario = page.locator('button.horario').first();
  if (await horario.count()) {
    await horario.click();
    await page.getByRole('button', { name: 'Continuar' }).click();
    await print('seus-dados');
  }
});

await tentar('fila', async () => {
  await page.goto(`${BASE}/b/${SLUG}/fila`);
  await page.locator('h1').first().waitFor({ timeout: 20000 });
  await esperar();
  await print('fila');
});

await tentar('vaga-inexistente', async () => {
  await page.goto(`${BASE}/f/00000000-0000-4000-8000-000000000000`);
  await page.locator('h1').first().waitFor({ timeout: 20000 });
  await print('fila-link-invalido');
});

await tentar('agendamento-inexistente', async () => {
  await page.goto(`${BASE}/a/00000000-0000-4000-8000-000000000000`);
  await page.locator('h1').first().waitFor({ timeout: 20000 });
  await print('agendamento-link-invalido');
});

await tentar('login', async () => {
  await page.goto(`${BASE}/entrar`);
  await esperar();
  await print('entrar');
});

await browser.close();
writeFileSync(`${SAIDA}/relatorio.json`, JSON.stringify(relatorio, null, 2));
console.log(JSON.stringify(relatorio, null, 2));
