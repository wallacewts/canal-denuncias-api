import { Role } from '../../src/common/enums/role.enum.js';
import { session } from '../case-management/support.js';
import { blockReport } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import {
  closedReport,
  closeWithRetention,
  createRetentionApp,
  putHold,
  runPurge,
  submit,
  upcoming,
  type RetentionApp,
} from './support.js';

/**
 * Próximos expurgos (US3, RET-04, FR-011; D116): janela de dias, vencidas e com hold incluídas (marcadas), expurgadas e
 * bloqueadas fora, ordem por data e id com cursor, só para o DPO, sem conteúdo e sem trilha.
 */
describe('GET /api/admin/v1/retention/upcoming (e2e)', () => {
  let t: RetentionApp;
  let dpo: StaffSession;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    t = await createRetentionApp();
    dpo = await session(t, Role.DPO);
    // Vencida há 2 dias (vai ser expurgada), vencida com hold, 5, 20 e 40 dias, bloqueada para o DPO, e uma aberta.
    ids.shredded = (await closedReport(t, -2)).id;
    ids.overdueHeld = (await closedReport(t, -1)).id;
    await putHold(t, dpo, ids.overdueHeld, { legalHold: true, justification: 'Ação judicial.' }).expect(200);
    await runPurge(t);
    ids.in5 = (await closedReport(t, 5)).id;
    ids.in20 = (await closedReport(t, 20)).id;
    ids.in40 = (await closedReport(t, 40)).id;
    ids.blocked = (await closedReport(t, 3)).id;
    await blockReport(t.ds, ids.blocked, dpo.id);
    const concluded = await submit(t);
    await closeWithRetention(t, concluded.id, 10, 'CONCLUDED');
    ids.concluded = concluded.id;
    await submit(t);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('days=30: vencidas não expurgadas no topo (hold marcado), depois por data; só metadados', async () => {
    const res = await upcoming(t, dpo, '?days=30').expect(200);
    const items = res.body.items as Array<Record<string, unknown>>;
    expect(items.map((i) => i.id)).toEqual([ids.overdueHeld, ids.in5, ids.concluded, ids.in20]);
    expect(items[0]).toMatchObject({ legalHold: true, status: 'INVALID', outcome: null });
    expect(items[2]).toMatchObject({ status: 'CONCLUDED', outcome: 'UNSUBSTANTIATED', legalHold: false });
    expect(Object.keys(items[1]).sort()).toEqual(
      ['category', 'id', 'legalHold', 'outcome', 'protocol', 'retentionUntil', 'status'].sort(),
    );
    expect(items[1].category).toEqual({ id: expect.any(String), code: 'DATA_LEAK', name: expect.any(String) });
    expect(res.body.nextCursor).toBeNull();
    expect(res.headers['cache-control']).toContain('no-store');
  });

  it('padrão de 30 dias; days=365 alcança a de 40', async () => {
    expect((await upcoming(t, dpo).expect(200)).body.items).toHaveLength(4);
    const all = (await upcoming(t, dpo, '?days=365').expect(200)).body.items as Array<{ id: string }>;
    expect(all.map((i) => i.id)).toContain(ids.in40);
    expect(all.map((i) => i.id)).not.toContain(ids.shredded);
    expect(all.map((i) => i.id)).not.toContain(ids.blocked);
  });

  it('cursor: páginas de 2 sem repetir nem pular', async () => {
    const first = await upcoming(t, dpo, '?days=365&limit=2').expect(200);
    expect(first.body.items).toHaveLength(2);
    const second = await upcoming(t, dpo, `?days=365&limit=2&after=${first.body.nextCursor}`).expect(200);
    const third = await upcoming(t, dpo, `?days=365&limit=2&after=${second.body.nextCursor}`).expect(200);
    const seen = [...first.body.items, ...second.body.items, ...third.body.items].map((i: { id: string }) => i.id);
    expect(seen).toEqual([ids.overdueHeld, ids.in5, ids.concluded, ids.in20, ids.in40]);
    expect(third.body.nextCursor).toBeNull();
  });

  it('400 sem eco para days, limit ou cursor inválidos', async () => {
    for (const query of ['?days=0', '?days=366', '?days=XQZ', '?limit=101', '?after=XQZ', '?extra=XQZ']) {
      const res = await upcoming(t, dpo, query).expect(400);
      expect(JSON.stringify(res.body), query).not.toContain('XQZ');
    }
  });

  it.each([Role.COMPLIANCE_MANAGER, Role.ANALYST, Role.ADMIN, Role.AUDITOR])('%s recebe 403', async (role) => {
    await upcoming(t, await session(t, role)).expect(403);
  });

  it('a lista não grava registro na trilha (RET-04: só metadados)', async () => {
    const [{ before }] = (await t.ds.query(`SELECT count(*)::int AS before FROM audit_logs WHERE actor_user_id = $1`, [
      dpo.id,
    ])) as Array<{ before: number }>;
    await upcoming(t, dpo).expect(200);
    const [{ after }] = (await t.ds.query(`SELECT count(*)::int AS after FROM audit_logs WHERE actor_user_id = $1`, [
      dpo.id,
    ])) as Array<{ after: number }>;
    expect(after).toBe(before);
  });
});
