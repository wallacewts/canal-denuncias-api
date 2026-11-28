# Serviço isolado de identidade em produção (IDV-06, D24). Único perfil com acesso à identity-kek.
# Envelope encryption da identificação: gera a DEK (datakey) ao gravar e abre a DEK (decrypt) na revelação.
# Usada pelo processo src/identity-worker/ (feature 014, D105).
path "transit/datakey/plaintext/identity-kek" { capabilities = ["update"] }
path "transit/decrypt/identity-kek"           { capabilities = ["update"] }
