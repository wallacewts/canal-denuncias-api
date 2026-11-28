import { Redis } from 'ioredis';
import { Role } from '../../src/common/enums/role.enum.js';
import { caseReport, session } from '../case-management/support.js';
import { EICAR } from '../support/fake-clamd.js';
import type { StaffSession } from '../users/support.js';
import {
  attachmentRows,
  createAttachmentsApp,
  listAsReporter,
  listAsStaff,
  reporterToken,
  storedObject,
  uploadAsReporter,
  uploadAsStaff,
  type AttachmentsApp,
} from './support.js';

const MARKERS = ['XQZ', 'segredo-do-nome-do-arquivo-de-teste', 'conteúdo-sigiloso-do-anexo-marcador'];

/** Nome e conteúdo dos anexos nunca saem do lugar certo (feature 013, FR-026, SC-003, T037). */
describe('Anexos: nada de nome ou conteúdo fora do lugar (feature 013)', () => {
  let t: AttachmentsApp;
  let manager: StaffSession;

  beforeAll(async () => {
    t = await createAttachmentsApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
  });

  afterAll(async () => {
    await t?.close();
  });

  it('em sucesso e em toda recusa: logs, trilha, erros, colunas, Redis e storage sem os marcadores', async () => {
    const reportId = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    const token = await reporterToken(t, reportId);
    const name = `${MARKERS[1]}-XQZ.txt`;
    const content = Buffer.from(`${MARKERS[2]} XQZ`);
    const responses = [];
    responses.push(await uploadAsReporter(t, token, content, { filename: name }));
    responses.push(await uploadAsReporter(t, token, Buffer.concat([content, EICAR]), { filename: name }));
    responses.push(await uploadAsReporter(t, token, Buffer.from([0, 1, 2, 0x58, 0x51, 0x5a]), { filename: name }));
    responses.push(await uploadAsReporter(t, token, Buffer.alloc(10_485_761, 0x58), { filename: name }));
    responses.push(await uploadAsReporter(t, token, content, { filename: name, extra: { XQZ: MARKERS[1] } }));
    responses.push(await uploadAsReporter(t, token, content, { filename: name, messageId: 'XQZXQZXQZXQZXQZXQZXQZX' }));
    t.clamd.mode = 'silent';
    responses.push(await uploadAsReporter(t, token, content, { filename: name }));
    t.clamd.mode = 'scan';
    responses.push(await uploadAsStaff(t, manager, reportId, content, { filename: name }));
    responses.push(await listAsReporter(t, token));
    responses.push(await listAsStaff(t, manager, reportId));
    expect(responses.map((r) => r.status)).toEqual([201, 422, 415, 413, 400, 400, 503, 201, 200, 200]);

    // Respostas de erro (as listas da equipe mostram o nome da equipe por desenho; o denunciante não vê o nome dele).
    for (const res of responses.slice(0, 7)) {
      expect(JSON.stringify(res.body)).not.toContain(MARKERS[1]);
      expect(JSON.stringify(res.body)).not.toContain(MARKERS[2]);
    }
    expect(JSON.stringify(responses[8].body)).not.toContain('XQZ');

    const logs = t.logs.text();
    for (const m of MARKERS.slice(1)) expect(logs).not.toContain(m);
    const audit = (await t.ds.query(`SELECT metadata::text AS m FROM audit_logs WHERE metadata IS NOT NULL`)) as Array<{
      m: string;
    }>;
    for (const row of audit) for (const m of MARKERS) expect(row.m).not.toContain(m);
    const rows = (await t.ds.query(`SELECT row_to_json(a)::text AS r FROM attachments a`)) as Array<{ r: string }>;
    for (const row of rows) for (const m of MARKERS) expect(row.r).not.toContain(m);
    for (const row of await attachmentRows(t, reportId)) {
      const sealed = (await storedObject(t, row.storage_key)).toString('latin1');
      for (const m of MARKERS) expect(sealed).not.toContain(m);
    }
    const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
    try {
      const keys = await redis.keys('*');
      for (const k of keys) for (const m of MARKERS) expect(k).not.toContain(m);
      const jobs = await redis.keys(`${process.env.QUEUE_PREFIX ?? 'bull'}:attachments:*`);
      for (const k of jobs) {
        const type = await redis.type(k);
        if (type !== 'hash') continue;
        const data = JSON.stringify(await redis.hgetall(k));
        for (const m of MARKERS) expect(data).not.toContain(m);
      }
    } finally {
      await redis.quit();
    }
    const trail = (await t.ds.query(
      `SELECT ip, user_agent FROM audit_logs WHERE actor_type = 'REPORTER' AND action LIKE 'ATTACHMENT%'`,
    )) as Array<{ ip: string | null; user_agent: string | null }>;
    expect(trail.length).toBeGreaterThan(0);
    for (const r of trail) expect(r).toEqual({ ip: null, user_agent: null });
  });
});
