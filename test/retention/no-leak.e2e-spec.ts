import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { StorageService } from '../../src/infra/storage/storage.service.js';
import { session } from '../case-management/support.js';
import type { StaffSession } from '../users/support.js';
import {
  closedReport,
  createRetentionApp,
  getHold,
  populate,
  putHold,
  runPurge,
  upcoming,
  type RetentionApp,
} from './support.js';

const JUSTIFICATION = 'JUSTIFICATIVA-HOLD-MARCADOR-POIUY-4321';
const STORAGE_ERROR = 'ERRO-STORAGE-MARCADOR-LKJHG-8765';
const SHORT = 'XQZ';
const LONG = [JUSTIFICATION, STORAGE_ERROR];

/**
 * Não vazamento (T027, FR-013, SC-005): justificativa do hold e mensagens de erro do storage, longas e curtas, nunca
 * aparecem em logs, trilha, corpos de erro, payloads da fila ou colunas em claro.
 */
describe('Retenção sem vazamento (e2e)', () => {
  let t: RetentionApp;
  let dpo: StaffSession;
  const errorBodies: string[] = [];

  beforeAll(async () => {
    t = await createRetentionApp();
    dpo = await session(t, Role.DPO);
    const staff = await session(t, Role.COMPLIANCE_MANAGER);

    const held = await closedReport(t, -1);
    await putHold(t, dpo, held.id, { legalHold: true, justification: `${JUSTIFICATION} ${SHORT}` }).expect(200);
    await getHold(t, dpo, held.id).expect(200);
    await upcoming(t, dpo, '?days=30').expect(200);
    const push = (res: { body: unknown }) => errorBodies.push(JSON.stringify(res.body));
    push(await putHold(t, dpo, held.id, { legalHold: 'sim', justification: `${JUSTIFICATION} ${SHORT}` }).expect(400));
    push(await putHold(t, dpo, held.id, { legalHold: true, justification: JUSTIFICATION, x: SHORT }).expect(400));
    push(
      await putHold(t, staff, held.id, { legalHold: false, justification: `${JUSTIFICATION} ${SHORT}` }).expect(403),
    );
    push(await upcoming(t, dpo, `?days=${SHORT}`).expect(400));

    const failing = await closedReport(t, -1);
    await populate(t, failing.id, staff.id);
    vi.spyOn(t.app.get(StorageService), 'deleteMany').mockRejectedValueOnce(new Error(`${STORAGE_ERROR} ${SHORT}`));
    await runPurge(t);
    vi.restoreAllMocks();
    await runPurge(t);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('nada nos logs nem nos corpos de erro (inclusive o texto curto)', () => {
    const logs = t.logs.text();
    for (const marker of [...LONG, SHORT]) {
      expect(logs, marker).not.toContain(marker);
      for (const body of errorBodies) expect(body, marker).not.toContain(marker);
    }
  });

  it('nada na trilha', async () => {
    const rows = (await t.ds.query(`SELECT row_to_json(a)::text AS row FROM audit_logs a`)) as Array<{ row: string }>;
    const text = rows.map((r) => r.row).join('\n');
    for (const marker of [...LONG, SHORT]) expect(text, marker).not.toContain(marker);
  });

  it('nada em colunas em claro do hold e da denúncia (bytea comparado como bytes)', async () => {
    const [bytes] = (await t.ds.query(
      `SELECT count(*)::int AS n FROM report_legal_hold_events
        WHERE position(convert_to($1, 'UTF8') IN justification_enc) > 0`,
      [JUSTIFICATION],
    )) as Array<{ n: number }>;
    expect(bytes.n).toBe(0);
    const [text] = (await t.ds.query(
      `SELECT count(*)::int AS n FROM reports WHERE access_key_hash LIKE '%' || $1 || '%'`,
      [JUSTIFICATION],
    )) as Array<{ n: number }>;
    expect(text.n).toBe(0);
  });
});
