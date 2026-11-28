import { EventEmitter2 } from '@nestjs/event-emitter';
import { Role } from '../../src/common/enums/role.enum.js';
import type { CaseApp } from '../case-management/support.js';
import type { Staff } from '../contract/auth/example/auth-helpers.js';
import {
  createNotificationsApp,
  drain,
  expectNoReportData,
  mailsTo,
  person,
  submitReport,
  waitForMails,
} from './support.js';

/** US1 (NOT-02, FR-007, FR-005, SC-002, SC-003): nova denúncia avisa as Gestoras ativas, uma vez cada. */
describe('aviso de nova denúncia (e2e)', () => {
  let t: CaseApp;
  let managers: Staff[];
  let others: Staff[];

  beforeAll(async () => {
    t = await createNotificationsApp();
    managers = [await person(t, [Role.COMPLIANCE_MANAGER]), await person(t, [Role.COMPLIANCE_MANAGER, Role.ANALYST])];
    others = [
      await person(t, [Role.COMPLIANCE_MANAGER], 'BLOCKED'),
      await person(t, [Role.COMPLIANCE_MANAGER], 'DISABLED'),
      await person(t, [Role.ANALYST]),
      await person(t, [Role.DPO]),
      await person(t, [Role.ADMIN]),
    ];
  });

  afterAll(() => t?.close());

  it('cada Gestora ativa recebe um e-mail sem dado da denúncia; os demais não recebem', async () => {
    const res = await submitReport(t).expect(201);
    const [{ id }] = (await t.ds.query(`SELECT id::text AS id FROM reports ORDER BY id DESC LIMIT 1`)) as Array<{
      id: string;
    }>;
    const [{ name }] = (await t.ds.query(`SELECT name FROM categories WHERE code = 'DATA_LEAK'`)) as Array<{
      name: string;
    }>;
    for (const m of managers) {
      const [mail] = await waitForMails(t, m);
      expect(mail.subject).toBe('Canal de Denúncias: nova denúncia recebida');
      expectNoReportData(mail, [res.body.protocol as string, id, name]);
    }
    await drain(t);
    for (const m of managers) expect(mailsTo(t, m)).toHaveLength(1);
    for (const o of others) expect(mailsTo(t, o)).toHaveLength(0);
  });

  it('o mesmo evento repetido não gera segundo e-mail (jobId por evento e pessoa)', async () => {
    await submitReport(t).expect(201);
    const [{ id }] = (await t.ds.query(`SELECT id::text AS id FROM reports ORDER BY id DESC LIMIT 1`)) as Array<{
      id: string;
    }>;
    for (const m of managers) await waitForMails(t, m, 2);
    t.app.get(EventEmitter2).emit('report.created', { reportId: id });
    await drain(t);
    for (const m of managers) expect(mailsTo(t, m)).toHaveLength(2);
  });
});
