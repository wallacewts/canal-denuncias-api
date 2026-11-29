# Backlog do backend

Tarefas para implementar a API, organizadas por módulo e numeradas na ordem recomendada. As decisões que embasam
cada tarefa estão em [`docs/adr/`](../adr/README.md).

## Como ler

- Cada arquivo tem o objetivo do módulo, as dependências e as tarefas.
- Cada tarefa tem um ID (`CRYPTO-01`), estimativa, marco, endpoints, eventos de auditoria e critérios de aceite em
  checklist. Marque os itens ao concluir.
- **Estimativa relativa:** P (até 1 dia), M (2 a 3 dias), G (4 a 5 dias).
- **Marcos:**
  - **MVP:** a primeira denúncia vai do envio até a conclusão.
  - **Produção:** obrigatório antes de receber denúncias reais.
  - **Evolução:** pode vir depois da entrada em produção.

## Índice

| #   | Arquivo                                        | Módulo                     | Tarefas | MVP    | Produção | Evolução |
| --- | ---------------------------------------------- | -------------------------- | ------- | ------ | -------- | -------- |
| 00  | [00-transversal.md](00-transversal.md)         | Infraestrutura transversal | 12      | 10     | 2        | 0        |
| 01  | [01-crypto.md](01-crypto.md)                   | crypto                     | 8       | 5      | 3        | 0        |
| 02  | [02-audit.md](02-audit.md)                     | audit                      | 9       | 6      | 2        | 1        |
| 03  | [03-users.md](03-users.md)                     | users                      | 7       | 7      | 0        | 0        |
| 04  | [04-auth.md](04-auth.md)                       | auth                       | 9       | 8      | 1        | 0        |
| 05  | [05-access-control.md](05-access-control.md)   | access-control             | 6       | 6      | 0        | 0        |
| 06  | [06-catalog.md](06-catalog.md)                 | catalog                    | 4       | 3      | 1        | 0        |
| 07  | [07-reports.md](07-reports.md)                 | reports                    | 5       | 5      | 0        | 0        |
| 08  | [08-public-tracking.md](08-public-tracking.md) | public-tracking            | 4       | 3      | 1        | 0        |
| 09  | [09-case-management.md](09-case-management.md) | case-management            | 8       | 7      | 1        | 0        |
| 10  | [10-messages.md](10-messages.md)               | messages                   | 5       | 4      | 1        | 0        |
| 11  | [11-attachments.md](11-attachments.md)         | attachments                | 5       | 0      | 5        | 0        |
| 12  | [12-identity-vault.md](12-identity-vault.md)   | identity-vault             | 6       | 0      | 6        | 0        |
| 13  | [13-notifications.md](13-notifications.md)     | notifications              | 3       | 0      | 3        | 0        |
| 14  | [14-retention.md](14-retention.md)             | retention                  | 5       | 1      | 4        | 0        |
| 15  | [15-reporting.md](15-reporting.md)             | reporting                  | 4       | 0      | 2        | 2        |
| 16  | [16-health.md](16-health.md)                   | health                     | 2       | 0      | 1        | 1        |
|     |                                                | **Total**                  | **102** | **65** | **33**   | **4**    |

Estimativas: 47 P, 48 M e 7 G.

## Ordem de implementação

1. **Base:** transversal (TRV-01 a TRV-05, TRV-07, TRV-08, TRV-10, TRV-11).
2. **Fundação de segurança:** crypto e audit. Todo módulo que grava dado sensível depende dos dois.
3. **Decisões de auth:** AUTH-00 e ACL-00, antes de escrever qualquer código de login ou permissão.
4. **Equipe interna:** users, auth e access-control, mais o comando `create-admin` (TRV-09).
5. **Domínio:** catalog, reports, public-tracking, case-management e messages. Fecha o MVP.
6. **Antes da produção:** attachments, identity-vault, notifications, retention, reporting, health e as tarefas
   marcadas como Produção nos módulos anteriores.

## Dependências entre módulos

