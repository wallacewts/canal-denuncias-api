#!/bin/sh
# Perfis do banco. Roda na criação do volume do Postgres (docker-entrypoint-initdb.d) e, no ambiente de dev, a cada
# subida pelo serviço one-shot `postgres-roles` (com PGHOST apontando para o servidor): é idempotente, cria só o perfil
# que falta (volume antigo sem o app_audit_maintenance ou o app_identity_worker) e não troca senha de perfil existente.
# app_migrator: dono do schema, usado só pelo job de migrations.
# app_runtime:  usado pela API. Só DML, e sem UPDATE/DELETE em audit_logs (revogado na migration AuditImmutability).
# app_audit_maintenance: só para o comando audit-maintenance (partições e expurgo de 5 anos da trilha, D50). Recebe
#   os privilégios na migration AuditLogPartitioning; não herda os privilégios padrão do app_runtime.
# app_identity_worker: só o processo identity-worker (D102, D105). Recebe na migration IdentityVault só leitura de
#   reporter_identities e identity_reveal_requests e inserção na trilha; não herda os privilégios do app_runtime.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<EOSQL
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', r.name, r.pw)
FROM (VALUES
  ('app_migrator', '${APP_MIGRATOR_PASSWORD}'),
  ('app_runtime', '${APP_RUNTIME_PASSWORD}'),
  ('app_audit_maintenance', '${APP_AUDIT_MAINTENANCE_PASSWORD}'),
  ('app_identity_worker', '${APP_IDENTITY_WORKER_PASSWORD:-dev_identity_worker_pw}')
) AS r(name, pw)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r.name)
\gexec

ALTER DATABASE "${POSTGRES_DB}" OWNER TO app_migrator;
ALTER SCHEMA public OWNER TO app_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_runtime;
GRANT USAGE ON SCHEMA public TO app_audit_maintenance;
GRANT USAGE ON SCHEMA public TO app_identity_worker;

ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO app_runtime;
EOSQL
