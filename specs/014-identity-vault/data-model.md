# Data Model: Cofre de identidade do denunciante

Tabelas do esquema inicial; a migration `IdentityVault` só acrescenta regras e permissões (R6). Nenhuma entidade nova.

## `reporter_identities` (entidade `ReporterIdentity`)

| Coluna        | Tipo          | Regra                                                                                |
| ------------- | ------------- | ------------------------------------------------------------------------------------ |
| `report_id`   | `uuid` PK, FK | uma por denúncia; `ON DELETE CASCADE`                                                |
| `wrapped_dek` | `bytea`       | DEK protegida pela `identity-kek` (`vault:vN:...`, UTF-8); `app_runtime` não lê      |
| `payload_enc` | `bytea`       | `{ v: 1, name, jobTitle?, contact? }` selado (formato de campo v1, AAD abaixo); idem |
| `created_at`  | `timestamptz` | padrão `now()`                                                                       |

- Contexto de cifragem: `reporter_identities.payload_enc:<report_id>` (entra em `ENCRYPTED_FIELDS`).
- Conteúdo v1 (`IdentityPayloadV1Schema`): `name` 1–200, `jobTitle` 1–200 opcional, `contact` 1–200 opcional; objeto
  fechado.
- Gravada pela API na transação da denúncia; lida só pelo `identity-worker`; apagada pelo expurgo.
- Permissões: `app_runtime` — `INSERT`, `DELETE`, `SELECT (report_id, created_at)`; `app_identity_worker` — `SELECT`.

## `identity_reveal_requests` (entidade `IdentityRevealRequest`)

| Coluna              | Tipo              | Regra                                                                                     |
| ------------------- | ----------------- | ----------------------------------------------------------------------------------------- |
| `id`                | `uuid` PK         | `newRecordId()` antes da cifragem                                                         |
| `report_id`         | `uuid` FK         | `ON DELETE CASCADE`; índice existente                                                     |
| `requested_by_id`   | `uuid` FK `users` | quem pediu                                                                                |
| `justification_enc` | `bytea`           | texto selado com a DEK da denúncia, AAD `identity_reveal_requests.justification_enc:<id>` |
| `status`            | `reveal_status`   | `PENDING` (padrão), `APPROVED`, `REJECTED`, `EXPIRED`                                     |
| `decided_by_id`     | `uuid` FK `users` | nulo enquanto pendente                                                                    |
| `decided_at`        | `timestamptz`     | nulo enquanto pendente                                                                    |
| `expires_at`        | `timestamptz`     | fim da janela; só em `APPROVED`/`EXPIRED`, gravado na aprovação                           |
| `created_at`        | `timestamptz`     | `REPORTS_CLOCK` na criação                                                                |

Regras no banco:

- `reveal_four_eyes` (existente): `decided_by_id IS NULL OR decided_by_id <> requested_by_id`.
- `reveal_decision_consistency` (nova):
  `(status = 'PENDING' AND decided_by_id IS NULL AND decided_at IS NULL AND expires_at IS NULL)`
  `OR (status = 'REJECTED' AND decided_by_id IS NOT NULL AND decided_at IS NOT NULL AND expires_at IS NULL)`
  `OR (status IN ('APPROVED', 'EXPIRED') AND decided_by_id IS NOT NULL AND decided_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at > decided_at)`.
- `UQ_identity_reveal_pending` (novo): único em `report_id` onde `status = 'PENDING'`.
- Permissões: `app_runtime` — DML (como hoje); `app_identity_worker` — `SELECT`.

### Transições

```text
PENDING ──aprovação (DPO ≠ quem pediu)──▶ APPROVED ──abertura depois de expires_at──▶ EXPIRED
   └────rejeição (DPO ≠ quem pediu)─────▶ REJECTED
```

- Todas por gravação condicionada ao status lido (`WHERE status = 'PENDING'` / `'APPROVED' AND expires_at <= :agora`).
- Status efetivo nas leituras: `APPROVED` com `expires_at <= agora` aparece como `EXPIRED`.
- Depois de `REJECTED` ou `EXPIRED`, um pedido novo pode ser feito.

## `reports.has_identity`

- `true` só pelo envio identificado, na mesma transação da `reporter_identities`. O expurgo apaga a identificação e
  mantém o valor (dado estatístico).

## `audit_logs` (perfil `app_identity_worker`)

- `SELECT, INSERT` e `USAGE, SELECT` na sequência: o `AuditService` lê o último hash (com o advisory lock) e insere.
  Nenhum `UPDATE`/`DELETE` (já bloqueados por trigger para todos).
