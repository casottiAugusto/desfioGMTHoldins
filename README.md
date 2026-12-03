# Loja Digital Pix API

API REST de uma **loja de produtos digitais** (e-books, cursos e templates) que cria e consulta
**pagamentos Pix** integrados ao gateway **[Juntos Se Faz](https://www.juntosefaz.com.br/gateway/docs)**
em ambiente de **staging**.

**Objetivo:** demonstrar uma API de pagamentos com contratos claros, persistência consistente,
controle de estados, integração resiliente com um serviço externo, segurança e documentação
OpenAPI/Swagger, como resposta ao desafio técnico de back-end.

---

## Sumário

- [Funcionalidades](#funcionalidades)
- [Tecnologias](#tecnologias)
- [Arquitetura](#arquitetura)
- [Integração com o Juntos Se Faz e fluxo de pagamento](#integração-com-o-juntos-se-faz-e-fluxo-de-pagamento)
- [Como executar](#como-executar)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Swagger e como testar a API](#swagger-e-como-testar-a-api)
- [Endpoints](#endpoints)
- [Testes automatizados](#testes-automatizados)
- [Decisões técnicas e limitações](#decisões-técnicas-e-limitações)
- [Uso de inteligência artificial](#uso-de-inteligência-artificial)
- [Deploy](#deploy)

---

## Funcionalidades

### Requisitos mínimos

- Criação e consulta de pagamentos Pix (`POST /payments`, `GET /payments/:id`).
- Integração real com a API de staging do Juntos Se Faz (criação, aprovação/recusa/expiração simuladas, cancelamento e estorno).
- Persistência em PostgreSQL com migrations versionadas.
- Máquina de estados do pagamento e tratamento de falhas de integração (timeout, indisponibilidade, credenciais inválidas, rate limit, resposta inesperada).
- Validação de entrada com mensagens por campo e status HTTP adequados (400, 401, 404, 409, 422, 429, 502, 503, 504).
- Credenciais e configuração apenas por variáveis de ambiente, validadas na inicialização.
- Swagger UI com todos os endpoints, schemas, exemplos e códigos de status.

### Diferenciais implementados

- Autenticação JWT; cada usuário acessa somente os próprios pagamentos.
- Histórico de pagamentos com filtros (status, produto, período) e paginação, além da trilha de auditoria de cada mudança de status (`GET /payments/:id/events`).
- Webhook com validação de assinatura HMAC-SHA256, proteção contra replay e idempotência por `event_id`.
- Idempotência na criação de pagamentos via header `Idempotency-Key`.
- Testes automatizados unitários e e2e, incluindo cenários de erro.
- Docker e Docker Compose.
- Logs estruturados em JSON (pino) com `X-Request-Id` e redação de dados sensíveis; Helmet, rate limit e CORS restrito.

## Tecnologias

| Camada | Escolha |
| --- | --- |
| Linguagem / runtime | TypeScript, Node.js 22 |
| Framework | NestJS 11 |
| Banco de dados | PostgreSQL 16 + TypeORM 0.3 (migrations manuais) |
| Validação | class-validator / class-transformer (DTOs e variáveis de ambiente) |
| Autenticação | JWT (`@nestjs/jwt`) e senhas com bcrypt (`bcryptjs`) |
| Integração HTTP | `fetch` nativo do Node, com timeout, retry e mapeamento de erros |
| Documentação | `@nestjs/swagger` (OpenAPI 3) |
| Logs | `nestjs-pino` (JSON estruturado) |
| Segurança | Helmet, `@nestjs/throttler`, CORS configurável |
| Testes | Jest, ts-jest e Supertest |
| Infra | Docker e Docker Compose |

## Arquitetura

Monólito modular do NestJS, com o domínio separado da infraestrutura. A regra de negócio depende
de uma **porta** (`PaymentGateway`), e o cliente do Juntos Se Faz é um **adaptador** injetado. Por isso
os testes trocam o gateway por um fake, e um segundo provedor poderia ser adicionado sem mexer nas regras.

```text
Cliente HTTP ──► Controllers (validação, auth, contratos HTTP)
                     │
                     ▼
               Services (regras de negócio, transações)
                 │            │
                 ▼            ▼
   Domínio puro            Porta PaymentGateway
   (máquina de estados,          │
    dinheiro, erros)             ▼
                 │        JuntosSeFazClient ──► API Juntos Se Faz (staging)
                 ▼
          TypeORM ──► PostgreSQL
```

```text
src/
├── auth/            # cadastro, login, JWT guard, @CurrentUser
├── users/           # entidade e serviço de usuários
├── products/        # catálogo (público)
├── payments/
│   ├── domain/      # máquina de estados e regras monetárias (sem framework)
│   ├── entities/    # Payment e PaymentEvent (histórico)
│   ├── dto/         # contratos de entrada/saída documentados no Swagger
│   ├── payments.service.ts
│   └── payments.controller.ts
├── gateway/
│   ├── payment-gateway.port.ts      # interface usada pelo domínio
│   ├── gateway.errors.ts            # erros de integração → HTTP
│   └── juntosefaz/juntosefaz.client.ts
├── webhooks/        # endpoint assinado, guard HMAC, idempotência
├── common/          # erros de domínio, filtro global, ValidationPipe
├── config/          # validação das variáveis de ambiente
├── database/        # opções do TypeORM, data source da CLI e migrations
└── health/          # GET /health (inclui ping no banco)
test/                # testes e2e (banco real + gateway fake)
```

### Modelo de dados

| Tabela | Finalidade |
| --- | --- |
| `users` | Compradores (e-mail único, hash bcrypt). |
| `products` | Catálogo; preço em centavos (`CHECK price_cents > 0`). Três produtos são criados pela migration. |
| `payments` | Pagamento: valor em centavos, status, ID e código Pix do gateway, chave de idempotência e motivo de falha. Constraints: `UNIQUE(user_id, idempotency_key)`, `UNIQUE(gateway_payment_id)` e `CHECK` de status, método e quantidade. |
| `payment_events` | Histórico append-only de cada transição (`from → to`, origem `api`/`gateway`/`webhook`/`simulation`). |
| `webhook_events` | Webhooks recebidos, com `UNIQUE(provider, event_id)` para deduplicação e o resultado do processamento. |

Valores monetários são inteiros em **centavos** para evitar erros de ponto flutuante. A conversão
para reais acontece somente no adaptador do gateway, que espera esse formato (ex.: `39.9`).

### Máquina de estados

```text
pending ──► approved ──► refunded
   ├──► declined
   ├──► failed      (falha de integração com o gateway)
   ├──► cancelled
   └──► expired
```

Toda mudança passa por um único método (`PaymentsService.transition`) que:

1. valida a transição na máquina de estados (inválida → **409** `invalid_status_transition`);
2. executa `UPDATE ... WHERE id = ? AND status = <status atual>`, que funciona como lock otimista
   (se outra operação alterou o pagamento antes, nada muda e a resposta é **409** `concurrent_update`);
3. grava o evento em `payment_events` **na mesma transação**.

## Integração com o Juntos Se Faz e fluxo de pagamento

**Gateway escolhido:** Juntos Se Faz, API v1, ambiente de staging.

- Base URL: `https://www.juntosefaz.com.br/gateway/api/v1`
- Autenticação: `Authorization: Bearer <JUNTOSEFAZ_API_TOKEN>` (o token existe apenas no servidor)
- Endpoints utilizados: `POST /payments`, `POST /payments/:id/approve`, `/decline`, `/expire`, `/cancel` e `/refund`

### Criação (`POST /api/v1/payments`)

```text
Cliente            API                          PostgreSQL           Juntos Se Faz
  │ POST /payments   │                               │                      │
  │ (JWT, Idem-Key)  │                               │                      │
  │─────────────────►│ 1. Idempotency-Key já usada?  │                      │
  │                  │──────────────────────────────►│                      │
  │                  │ 2. produto ativo; valor =     │                      │
  │                  │    preço × quantidade         │                      │
  │                  │ 3. INSERT payment (pending)   │                      │
  │                  │    + evento, em transação     │                      │
  │                  │──────────────────────────────►│                      │
  │                  │ 4. POST /payments {amount em reais, reference=id}   │
  │                  │─────────────────────────────────────────────────────►│
  │                  │◄──────────────────── { id, status, pix_code } ──────│
  │                  │ 5. salva gateway_payment_id e pix_code             │
  │                  │──────────────────────────────►│                      │
  │◄─ 201 {pending,  │                               │                      │
  │     pixCode}     │                               │                      │
```

- O pagamento é gravado como `pending` **antes** de chamar o gateway. Assim nenhuma cobrança
  fica sem registro local, e o `id` local segue como `reference` para conciliação.
- **Falha de integração:** o pagamento passa a `failed`, com `failure.code` (ex.: `gateway_timeout`),
  e a API responde **502/503/504** com `details.paymentId`. Credenciais inválidas no gateway viram
  **502**, porque o problema é de configuração do servidor e não do cliente. O detalhe técnico fica só nos logs.
- **Retry:** a criação **não** é repetida automaticamente, porque o gateway não oferece idempotência
  e um retry poderia gerar cobrança duplicada. As ações (approve/cancel/refund…) levam o pagamento a
  um estado fixo, então são repetidas até 2 vezes com backoff exponencial em erros transitórios
  (5xx, timeout, rede, 429 respeitando `Retry-After`).
- **Idempotência:** com o header `Idempotency-Key`, repetir a requisição com o mesmo corpo devolve o
  pagamento original (**200** + `Idempotent-Replayed: true`); corpo diferente → **422**. Requisições
  simultâneas com a mesma chave são resolvidas pela constraint `UNIQUE` no banco.

### Mudanças de status

| Origem | Como acontece |
| --- | --- |
| Comprador paga o Pix | No staging o Pix é **simulado e não pagável**. Use `POST /payments/:id/simulate` com `approve`, `decline` ou `expire`: a API chama a ação correspondente no gateway e aplica o novo status. |
| Cancelamento | `POST /payments/:id/cancel` (somente `pending`). |
| Estorno | `POST /payments/:id/refund` (somente `approved`). |
| Webhook | `POST /webhooks/juntosefaz`, assinado com HMAC (detalhes abaixo). |

Nas ações, a transição é validada **localmente antes** de chamar o gateway. Se o gateway responder
com um status diferente do esperado, a resposta é tratada como inválida (502) e o estado local não muda.

### Webhooks

A documentação pública do staging não descreve o envio de webhooks (cabeçalhos, assinatura ou
eventos). Por isso implementei um endpoint com um contrato seguro e explícito, pronto para ser ajustado
ao formato real do provedor:

- `X-Webhook-Timestamp`: Unix em segundos; mensagens fora da janela de `WEBHOOK_TOLERANCE_SECONDS` são recusadas (anti-replay).
- `X-Webhook-Signature`: `sha256=` + `HMAC_SHA256(WEBHOOK_SECRET, "<timestamp>.<corpo bruto>")`, comparado em tempo constante.
- Corpo: `{ "id": "evt_…", "type": "payment.updated", "data": { "id": "<gateway_payment_id>", "status": "approved" } }`.
- **Idempotência:** `INSERT ... ON CONFLICT (provider, event_id) DO NOTHING`. Reenvios retornam
  `duplicate: true`, e o registro do evento e a mudança de status ocorrem na mesma transação, com lock
  pessimista no pagamento.
- Eventos que não se aplicam (pagamento desconhecido, transição inválida, status repetido) são aceitos
  com 200 e registrados com o motivo, para o provedor não reenviar indefinidamente.

Para testar localmente, o script abaixo gera a assinatura e envia o webhook:

```bash
# gatewayPaymentId aparece em gateway.paymentId na resposta do pagamento
node scripts/send-webhook.mjs payments_0123456789abcdef approved
```

## Como executar

### Pré-requisitos

- Node.js 20+ (recomendado 22) e npm
- Docker e Docker Compose (para o PostgreSQL ou para rodar tudo em containers)
- Um token de staging do Juntos Se Faz: crie a conta em <https://www.juntosefaz.com.br/gateway> e ative o acesso de testes em "Minha conta"

### 1. Configurar o ambiente

```bash
git clone <url-do-repositorio>
cd loja-digital-pix-api
cp .env.example .env
# edite o .env: JUNTOSEFAZ_API_TOKEN, JWT_SECRET e WEBHOOK_SECRET
# para gerar segredos:
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### 2a. Rodar tudo com Docker Compose

```bash
docker compose up --build
```

A API sobe em `http://localhost:3000`, e as migrations (schema e catálogo inicial) rodam
automaticamente (`DB_RUN_MIGRATIONS=true`).

### 2b. Rodar localmente (API no host, banco no Docker)

```bash
docker compose up -d db        # PostgreSQL em localhost:5432 (cria também o banco de testes)
npm install
npm run start:dev              # migrations rodam ao iniciar
```

Para gerenciar as migrations manualmente, defina `DB_RUN_MIGRATIONS=false` e use:

```bash
npm run migration:run
npm run migration:revert
```

Se preferir um PostgreSQL próprio, crie os bancos `loja_digital` e `loja_digital_test`
e ajuste `DATABASE_URL`.

## Variáveis de ambiente

Todas são validadas ao iniciar: se faltar alguma obrigatória ou houver valor inválido, a aplicação
não sobe e informa qual variável corrigir. Modelo completo em [`.env.example`](.env.example).

| Variável | Obrigatória | Padrão | Descrição |
| --- | --- | --- | --- |
| `NODE_ENV` | não | `development` | `development`, `production` ou `test` (em `development` os logs saem formatados) |
| `PORT` | não | `3000` | Porta HTTP |
| `LOG_LEVEL` | não | `info` | Nível do pino |
| `CORS_ORIGINS` | não | vazio | Origens permitidas, separadas por vírgula (vazio = CORS desabilitado) |
| `DATABASE_URL` | **sim** | — | URL de conexão do PostgreSQL |
| `DB_RUN_MIGRATIONS` | não | `true` | Executa as migrations ao iniciar |
| `JWT_SECRET` | **sim** | — | Segredo HS256 (mín. 32 caracteres) |
| `JWT_EXPIRES_IN_SECONDS` | não | `3600` | Validade do token |
| `JUNTOSEFAZ_BASE_URL` | não | URL de staging | Base da API do gateway |
| `JUNTOSEFAZ_API_TOKEN` | **sim** | — | Token de staging do Juntos Se Faz |
| `JUNTOSEFAZ_TIMEOUT_MS` | não | `10000` | Timeout por chamada ao gateway |
| `WEBHOOK_SECRET` | **sim** | — | Segredo HMAC dos webhooks (mín. 32 caracteres) |
| `WEBHOOK_TOLERANCE_SECONDS` | não | `300` | Janela anti-replay dos webhooks |
| `THROTTLE_LIMIT` / `THROTTLE_TTL_MS` | não | `100` / `60000` | Rate limit global por IP (rotas de login e cadastro têm limite próprio de 10/min) |

O `.env` está no `.gitignore`; nenhum segredo é versionado.

## Swagger e como testar a API

- **Swagger UI:** <http://localhost:3000/docs>
- **OpenAPI JSON:** <http://localhost:3000/docs/openapi.json>
- **Base da API:** `http://localhost:3000/api/v1`

Passo a passo pelo Swagger:

1. `POST /auth/register`: crie um usuário.
2. `POST /auth/login`: copie o `accessToken`.
3. Clique em **Authorize** e cole o token (a autorização persiste ao recarregar a página).
4. `GET /products`: veja o catálogo (ex.: e-book `6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01`).
5. `POST /payments` com `{ "productId": "...", "quantity": 1 }`: o pagamento é criado como `pending` com `pixCode`.
6. `POST /payments/{id}/simulate` com `{ "outcome": "approve" }`: o status muda para `approved`.
7. `POST /payments/{id}/refund`: estorna o pagamento.
8. `GET /payments/{id}/events`: mostra o histórico completo; `GET /payments?status=refunded` mostra o filtro.

O mesmo fluxo com cURL:

```bash
API=http://localhost:3000/api/v1
curl -s -X POST $API/auth/register -H 'Content-Type: application/json' \
  -d '{"name":"Maria Silva","email":"maria@example.com","password":"S3nhaForte2026"}'
TOKEN=$(curl -s -X POST $API/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"maria@example.com","password":"S3nhaForte2026"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).accessToken')
curl -s -X POST $API/payments -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: pedido-0001' -d '{"productId":"6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01","quantity":1}'
```

Todas as respostas de erro seguem o mesmo formato:

```json
{
  "statusCode": 409,
  "error": "invalid_status_transition",
  "message": "Não é possível alterar o pagamento de \"pending\" para \"refunded\"",
  "details": { "from": "pending", "to": "refunded" },
  "path": "/api/v1/payments/2b0b3c1e-.../refund",
  "timestamp": "2026-12-03T12:00:00.000Z",
  "requestId": "5b8d7f0e-2f3a-4d0e-9b8a-8a6c0f1e2d3c"
}
```

## Endpoints

| Método | Rota (`/api/v1`) | Auth | Descrição | Sucesso | Erros principais |
| --- | --- | --- | --- | --- | --- |
| POST | `/auth/register` | — | Cadastra usuário | 201 | 400, 409, 429 |
| POST | `/auth/login` | — | Retorna JWT | 200 | 400, 401, 429 |
| GET | `/auth/me` | JWT | Usuário autenticado | 200 | 401 |
| GET | `/products` | — | Catálogo ativo | 200 | — |
| GET | `/products/:id` | — | Detalhe do produto | 200 | 400, 404 |
| POST | `/payments` | JWT | Cria pagamento Pix (aceita `Idempotency-Key`) | 201 (200 em repetição idempotente) | 400, 401, 404, 422, 502, 503, 504 |
| GET | `/payments` | JWT | Histórico com filtros `status`, `productId`, `createdFrom`, `createdTo`, `page`, `limit` | 200 | 400, 401 |
| GET | `/payments/:id` | JWT | Consulta pagamento | 200 | 400, 401, 404 |
| GET | `/payments/:id/events` | JWT | Histórico de status | 200 | 400, 401, 404 |
| POST | `/payments/:id/cancel` | JWT | `pending → cancelled` | 200 | 404, 409, 502–504 |
| POST | `/payments/:id/refund` | JWT | `approved → refunded` | 200 | 404, 409, 502–504 |
| POST | `/payments/:id/simulate` | JWT | Sandbox: `approve`, `decline` ou `expire` | 200 | 400, 404, 409, 502–504 |
| POST | `/webhooks/juntosefaz` | HMAC | Notificação do gateway | 200 | 400, 401 |
| GET | `/health` | — | Saúde da API e do banco | 200 | 503 |

Pagamentos de outro usuário respondem **404**, e não 403, para não revelar que o recurso existe.

## Testes automatizados

```bash
npm test             # unitários (sem banco e sem rede)
npm run test:cov     # unitários com cobertura
docker compose up -d db
npm run test:e2e     # e2e: sobe o AppModule real contra o banco loja_digital_test
```

- **Unitários:** máquina de estados e regras monetárias; cliente do Juntos Se Faz com `fetch` mockado
  (payload em reais, Bearer token, timeout, erro de rede, 401/422/429/5xx, resposta inválida e política de retry);
  `PaymentsService` com banco em memória (cálculo do valor, falha do gateway → `failed`, idempotência,
  transições inválidas, lock otimista e isolamento entre usuários); autenticação; assinatura de webhook
  (adulteração, segredo errado, replay) e deduplicação.
- **E2E (Supertest):** usam a pilha HTTP real (ValidationPipe, guards, filtro de erros e Swagger) com
  PostgreSQL de verdade. Só o gateway é substituído por um fake determinístico, porque o staging não
  persiste estado e tem rate limit. Cobrem cadastro e login, validações 400, ciclo completo
  `pending → approved → refunded`, 409 em transições inválidas, idempotência 201/200/422, falha do
  gateway → 502 + `failed`, filtros e paginação, isolamento entre usuários e webhooks (401, processamento, duplicata).
- Para outro banco de testes: `E2E_DATABASE_URL=postgres://... npm run test:e2e`.

## Decisões técnicas e limitações

- **A API local é a fonte de verdade do status.** O staging do Juntos Se Faz não persiste dados: o
  `GET /payments/:id` do gateway devolve um recurso de exemplo e as ações não validam o estado anterior.
  Por isso a máquina de estados fica nesta API, e não há endpoint de "sincronizar com o gateway"
  (ele sobrescreveria estados reais com dados de exemplo). Em produção, eu adicionaria uma rotina de
  conciliação por `reference` para pagamentos que ficarem `pending` após timeouts.
- **Timeout na criação vira `failed`.** Em um gateway real, um timeout pode significar que a cobrança
  foi criada. Optei por um estado explícito com o motivo e pela reconciliação como evolução, em vez de
  deixar o pagamento em um estado ambíguo.
- **Apenas Pix**, porque é o único método documentado pelo gateway. O campo `method` já existe no
  contrato e no banco (com `CHECK`), pronto para receber outros métodos.
- **Formato do webhook definido por mim**, pois o staging não documenta o envio (ver [Webhooks](#webhooks)).
- **Migrations escritas à mão** em vez de `synchronize`, para controlar constraints e índices.
- **Lockfile versionado:** o `package-lock.json` está no repositório, para que `npm ci` (Docker e
  Vercel) instale sempre as mesmas versões.
- **Rate limit em memória:** o throttler guarda os contadores em cada processo. Com várias instâncias
  (por exemplo, no Vercel) o limite vale por instância; um limite global exigiria um armazenamento
  compartilhado, como Redis.

## Uso de inteligência artificial

> Seção a ser revisada e completada pelo autor antes da entrega.

### Ferramentas e etapas

- **Claude (Anthropic, modelo Claude Opus 5.5), via claude.ai.** Usado para ler a documentação do
  Juntos Se Faz, propor a arquitetura e gerar a primeira versão do código, dos testes, do Docker e
  deste README, organizados em commits no padrão Conventional Commits.

### Trechos desenvolvidos com auxílio de IA e finalidade

- Estrutura dos módulos NestJS, entidades e migration, cliente HTTP do gateway, máquina de estados,
  fluxo de idempotência, webhook com HMAC, filtro de erros, documentação Swagger e testes.
  A finalidade foi acelerar o scaffolding e aplicar padrões de mercado para integração de pagamentos
  (idempotência, lock otimista, deduplicação de webhooks).

### Como o código foi revisado, validado e testado

Validação feita durante a geração, em um ambiente sem acesso ao registro npm:

- os testes unitários que não dependem de bibliotecas externas (máquina de estados, dinheiro, cliente
  do gateway, `PaymentsService`, assinatura e deduplicação de webhooks) foram executados e passaram;
- a migration foi aplicada (`up`/`down`/`up`) em um PostgreSQL 16 real;
- o código foi checado com o compilador TypeScript (`strict`) usando declarações simplificadas das bibliotecas;
- o script de webhook foi testado contra a função de verificação de assinatura.

Revisão feita por mim (autor):

- [ ] `npm install`, `npm run build`, `npm test` e `npm run test:e2e` executados localmente
- [ ] fluxo completo testado pelo Swagger contra o staging real do Juntos Se Faz
- [ ] leitura e entendimento de cada módulo; ajustes realizados: _descrever_

## Deploy

### Vercel

O Vercel reconhece NestJS sem configuração: ele detecta `src/main.ts` e publica a API inteira como
uma única Vercel Function. Não é preciso `vercel.json`.

1. **Banco de dados.** Crie um PostgreSQL gerenciado (por exemplo, Neon pelo Marketplace do Vercel
   ou Supabase). Use a URL com pooler e SSL, como `postgres://usuario:senha@host/banco?sslmode=require`.
2. **Projeto.** Importe o repositório no Vercel, ou rode `vercel` (preview) e `vercel --prod` com a
   [Vercel CLI](https://vercel.com/docs/cli). Mantenha o framework detectado como NestJS.
3. **Variáveis de ambiente** (Settings → Environment Variables), as mesmas do `.env.example`:
   - `NODE_ENV=production`
   - `DATABASE_URL` com a URL do passo 1
   - `DB_RUN_MIGRATIONS=false` (veja o passo 4)
   - `JWT_SECRET`, `JUNTOSEFAZ_API_TOKEN`, `WEBHOOK_SECRET` e, se houver front-end, `CORS_ORIGINS`
   - `PORT` não é usada pelo Vercel.
4. **Migrations.** No Vercel várias instâncias podem subir ao mesmo tempo, e duas poderiam tentar
   aplicar a mesma migration. Por isso desligue `DB_RUN_MIGRATIONS` e rode as migrations antes de
   cada deploy que trouxer migration nova:

   ```bash
   DATABASE_URL="<url do banco de produção>" npm run migration:run
   ```

5. **Webhook.** Configure no gateway a URL
   `https://<seu-projeto>.vercel.app/api/v1/webhooks/juntosefaz`.
6. **Verificação.** Depois do deploy, confira `GET /api/v1/health` e abra `/docs` para ver se o
   Swagger carrega.

Para rodar localmente no mesmo ambiente do Vercel, use `vercel dev` (as variáveis podem ser
baixadas com `vercel env pull`). `npm run start:dev` continua funcionando normalmente.

Limites do Vercel que afetam a API: duração máxima de 300 s por requisição no plano Hobby e corpo de
até 4,5 MB (a API já limita o JSON a 32 KB). Veja também a observação sobre o rate limit em
[Decisões técnicas e limitações](#decisões-técnicas-e-limitações).

### Docker

A imagem Docker (`Dockerfile` multi-stage, usuário sem privilégios e `HEALTHCHECK`) pode ser
publicada em qualquer serviço de containers com um PostgreSQL gerenciado, bastando configurar as
variáveis de ambiente.
