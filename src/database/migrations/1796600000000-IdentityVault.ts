import type { MigrationInterface, QueryRunner } from 'typeorm';

const IF_ROLE = (role: string, sql: string) => `
  DO $$
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
      ${sql}
    END IF;
  END $$`;

const DECISION_CHECK =
  `("status" = 'PENDING' AND "decided_by_id" IS NULL AND "decided_at" IS NULL AND "expires_at" IS NULL) ` +
  `OR ("status" = 'REJECTED' AND "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL AND "expires_at" IS NULL) ` +
  `OR ("status" IN ('APPROVED', 'EXPIRED') AND "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL ` +
  `AND "expires_at" IS NOT NULL AND "expires_at" > "decided_at")`;

/**
 * Cofre de identidade (feature 014, research R6, D102, D104):
 * - `identity_reveal_requests`: no máximo um pedido pendente por denúncia (índice único parcial) e consistência da
 *   decisão (pendente sem decisão; rejeitado sem janela; aprovado ou expirado com decisor e janela depois da decisão).
 * - `reporter_identities`: `app_runtime` grava e apaga, mas não lê o lacre nem a chave de dados (só `report_id` e
 *   `created_at`, que o INSERT devolve e o DELETE filtra).
 * - Perfil `app_identity_worker` (se existir): lê identificações e pedidos e insere na trilha; nada mais.
 */
export class IdentityVault1796600000000 implements MigrationInterface {
  name = 'IdentityVault1796600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE UNIQUE INDEX "UQ_identity_reveal_pending" ON "identity_reveal_requests" ("report_id") WHERE "status" = 'PENDING'`,
    );
    await q.query(
      `ALTER TABLE "identity_reveal_requests" ADD CONSTRAINT "reveal_decision_consistency" CHECK (${DECISION_CHECK})`,
    );

    await q.query(
      IF_ROLE(
        'app_runtime',
        `REVOKE SELECT ON reporter_identities FROM app_runtime;
         GRANT SELECT (report_id, created_at) ON reporter_identities TO app_runtime;`,
      ),
    );
    await q.query(
      IF_ROLE(
        'app_identity_worker',
        `GRANT USAGE ON SCHEMA public TO app_identity_worker;
         GRANT SELECT ON reporter_identities, identity_reveal_requests TO app_identity_worker;
         GRANT SELECT, INSERT ON audit_logs TO app_identity_worker;
         GRANT USAGE, SELECT ON SEQUENCE audit_logs_id_seq TO app_identity_worker;`,
      ),
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      IF_ROLE(
        'app_identity_worker',
        `REVOKE ALL ON reporter_identities, identity_reveal_requests, audit_logs FROM app_identity_worker;
         REVOKE ALL ON SEQUENCE audit_logs_id_seq FROM app_identity_worker;`,
      ),
    );
    await q.query(
      IF_ROLE(
        'app_runtime',
        `REVOKE SELECT (report_id, created_at) ON reporter_identities FROM app_runtime;
         GRANT SELECT ON reporter_identities TO app_runtime;`,
      ),
    );
    await q.query(`ALTER TABLE "identity_reveal_requests" DROP CONSTRAINT "reveal_decision_consistency"`);
    await q.query(`DROP INDEX "public"."UQ_identity_reveal_pending"`);
  }
}
