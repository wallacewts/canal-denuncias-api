# Research: Ajustes de contrato (TRV-13) e medição de memória dos anexos

## R1 - `Retry-After` no contrato

- **Decisão**: helper `ApiTooManyRequests(description)` em `src/common/http/api-errors.decorator.ts`, que declara o 429
  no formato `ApiError` com o cabeçalho `Retry-After` (`integer`, `minimum: 1`, segundos), igual ao que o
  acompanhamento (`POST /tracking/sessions`, feature 010) já declara. Usado em `sign-in`, `mfa/challenge` (sai o 429 do
  mapa de `ApiErrors`) e no `ReporterMessageRoute()`.
- **Motivo**: o `ApiErrors` não declara cabeçalhos; um helper evita repetir o objeto em cada rota.
- **Alternativas**: ampliar o `ApiErrorMap` com cabeçalhos (muda a assinatura usada em ~80 rotas); repetir o objeto
  inline (já são 4 cópias com a do acompanhamento).
- **Fora**: o 429 do envio de anexos (`TOO_MANY_ATTACHMENTS`) tem o mesmo problema, mas não foi pedido (pendência).

## R2 - Valor dos parâmetros

- **Decisão**: `updateSettingSchema = strictObject({ value: z.int() })`. Valor inteiro fora dos limites → `DomainError`
  400 `SETTING_VALUE_OUT_OF_RANGE` com `details: { min, max }` (inteiros do catálogo, nunca o recebido, D56).
- **Consequência**: decimal passa a ser recusado pela validação (400 com a lista de problemas) antes do 404 da chave e do
  403 da habilidade. É só o formato do corpo, igual para toda chave: não revela nada sobre a chave nem sobre permissão.
  Valor inteiro mantém a ordem 404 → 403 → limites.
- **Alternativas**: manter `z.number()` e só pôr código no 400 (o contrato continuaria dizendo `number`, que é o pedido
  do front); um código também para o tipo (o resto da API usa o 400 de validação sem código para formato).

## R3 - Código da categoria

- **Decisão**: `text({ min: 2, max: 40 })` antes da regex. O OpenAPI passa a `minLength: 2`. Código de 1 caractere já era
  400 pela regex; agora a lista de problemas traz também `too_small`.

## R4 - 503 do cofre de chaves

- **Decisão**: `ApiKeysUnavailable(what)` (factory do 503 genérico sem código) no lugar da constante `KEYS_UNAVAILABLE`
  em `case-admin.controller.ts`, usada na transição (texto atual), em `POST notes`, `POST messages` da equipe,
  `POST access-blocks` e `POST access-blocks/me`. No `POST /me/messages`, um só 503 com as duas causas (credenciais do
  acompanhamento ou cofre de chaves): o OpenAPI tem uma resposta por status.
- **Motivo**: o caminho já existe (o `KeyServiceUnavailableError` vira 503 genérico no filtro); só faltava no contrato.
  Teste de contrato com o `decryptDataKey` falhando, como o da transição.
- **Fora**: leituras que decifram (lista de notas, mensagens, bloqueios, linha do tempo) também respondem 503 com o
  cofre fora; não foram pedidas (pendência registrada).

## R5 - Quem pode ser bloqueado por conflito (decisão do usuário)

- **Decisão**: na transação do bloqueio, com a denúncia travada, a consulta da pessoa passa a exigir `status = 'ACTIVE'`
  e ao menos um perfil em `ABILITY_CATALOG['reports.read'].roles` (a mesma lista do `blockable`, D93); senão 409
  `BLOCK_TARGET_INVALID` (código já existente), com mensagem fixa "Esta pessoa não pode ser bloqueada nesta denúncia.".
  A conferência vem antes da do bloqueio ativo (`ALREADY_BLOCKED`).
- **Motivo**: bloquear quem não lê denúncias não protege nada, polui a lista e a trilha; a lista de quem pode ser
  bloqueado já segue a regra. Um código só para todos os motivos: o front escolhe pela lista e distinguir o motivo
  revelaria a situação de uma pessoa.
- **Trava da pessoa**: a leitura da pessoa não usa `FOR SHARE`. Uma desativação concorrente pode passar entre a leitura e
  o commit, o que só deixa um bloqueio de pessoa já sem acesso (sem efeito de segurança: bloqueio só tira acesso). Não
  justifica travar a linha da pessoa.
- **Autodeclaração e desbloqueio**: sem mudança (quem se autodeclara é ativo e lê a denúncia; desbloquear pessoa
  desativada continua possível).

