# Loja Digital Pix API

Esqueleto de uma API NestJS para uma loja de produtos digitais com pagamentos Pix.

Os módulos, entidades, DTOs e testes estão criados apenas como stubs vazios (`// TODO`).
A implementação completa anterior está no histórico do git (commit `8879209`).

## Estrutura

```
src/
  auth/        autenticação (JWT)
  common/      erros de domínio, filtros e utilitários HTTP
  config/      validação de variáveis de ambiente
  database/    configuração do TypeORM e migrations
  gateway/     integração com o gateway de pagamento
  health/      health check
  payments/    pagamentos Pix
  products/    catálogo de produtos
  users/       usuários
  webhooks/    recebimento de webhooks do gateway
test/          testes e2e
```

## Rodando

```bash
npm install
npm run start:dev
```