```mermaid
graph LR
  TRV[00 transversal] --> CRYPTO[01 crypto]
  TRV --> AUDIT[02 audit]
  AUDIT --> USERS[03 users]
  USERS --> AUTH[04 auth]
  CRYPTO --> AUTH
  AUTH --> ACL[05 access-control]
  AUDIT --> CAT[06 catalog]
  ACL --> CAT
  CRYPTO --> REP[07 reports]
  CAT --> REP
  ACL --> REP
  REP --> PUB[08 public-tracking]
  REP --> CASE[09 case-management]
  CAT --> CASE
  PUB --> MSG[10 messages]
  CASE --> MSG
  PUB --> ATT[11 attachments]
  CRYPTO --> ATT
  REP --> IDV[12 identity-vault]
  ACL --> IDV
  TRV --> NOT[13 notifications]
  CASE --> NOT
  CASE --> RET[14 retention]
  ATT --> RET
  CASE --> REPT[15 reporting]
  TRV --> HLT[16 health]
```

`audit` é usado por praticamente todos os módulos. No diagrama aparecem só as ligações que definem a ordem.

## Marco do MVP

O que precisa estar pronto para a primeira denúncia ir do envio até a conclusão:

1. Um ADMIN é criado pela CLI (TRV-09), entra com senha e MFA (AUTH-01 a AUTH-06) e cadastra um gestor e um
   analista (USERS-02, USERS-05).
2. O denunciante abre o formulário com as categorias (CAT-01), envia a denúncia e recebe protocolo e chave
   (REP-01, REP-02). O relato fica cifrado (CRYPTO-01 a CRYPTO-03) e o envio fica na auditoria sem IP (AUDIT-02,
   AUDIT-03).
3. O gestor vê a denúncia na caixa (REP-03, ACL-03), abre (REP-04), coloca em triagem, atribui ao analista e define a
   prioridade (CASE-01 a CASE-04).
4. O analista investiga, pede mais informações (MSG-03, `AWAITING_REPORTER`), o denunciante consulta com protocolo e
   chave e responde (PUB-01 a PUB-03, MSG-01, MSG-02).
5. O analista registra notas (CASE-06) e conclui com desfecho e justificativa (CASE-02). `retention_until` é
   calculado (RET-01).
6. O denunciante vê a denúncia como encerrada (PUB-03).

**Ficam fora do MVP:** anexos, identificação opcional do denunciante, e-mails, expurgo automático, indicadores e
métricas. Durante o MVP, o formulário não oferece identificação nem anexos.

**O MVP não vai para produção.** Antes de receber denúncias reais, todas as tarefas do marco Produção precisam estar
prontas, principalmente RET-02 (expurgo), CRYPTO-07 (políticas do Vault), TRV-12 (proxy sem log nas rotas públicas)
e AUDIT-07 (verificação da cadeia).

## Fora do escopo

- Proteção contra spam e denúncias abusivas nas rotas públicas: captcha, proof-of-work, rate limit e detecção de
  duplicatas (decisão D15).
- Cadastro ou login de quem denuncia (decisão D16).
- Multi-tenant (decisão D02).
- Contato com o denunciante por e-mail ou telefone (decisão D06).

O rate limit no login da equipe (AUTH-08) não é proteção contra spam: protege as senhas da equipe e está no escopo.

## Decisões tomadas