## R6 - Teste de memória dos anexos (SC-006 da feature 013)

### O código mudou depois da 013?

Não de forma que explique o aumento. `git diff 66a02ac HEAD -- src/modules/attachments` (66a02ac = pipeline e envio da 013) só mostra um comentário no interceptor, as rotas da equipe e o schema do envio da equipe (US3 a US6 da própria
013). O pipeline (`AttachmentIngestService`, `scrubMetadata`, `ClamavClient`, `StorageService.put`) é o mesmo. As
features 014 e 015 acrescentaram módulos ao `AppModule` (identity-vault, notifications, event-emitter), que entram na
base medida antes dos envios, não no crescimento; o envio do denunciante não publica evento.

### Medições (host do desenvolvedor, glibc, Node 26.13.1, 10 CPUs, teste isolado, crescimento do RSS em MB)

| Cenário                                                             | 1ª rodada no processo (fria)      | 2ª rodada (quente) |
| ------------------------------------------------------------------- | --------------------------------- | ------------------ |
| Teste como está                                                     | 480, 513, 516, 405, 449, 459, 468 | 177 a 275          |
| Com `MALLOC_ARENA_MAX=1` (só diagnóstico)                           | 359, 370, 383                     | 211 a 219          |
| Antivírus falso sem guardar o arquivo                               | 366, 379, 413, 418                | 167 a 261          |
| Antivírus falso sem guardar o arquivo + coleta de lixo real na base | 356, 370, 414, 427                | 169 a 222          |

Medida 551 pelo usuário com o teste como está. Crescimento visível ao JS (`arrayBuffers`) em todos: 100 a 200 MB.

### Causa

A medição é frágil, não o código:

1. **Memória do próprio teste no processo medido**: o `clamd` falso roda no processo do teste e, a cada envio, guarda
   os blocos, monta o arquivo inteiro de novo (`Buffer.concat`) e o mantém em `lastPayload`: 2 a 3 cópias de 10 MB por
   envio, 50 a 80 MB nos 4, que não existem no processo da API em produção (o ClamAV é outro container).
2. **`global.gc?.()` era um no-op**: o e2e roda sem `--expose-gc`, então a base era medida com lixo de antes, o que
   deixa a base arbitrária (ora mais alta, ora mais baixa).
3. **Alocador do host**: no glibc, cada thread do pool do libuv que decodifica uma imagem ganha a própria arena e a
   mantém; na rodada fria isso soma centenas de MB que não voltam (a 2ª rodada fica em ~200). Com
   `MALLOC_ARENA_MAX=1` a rodada fria cai ~100 MB. A imagem de produção é Alpine (musl), sem esse comportamento; o teste
   continua medindo no pior caso (frio, glibc), que é conservador.

### Decisão

- **Teto mantido em 520 MB** e medição fria mantida (sem aquecimento, que esconderia a reserva do alocador).
- `startFakeClamd(mode, { keepPayload: false })`: o antivírus falso só confere a assinatura EICAR numa janela móvel
  (sobra do bloco anterior + bloco atual) e não guarda o arquivo; o padrão continua `keepPayload: true` (o teste do
  cliente do ClamAV confere o fluxo recebido). A leitura do protocolo passa a ser em fluxo nos dois modos (só o comando e
  os 4 bytes do tamanho são acumulados), em vez de recopiar a cada pacote o que ainda não foi consumido.
- Coleta de lixo real antes da base: `v8.setFlagsFromString('--expose-gc')` + `vm.runInNewContext('gc')` só nesse
  arquivo de teste (sem mudar o `execArgv` de todas as suítes).
- Medição final (teste como ficou, isolado, 5 execuções cada):
  - máquina com carga moderada: 381, 466, 469, 430, 467;
  - máquina sobrecarregada (load average 37 em 10 CPUs, e2e do front com Playwright em paralelo): 439, 501, 405, 382, 502.
    Todas abaixo de 520. A variação que sobra vem da carga da máquina (coleta de lixo atrasada) e do alocador do glibc
    (qual thread do libuv decodifica cada imagem); o código da API não mudou.
- **Alternativas rejeitadas**: subir o teto (proibido sem decisão do usuário, e a causa não é o código); aquecer o
  processo antes de medir (esconde a reserva real do alocador na primeira rajada); `MALLOC_ARENA_MAX` no ambiente dos
  testes (não dá para mudar depois que o processo sobe, e mudaria a medição de todas as suítes); medir só
  `arrayBuffers` (ignora a decodificação nativa do `sharp`, que é o que o SC-006 quer limitar).
