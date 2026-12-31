# LicitaFácil

SaaS para equipes de compras e licitação: importe o catálogo do fornecedor (PDF com texto, PDF escaneado ou foto) **ou cole o endereço do site dele**, a IA gratuita lê, cadastra o fornecedor e organiza os produtos; separe os fornecedores com **etiquetas coloridas** (como no WhatsApp Business); depois pergunte por um item (medida, norma, código ou a linha do edital) ou cole a lista inteira da cotação, e veja **quem tem e quem não tem** cada item, com o pedido pronto para mandar a cada fornecedor.

## Como funciona

| Parte | Onde roda | O que faz |
|---|---|---|
| Site (`frontend/public`) | Vercel | HTML/CSS/JS sem build. O **importador roda no navegador** (`js/importador.js` + `js/leitor.js`): transforma cada página em imagem para a IA ler (ou usa o texto do PDF/OCR com pdf.js e tesseract.js, em `vendor/`), mostra a conferência e só então salva. O arquivo nunca é guardado. |
| API (`backend/src`) | Vercel (função `/api`, mesmo domínio do site, até 300 s por chamada) e Render (reserva) | Node.js + Express. Lê cada página com IA em streaming: **Google Gemini** primeiro (se houver `GEMINI_API_KEY`, chave grátis do Google AI Studio) e os modelos gratuitos do OpenRouter de reserva (escolhidos sozinhos). Tabelas vêm em formato compacto (colunas + linhas) e cada linha vira um produto; resposta cortada é aproveitada e o resto é pedido de novo. Reconhece texto já organizado (Prompt Mestre, JSON ou tabela) sem gastar IA, junta os dados do fornecedor, grava produtos e trechos e faz a busca técnica. O site testa `/api/health` no próprio domínio e, se não responder, usa o Render. |
| Leitura de site | API (`services/site.service.js`) | Lê o site do fornecedor no servidor: início, páginas de produtos (e as de cada produto) e a de contato, até 12 páginas em ~1 min. Tira menu e rodapé repetidos, entende loja virtual (JSON-LD), acha CNPJ, telefone, WhatsApp, e-mail, endereço e os catálogos em PDF. Só endereços públicos (bloqueia rede interna, inclusive depois de redirecionamento e na hora de conectar). Site montado só por JavaScript: usa o leitor gratuito Jina Reader (recebe só o endereço público; desligar com `SITE_LEITOR_EXTERNO=0`). A IA gratuita organiza o texto com um prompt próprio de site. |
| Banco | Supabase (PostgreSQL) | Tabelas `usuarios`, `fornecedores`, `catalogos`, `chunks`, `produtos`, `pagamentos`, `etiquetas`, `fornecedor_etiquetas`. As migrações rodam sozinhas ao iniciar a API (só aditivas) e ligam o RLS. |

Autenticação: JWT no `localStorage` + `Authorization: Bearer` (front e API em domínios diferentes).

- **A sessão não vence com o uso** (`services/sessao.service.js`): o token vale 1 ano e, a cada dia de uso, a API manda um novo no cabeçalho `X-Sessao`, que o site guarda.
- **Trocar a senha encerra as outras sessões na hora**: o token leva uma marca da senha atual; mudou a senha, os tokens antigos deixam de valer (o aparelho que trocou continua).
- **Falha de internet não tira ninguém da conta** (`js/utils.js`): só os códigos de fim de sessão da API levam ao login; servidor fora, bloqueio no caminho ou reserva que não reconhece a sessão mostram o aviso e o site volta sozinho.
- **Política de segurança (CSP)** em `frontend/vercel.json`: só roda script do próprio site. Por isso não há script dentro das páginas (as de entrada usam `js/entrada.js`). Precisou de um endereço novo (API, imagem, fonte)? Inclua lá.

## Rodar localmente

```bash
cd backend
cp .env.example .env   # preencha DATABASE_URL e JWT_SECRET
npm install
npm run dev            # API em http://localhost:3000
# em outro terminal
cd frontend && npx serve public -p 8080   # site em http://localhost:8080 (usa a API local)
```

## Publicar

`git push` na `main` publica sozinho: Vercel (site + API em `frontend/api/index.js`) e Render (API reserva). As variáveis da API (lista em `backend/.env.example`) ficam no painel da Vercel (Settings → Environment Variables) e no do Render. O GitHub roda os testes a cada push e consulta a API uma vez por dia para o Supabase não pausar. O dono do sistema é definido por `ADMIN_EMAILS` e vê o **Painel do dono** (clientes, confirmação de pagamentos, link de nova senha, saúde do sistema e backup).

## Rotas principais da API

- `POST /api/auth/cadastro`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/plano/solicitar`
- `GET|POST /api/fornecedores` (`?etiqueta=<id>` ou `?etiqueta=sem`), `GET|PUT|DELETE /api/fornecedores/:id` (com `etiquetas`), `PUT /api/fornecedores/:id/etiquetas`, `GET /api/fornecedores/:id/produtos`
- `GET|POST /api/etiquetas`, `PUT|DELETE /api/etiquetas/:id` (nome e cor `#RRGGBB` livres; nome repetido = 409)
- `POST /api/fornecedores/:id/produtos` (produto cadastrado à mão), `PUT|DELETE /api/fornecedores/:id/produtos/:pid` (corrigir ou excluir qualquer produto)
- `GET /api/extracao/capacidades`, `POST /api/extracao/pagina` (1 página lida pela IA), `POST /api/extracao/estruturar-bloco` (`fonte: 'site'` usa o prompt de site), `POST /api/extracao/analisar` (sem IA), `POST /api/extracao/fornecedor`, `POST /api/extracao/importar` (com `etiquetas`)
- `POST /api/extracao/site` (`{url}` → páginas, fornecedor, PDFs e avisos; site que não abre = `{ok:false, error, code}`)
- `POST /api/extracao/texto/:fornecedorId` (texto colado), `POST /api/extracao/catalogo/:fornecedorId` (PDF lido no servidor, sem guardar)
- `POST /api/busca` (diz quais fornecedores **têm** o item, com a medida conferida, e quais têm só parecido; `etiqueta` limita aos fornecedores com ela), `POST /api/busca/lote` (Cotação em lista: até 40 itens por chamada, também com `etiqueta`), `POST /api/busca/responder`, `GET /api/busca/stats`
- `/api/admin/*` (somente `ADMIN_EMAILS`)
- `GET /api/health` (consulta o banco e informa a configuração; a Action diária do GitHub mantém o Supabase ativo)

Testes: veja `testes/README.md` (leitor, lista da cotação, API, leitura com IA simulada, Gemini simulado, leitura de site com um site falso, navegador ponta a ponta, acessibilidade).

## IA da leitura de catálogos

| Variável (Vercel → Settings → Environment Variables) | Para quê |
|---|---|
| `GEMINI_API_KEY` | Recomendada. Chave grátis em aistudio.google.com → **Get API key**. Lê tabelas com mais precisão e sem a fila dos modelos gratuitos. Opcional: `GEMINI_MODELOS` (padrão `gemini-flash-lite-latest,gemini-flash-latest,gemini-2.5-flash-lite`). |
| `OPENROUTER_API_KEY` | Reserva (modelos `:free`, 50 leituras/dia; 1.000/dia com US$ 10 de créditos). |
| `IA_PRAZO_EXTRACAO_MS`, `IA_PARADO_MS`, `IA_PRIMEIRO_MS`, `IA_TENTATIVAS` | Ajuste fino (padrões: 270 s por página na Vercel, 60 s parada, 120 s até o 1º sinal, 5 modelos). |
