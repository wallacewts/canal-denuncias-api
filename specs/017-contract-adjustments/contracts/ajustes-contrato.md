# Contrato: ajustes da feature 017

Mudanças no `openapi/admin.json` e no `openapi/public.json` (o front consome pelos clientes gerados).

## 429 com `Retry-After`

| Rota                                    | Código              | Cabeçalho                                        |
| --------------------------------------- | ------------------- | ------------------------------------------------ |
| `POST /api/admin/v1/auth/sign-in`       | `TOO_MANY_ATTEMPTS` | `Retry-After`: `integer`, `minimum: 1`, segundos |
| `POST /api/admin/v1/auth/mfa/challenge` | `TOO_MANY_ATTEMPTS` | idem                                             |
| `POST /api/public/v1/me/messages`       | `TOO_MANY_MESSAGES` | idem                                             |

O comportamento não muda (a API já enviava o cabeçalho).

## `PUT /api/admin/v1/settings/:key`

- Corpo: `{ "value": integer }` (antes `number`). Decimal, texto ou campo a mais → 400 de validação (lista de problemas).
- Valor inteiro fora dos limites → 400 `{ code: "SETTING_VALUE_OUT_OF_RANGE", details: { min, max } }` (antes 400 sem
  código). Valor inteiro em chave fora do catálogo continua 404; sem a habilidade da chave, 403.

## `POST /api/admin/v1/categories`

- `code`: `minLength: 2`, `maxLength: 40`, `pattern: ^[A-Z][A-Z0-9_]{1,39}$` (antes `minLength: 0`).

## 503 (cofre de chaves indisponível; genérico, sem código, nada gravado)

- `POST /api/admin/v1/reports/{id}/notes`
- `POST /api/admin/v1/reports/{id}/messages`
- `POST /api/admin/v1/reports/{id}/access-blocks`
- `POST /api/admin/v1/reports/{id}/access-blocks/me`
- `POST /api/public/v1/me/messages` (o 503 já existia para as credenciais do acompanhamento; a descrição passa a citar
  as duas causas)

## `POST /api/admin/v1/reports/{id}/access-blocks` (comportamento novo, D119)

| Alvo                                                          | Antes | Agora                      |
| ------------------------------------------------------------- | ----- | -------------------------- |
| inexistente                                                   | 409   | 409 `BLOCK_TARGET_INVALID` |
| desativado (`DISABLED`) ou com situação bloqueada (`BLOCKED`) | 201   | 409 `BLOCK_TARGET_INVALID` |
| ativo só com Administrador e/ou Auditor                       | 201   | 409 `BLOCK_TARGET_INVALID` |
| ativo com Analista, Gestora ou DPO (mesmo com outros perfis)  | 201   | 201 (ou 204 se a própria)  |

Ordem: pessoa válida → já bloqueada (`ALREADY_BLOCKED`). Mensagem fixa, sem dizer o motivo. Desbloqueio, lista e
autodeclaração sem mudança. O front já escolhe o alvo pelo `GET /reports/{id}/blockable-users`, que segue a mesma regra.
