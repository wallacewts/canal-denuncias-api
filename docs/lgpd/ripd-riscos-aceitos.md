# Riscos aceitos para o RIPD

Registro dos riscos ao titular que o projeto aceitou de forma consciente e que precisam constar no Relatório de
Impacto à Proteção de Dados Pessoais (RIPD, LGPD art. 38). Cada item traz a decisão de origem no
`docs/adr/README.md`, a justificativa e as medidas que reduzem o risco.

Registrado em 29/11/2026, por decisão do responsável pelo projeto. Este documento não substitui o RIPD: é a entrada
que o encarregado (DPO) usa para redigi-lo e revisá-lo. Mudou uma das decisões abaixo, atualize este arquivo junto.

| #   | Risco                                                    | Decisão    | Situação            |
| --- | -------------------------------------------------------- | ---------- | ------------------- |
| 1   | Backups mantidos por tempo indeterminado                 | D26        | Aceito              |
| 2   | Trilha de auditoria guardada por 5 anos                  | D49 a D51  | Aceito e confirmado |
| 3   | Horário exato das ações do denunciante na trilha         | D25        | Aceito              |
| 4   | Horário exato das mensagens do denunciante para a equipe | D87        | Aceito              |
| 5   | Comparação de períodos nos indicadores                   | D125, D126 | Aceito              |
| 6   | Envio identificado distinguível do anônimo na rede       | D106       | Aceito              |

## 1. Backups mantidos por tempo indeterminado

- **O que acontece:** o expurgo destrói a chave de dados de cada denúncia vencida no banco em produção, mas os backups
  do banco são guardados por tempo indeterminado e contêm as chaves protegidas das denúncias já expurgadas. Quem tiver
  um backup antigo e acesso ao Vault consegue abrir uma denúncia que, no sistema, já foi apagada.
- **Por que foi aceito:** recuperação de desastre e exigências de guarda da empresa.
- **Medidas:** backups cifrados e guardados com o mesmo cuidado do banco; snapshots do Vault separados das partes de
  chave (Shamir); restauração testada só em ambiente separado; o acesso a backup e ao Vault é restrito e registrado
  (`docs/deploy/vault/README.md`, `docs/deploy/audit/README.md`).
- **Para o RIPD:** informar o prazo real de guarda dos backups e quem pode restaurá-los. Recomenda-se, no futuro,
  definir um prazo de descarte dos backups alinhado à retenção das denúncias.

## 2. Trilha de auditoria guardada por 5 anos

- **O que acontece:** a trilha guarda, por 5 anos a partir de cada registro, quem fez o quê e quando: ids da equipe,
  ações, ids de recursos, IP e navegador da equipe. Ela nunca guarda conteúdo de denúncia, mas sobrevive ao expurgo
  das denúncias.
- **Por que foi aceito:** prestação de contas e prova de integridade do tratamento (LGPD art. 6º, X); prazo
  confirmado pelo responsável pelo projeto em 29/11/2026.
- **Medidas:** trilha só de inclusão, encadeada por hash e verificável; leitura só pelo perfil Auditor; remoção apenas
  de partições mensais inteiras com mais de 5 anos, por um perfil de banco próprio, com âncora para a verificação
  continuar valendo.

## 3. Horário exato das ações do denunciante na trilha

- **O que acontece:** a trilha registra o instante exato do envio, do acesso ao acompanhamento e das mensagens do
  denunciante. Esse horário pode ser cruzado com outros registros da empresa (crachá, VPN, logs de rede) para tentar
  identificar quem denunciou.
- **Por que foi aceito:** a trilha precisa de horário exato para ser verificável e útil numa investigação.
- **Medidas:** nenhum IP, user-agent ou cookie do denunciante é registrado; a trilha só é lida pelo Auditor, que não lê
  denúncias; o denunciante vê apenas datas, sem horário.

## 4. Horário exato das mensagens do denunciante para a equipe

- **O que acontece:** a equipe vê a hora exata em que o denunciante escreveu cada mensagem, o que permite o mesmo tipo
  de cruzamento do item 3, agora por quem trata o caso.
- **Por que foi aceito:** decisão do responsável pelo projeto, para a equipe conseguir acompanhar a conversa em ordem.
- **Medidas:** só quem trata ou lê a denúncia vê as mensagens, sempre dentro do escopo e com registro na trilha; o
  denunciante vê apenas datas; o id público das mensagens não revela horário.

## 5. Comparação de períodos nos indicadores

- **O que acontece:** os indicadores escondem grupos com 1 ou 2 denúncias ("<3"), mas o período é livre. Pedir dois
  períodos que diferem em um dia e subtrair revela os números daquele dia; num dia com uma denúncia só, isso mostra a
  categoria, o tipo de denunciante e o desfecho dela.
- **Por que foi aceito:** proteção completa com período livre não existe. Só o Auditor ganha informação, porque a
  Gestora e o DPO já veem cada denúncia na caixa; o Auditor é um papel de controle interno.
- **Medidas:** cada consulta e exportação grava o período na trilha, então uma sequência de comparações fica visível;
  os indicadores nunca mostram uma denúncia nem conteúdo.

## 6. Envio identificado distinguível do anônimo na rede

- **O que acontece:** o envio com identificação é maior e passa pelo processo de identidade, então o tamanho e o tempo
  da requisição podem indicar, para quem observa a rede, que houve identificação.
- **Por que foi aceito:** igualar o envio anônimo ao identificado tornaria o canal anônimo dependente do processo de
  identidade; o envio anônimo, que é o caso principal, continua exatamente igual.
- **Medidas:** tráfego só por HTTPS; o conteúdo da identificação é cifrado com uma chave que a API não alcança e só é
  revelado com pedido aprovado pelo DPO, para quem pediu e por tempo limitado.
