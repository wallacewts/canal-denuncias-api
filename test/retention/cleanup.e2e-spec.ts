import { randomBytes } from 'node:crypto';
import { RetentionCleanupService } from '../../src/modules/retention/retention-cleanup.service.js';
import { createUser } from '../support/factories.js';
import { Role } from '../../src/common/enums/role.enum.js';
import { actions, closedReport, createRetentionApp, DAY, type RetentionApp } from './support.js';

/**
 * Limpeza de dados auxiliares (US4, RET-05, FR-012; D117): sessões vencidas há mais de 30 dias apagadas, pedidos de
 * revelação aprovados com janela vencida viram EXPIRED, e um registro na trilha com as quantidades.
 */
describe('Limpeza de dados auxiliares (e2e)', () => {
  let t: RetentionApp;

  beforeAll(async () => {
    t = await createRetentionApp();
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('apaga só as sessões vencidas há mais de 30 dias, expira só os aprovados vencidos e registra os totais', async () => {
    const now = t.reportsClock.now().getTime();
    const ana = await createUser(t.ds, { roles: [Role.ANALYST] });
    const dora = await createUser(t.ds, { roles: [Role.DPO] });
    const session = async (expiresAgoDays: number, idleDays = expiresAgoDays) => {
      const id = randomBytes(16).toString('hex');
      await t.ds.query(
        `INSERT INTO sessions (id, user_id, created_at, expires_at, last_active_at) VALUES ($1, $2, $3, $4, $5)`,
        [
          id,
          ana.id,
          new Date(now - (expiresAgoDays + 1) * DAY),
          new Date(now - expiresAgoDays * DAY),
          new Date(now - idleDays * DAY),
        ],
      );
      return id;
    };
    const old = await session(31);
    const recent = await session(10);
    const idle = await session(-1, 40);

    const reports = [await closedReport(t, 100), await closedReport(t, 100), await closedReport(t, 100)];
    const request = async (reportId: string, status: string, expiresInMin: number | null) => {
      const decided = status !== 'PENDING';
      const [row] = (await t.ds.query(
        `INSERT INTO identity_reveal_requests (report_id, requested_by_id, justification_enc, status, decided_by_id,
                                               decided_at, expires_at)
         VALUES ($1, $2, '\\x00', $3::reveal_status, $4, $5, $6) RETURNING id::text AS id`,
        [
          reportId,
          ana.id,
          status,
          decided ? dora.id : null,
          decided ? new Date(now - 120 * 60_000) : null,
          expiresInMin === null ? null : new Date(now + expiresInMin * 60_000),
        ],
      )) as Array<{ id: string }>;
      return row.id;
    };
    const expired = await request(reports[0].id, 'APPROVED', -30);
    const open = await request(reports[1].id, 'APPROVED', 30);
    const pending = await request(reports[2].id, 'PENDING', null);

    expect(await t.app.get(RetentionCleanupService).run()).toEqual({ sessionsDeleted: 2, revealRequestsExpired: 1 });

    const sessions = (await t.ds.query(`SELECT id FROM sessions WHERE id = ANY($1)`, [[old, recent, idle]])) as Array<{
      id: string;
    }>;
    expect(sessions.map((s) => s.id)).toEqual([recent]);
    const statuses = (await t.ds.query(
      `SELECT id::text AS id, status::text AS status FROM identity_reveal_requests WHERE id = ANY($1::uuid[])`,
      [[expired, open, pending]],
    )) as Array<{ id: string; status: string }>;
    expect(Object.fromEntries(statuses.map((s) => [s.id, s.status]))).toEqual({
      [expired]: 'EXPIRED',
      [open]: 'APPROVED',
      [pending]: 'PENDING',
    });
    expect((await actions(t, 'RETENTION_CLEANUP_RUN')).at(-1)).toMatchObject({
      resource_type: 'system',
      actor_type: 'SYSTEM',
      metadata: { sessionsDeleted: 2, revealRequestsExpired: 1 },
    });
  });
});
