# Quickstart: validar os anexos

Stack de dev compartilhado (D72): não pare nem recrie containers, nunca `down -v`. Uma suíte e2e por vez, sempre pela
trava de coordenação (`flock <scratchpad>/locks/api-e2e.lock …`). Limite de frequência com prefixo próprio no Redis.

## Pré-requisitos

```bash
npm run dev:migrate                                                  # migration AttachmentsIntake
docker compose -f docker-compose.dev.yml --profile av up -d clamav   # só o ClamAV; os outros serviços seguem como estão
```

Sem o ClamAV, o envio responde 503 `ANTIVIRUS_UNAVAILABLE` (falha fechada); os testes e2e usam um `clamd` falso e não
precisam dele.

## Testes

```bash
npm run dev:test                                                          # unitários (tipo, nome, metadados, clamd, limites, trilha)
npm run dev:test:e2e -- test/attachments/reporter-upload.e2e-spec.ts      # uma suíte por vez, pela trava
npm run dev:test:e2e -- test/attachments/staff-download.e2e-spec.ts
npm run dev:test:e2e -- test/attachments/reporter-download.e2e-spec.ts
npm run dev:test:e2e -- test/attachments/cleanup.e2e-spec.ts
npm run dev:test:e2e -- test/attachments/rate-limit.e2e-spec.ts           # prefixo próprio no Redis
npm run dev:test:e2e -- test/attachments/no-leak.e2e-spec.ts
CLAMAV_REAL=1 npm run dev:test:e2e -- test/attachments/clamav-real.e2e-spec.ts   # com o profile av
```

## Roteiro manual

1. Enviar uma denúncia (`POST /api/public/v1/reports`), abrir o acesso (`POST /api/public/v1/tracking/sessions`).
2. `POST /api/public/v1/me/attachments` com `-F file=@foto-com-gps.jpg` → 201 com `mimeType: image/jpeg` e só a data.
3. Repetir com `programa.exe` renomeado para `.pdf` → 415; com o arquivo EICAR → 422; com 11 MB → 413; o sexto arquivo
   → 409 `ATTACHMENT_LIMIT_REACHED`.
4. `GET /api/public/v1/me/attachments` → a foto com id opaco; `GET …/:attachmentId/content` → baixar e conferir com
   `exiftool` que não há GPS.
5. Gestora: `GET /api/admin/v1/reports/:id/attachments` → o anexo com `uploadedBy: { type: "REPORTER" }`;
   `GET /api/admin/v1/reports/:id/attachments/:attachmentId/content` → mesmo conteúdo; Analista não atribuída → 404.
6. Conferir no storage (SeaweedFS) que o objeto não tem o nome nem bytes do original; em `audit_logs`, as ações
   `ATTACHMENT_*` do denunciante com IP e user-agent nulos e sem nome de arquivo.