| Data       | Ponto                                                         | Decisão                                                                                                                                                                        | Tarefas                   |
| ---------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| 27/11/2026 | O DPO lê o conteúdo da denúncia?                              | Sim, em modo somente leitura, de todas as denúncias (respeitando conflito de interesse)                                                                                        | ACL-01                    |
| 27/11/2026 | O ADMIN pode acumular perfis que leem denúncias?              | Sim. Em compensação, ninguém altera os próprios perfis                                                                                                                         | USERS-05                  |
| 27/11/2026 | O denunciante vê o desfecho?                                  | Sim: Procedente, Parcialmente procedente ou Improcedente                                                                                                                       | PUB-03                    |
| 27/11/2026 | O SLA fica suspenso enquanto se espera o denunciante?         | Sim                                                                                                                                                                            | CAT-04                    |
| 27/11/2026 | Como isolar a `identity-kek`?                                 | Serviço separado (`identity-worker`), único com credencial na chave. A API não tem acesso                                                                                      | CRYPTO-07, IDV-05, IDV-06 |
| 27/11/2026 | Arredondar o horário das ações do denunciante na auditoria?   | Não. O horário é gravado exato                                                                                                                                                 | AUDIT-02                  |
| 27/11/2026 | Prazo de retenção dos backups                                 | Indeterminado. O expurgo não alcança os backups (registrar no RIPD)                                                                                                            | RET-02                    |
| 28/11/2026 | Denúncias atribuídas a um analista desativado ou sem o perfil | Desativar ou retirar o perfil é recusado (409, com a quantidade) até o Gestor reatribuir. Bloquear é sempre permitido e imediato (feature 005)                                 | USERS-04, USERS-05        |
| 28/11/2026 | Mudança na retenção vale só para encerramentos futuros?       | Sim: datas de expurgo já calculadas não mudam. Prazos de retenção entre 30 e 3.650 dias (feature 008)                                                                          | CAT-03                    |
| 28/11/2026 | Limite de nome e papel dos envolvidos                         | 200 caracteres cada (minimização). O front ajusta o wizard e o simulador (feature 009, Q1)                                                                                     | REP-02                    |
| 28/11/2026 | Formato da chave do denunciante                               | 28 caracteres base32 Crockford (140 bits) em 7 grupos de 4; hash argon2id da forma canônica (sem hífens nem espaços, maiúsculas); a consulta normaliza igual (feature 009, Q2) | REP-01, PUB-01            |
| 28/11/2026 | Fuso das datas mostradas ao denunciante                       | `America/Sao_Paulo`, também nas exportações (feature 009, Q3)                                                                                                                  | REP-02, PUB-03, REPT      |
| 28/11/2026 | Credencial do acompanhamento                                  | Valor aleatório opaco no Redis (só o HMAC), 15 min sem renovação, no lugar do token assinado com o id da denúncia (D74)                                                        | PUB-01, PUB-02, PUB-04    |
| 28/11/2026 | Status público de denúncia arquivada sem desfecho             | `CLOSED` (com desfecho, `CONCLUDED`) (D77)                                                                                                                                     | PUB-03                    |
| 28/11/2026 | Prazo de resposta do denunciante                              | Gravado em `reports.reply_due_at`, preenchido pela CASE-01; desfecho obrigatório em `CONCLUDED` no banco (D78)                                                                 | PUB-03, CASE-01, CASE-08  |
| 28/11/2026 | Limite de tentativas do acompanhamento                        | 10 por protocolo a cada 15 min e 60 no total por minuto, sem IP e sem progressão (D76)                                                                                         | PUB-01                    |
| 28/11/2026 | Encerrar o acesso no servidor já no MVP?                      | Sim, na feature 010 (D79)                                                                                                                                                      | PUB-04                    |
| 28/11/2026 | Aguardar o denunciante exige mensagem já na feature 011?      | Não: liberado sem mensagem; a MSG-03 passa a exigir a mensagem da equipe (D82)                                                                                                 | CASE-01, MSG-03           |
| 28/11/2026 | Concorrência na mudança de status                             | Gravação condicionada ao status lido e ao escopo; 409 `REPORT_CHANGED`; `from` opcional no corpo (D81)                                                                         | CASE-01, CASE-02          |
| 28/11/2026 | Motivo do conflito de interesse visível para quem?            | Só para a Gestora, na lista de bloqueios ativos, com registro na trilha; nunca na linha do tempo (D85)                                                                         | CASE-05                   |
| 28/11/2026 | O DPO lê as notas internas?                                   | Sim, só leitura (D20, D86)                                                                                                                                                     | CASE-06                   |
| 28/11/2026 | Data de expurgo no encerramento                               | RET-01 antecipada na feature 011; gravada ao encerrar, nunca recalculada (D83)                                                                                                 | CASE-01, RET-01           |
| 28/11/2026 | Bloqueio por conflito removido                                | Encerrado logicamente (não apagado), para a linha do tempo mostrar os períodos (D85)                                                                                           | CASE-05, CASE-07          |
| 28/11/2026 | CASE-08 (prazo de resposta vencido)                           | Fora da feature 011; proposta: calcular na leitura pelo `reply_due_at`, sem job                                                                                                | CASE-08                   |
| 28/11/2026 | Limite de envio de mensagens do denunciante                   | 10 a cada 15 min por denúncia, 120 por minuto no total, teto de 500 mensagens do denunciante por denúncia (D90)                                                                | MSG-01                    |
| 28/11/2026 | A equipe escreve em denúncia encerrada?                       | Não: 409 `REPORT_CLOSED`, como o denunciante (D88)                                                                                                                             | MSG-03                    |
| 28/11/2026 | Quem marca como lidas as mensagens do denunciante?            | Só quem trata a denúncia (responsável ou Gestora); a leitura do DPO não marca (D91)                                                                                            | MSG-04                    |
| 28/11/2026 | Horário das mensagens do denunciante para a equipe            | Exato, como no backlog; risco de cruzamento com crachá ou VPN aceito; o denunciante vê só a data (D87)                                                                         | MSG-02, MSG-04            |
| 28/11/2026 | Id das mensagens na rota pública                              | Opaco (HMAC do id interno), porque o UUID v7 embute o horário (D87)                                                                                                            | MSG-02                    |
| 28/11/2026 | ATT-03 (upload pela equipe) entra na feature 013?             | Sim (US6)                                                                                                                                                                      | ATT-03                    |
| 28/11/2026 | Nome do arquivo enviado pelo denunciante                      | Não é guardado: aparece como `anexo-N.ext`; o da equipe vai cifrado (D98)                                                                                                      | ATT-01, ATT-02            |
| 28/11/2026 | O denunciante vê os anexos da equipe?                         | Só os ligados a uma mensagem da equipe; os demais são internos (D98)                                                                                                           | ATT-04                    |
| 28/11/2026 | Onde ficam os limites de anexos                               | Quantidade em `settings` (5, de 1 a 20); tamanho no ambiente (10 MB, teto 25) (D97)                                                                                            | ATT-01                    |
| 28/11/2026 | Anexo sozinho em aguardando o denunciante                     | Não muda o status; só a mensagem devolve a denúncia à análise                                                                                                                  | ATT-02                    |
| 28/11/2026 | Limite de envio de anexos do denunciante                      | 10 a cada 15 min por denúncia, 30 por minuto no total, 4 processamentos simultâneos (D97)                                                                                      | ATT-02                    |
| 29/11/2026 | Supressão dos indicadores e diferenciação                     | Grupos de 1 ou 2 como "<3", zero como 0; período livre, com o risco de comparar períodos aceito (só o Auditor ganha; consultas na trilha; RIPD) (D126)                         | REPT-01, REPT-02, REPT-03 |
| 29/11/2026 | Percentual dentro do SLA no painel                            | Fora por ora: o painel usa vencidas e medianas; gravar o cumprimento do prazo por transição fica na REPT-04 (D125)                                                             | REPT-04                   |

## Pontos em aberto

| #   | Ponto                                                                                                                                                                                                               | Onde            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 1   | Usar os pacotes oficiais `@nestjs/authentication` e `@nestjs/authorization` ou passport, argon2, otplib e CASL. Se for o pacote oficial, o hash muda de argon2id para scrypt e a decisão D03 precisa ser atualizada | AUTH-00, ACL-00 |
| 2   | zod (Standard Schema, nativo no Nest 12) ou `class-validator` para validar entrada                                                                                                                                  | TRV-02          |
| 5   | Prazo de guarda da própria trilha de auditoria                                                                                                                                                                      | AUDIT-09        |
| 6   | Tipos de arquivo aceitos como anexo além de PDF, PNG, JPEG e TXT (feature 013 aceita só esses quatro, D95)                                                                                                          | ATT-01          |
| 7   | Migrations novas previstas: `users.mfa_last_used_step` (AUTH-04, se o pacote escolhido não cuidar disso) e `reports.legal_hold` (RET-03)                                                                            | AUTH-04, RET-03 |
