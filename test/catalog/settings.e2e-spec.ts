import request from 'supertest';
import { DataSource } from 'typeorm';
import { Role } from '../../src/common/enums/role.enum.js';
import { SettingsService } from '../../src/modules/catalog/settings.service.js';
import type { TestClock } from '../support/auth-clock.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, staffWithSession, type StaffSession } from '../users/support.js';

const BASE = '/api/admin/v1/settings';

interface AuditRow {
  actor_user_id: string | null;
  resource_type: string;
  resource_id: string | null;
  metadata: Record<string, unknown> | null;
}

/**
 * Parâmetros do sistema por perfil (US3, CAT-03, FR-008 a FR-017, D65, D66): ADMIN edita SLA e prazos, DPO edita
 * retenção; lista com unidade, limites e `editable`; trilha com antes e depois; leitura interna atualizada.
 */
describe('Parâmetros do sistema (e2e)', () => {
  let t: TestApp & { clock: TestClock };
  let ds: DataSource;
  let admin: StaffSession;
  let dpo: StaffSession;
  let manager: StaffSession;
  let analyst: StaffSession;
  let auditor: StaffSession;

  const get = (who: StaffSession) => request(t.app.getHttpServer()).get(BASE).set('Cookie', who.cookie);
  const put = (who: StaffSession, key: string, body: unknown) =>
    request(t.app.getHttpServer())
      .put(`${BASE}/${key}`)
      .set('Cookie', who.cookie)
      .send(body as object);
  const audit = async (action: string, where = 'TRUE', params: unknown[] = []) =>
    (await ds.query(
      `SELECT actor_user_id::text, resource_type::text, resource_id, metadata FROM audit_logs
        WHERE action = $1 AND ${where} ORDER BY id`,
      [action, ...params],
    )) as AuditRow[];
  const waitDenial = async (actorId: string, count: number) => {
    for (const end = Date.now() + 3_000; ;) {
      const rows = await audit('ACCESS_DENIED', 'actor_user_id = $2', [actorId]);
      if (rows.length >= count || Date.now() > end) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const value = async (key: string) =>
    ((await ds.query(`SELECT value FROM settings WHERE key = $1`, [key])) as Array<{ value: number }>)[0].value;

  beforeAll(async () => {
    t = await createUsersApp();
    ds = t.app.get(DataSource);
    admin = await staffWithSession(t, Role.ADMIN);
    dpo = await staffWithSession(t, Role.DPO);
    manager = await staffWithSession(t, Role.COMPLIANCE_MANAGER);
    analyst = await staffWithSession(t, Role.ANALYST);
    auditor = await staffWithSession(t, Role.AUDITOR);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('ADMIN e DPO veem as 8 chaves com unidade, limites e o que cada um edita', async () => {
    const forAdmin = (await get(admin).expect(200)).body as Array<Record<string, unknown>>;
    const forDpo = (await get(dpo).expect(200)).body as Array<Record<string, unknown>>;
    expect(forAdmin.map((s) => s.key)).toEqual([
      'sla.triageHours',
      'sla.investigationDays',
      'reporter.replyDeadlineDays',
      'identityReveal.windowMinutes',
      'retention.invalidDays',
      'retention.unsubstantiatedDays',
      'retention.substantiatedDays',
      'attachments.reporterMaxFiles',
    ]);
    expect(forAdmin.at(-1)).toMatchObject({
      key: 'attachments.reporterMaxFiles',
      value: 5,
      unit: 'COUNT',
      min: 1,
      max: 20,
    });
    expect(forAdmin[0]).toMatchObject({
      key: 'sla.triageHours',
      value: 72,
      unit: 'HOURS',
      min: 1,
      max: 720,
      editable: true,
    });
    expect(Object.keys(forAdmin[0]).sort()).toEqual(['editable', 'key', 'max', 'min', 'unit', 'updatedAt', 'value']);
    const editable = (list: Array<Record<string, unknown>>) => list.filter((s) => s.editable).map((s) => s.key);
    expect(editable(forAdmin)).toEqual([
      'sla.triageHours',
      'sla.investigationDays',
      'reporter.replyDeadlineDays',
      'identityReveal.windowMinutes',
      'attachments.reporterMaxFiles',
    ]);
    expect(editable(forDpo)).toEqual([
      'retention.invalidDays',
      'retention.unsubstantiatedDays',
      'retention.substantiatedDays',
    ]);
  });

  it('Gestora, Analista e Auditor: 403 na lista, com codes das duas habilidades na trilha', async () => {
    for (const who of [manager, analyst, auditor]) {
      await get(who).expect(403);
      const rows = await waitDenial(who.id, 1);
      expect(rows.at(-1)).toMatchObject({
        resource_type: 'setting',
        metadata: { policy: 'SettingsPolicy', ability: 'view', codes: ['settings.sla', 'retention.manage'] },
      });
    }
  });

  it('ADMIN altera o SLA de triagem: valor, autor, trilha com antes e depois e leitura interna atualizada', async () => {
    const settings = t.app.get(SettingsService);
    expect(await settings.get('sla.triageHours')).toBe(72);
    const res = await put(admin, 'sla.triageHours', { value: 48 }).expect(200);
    expect(res.body).toMatchObject({ key: 'sla.triageHours', value: 48, editable: true });
    expect(await value('sla.triageHours')).toBe(48);
    const [row] = (await ds.query(
      `SELECT updated_by_id::text AS id FROM settings WHERE key = 'sla.triageHours'`,
    )) as Array<{
      id: string;
    }>;
    expect(row.id).toBe(admin.id);
    expect((await audit('SETTING_UPDATED')).at(-1)).toEqual({
      actor_user_id: admin.id,
      resource_type: 'setting',
      resource_id: 'sla.triageHours',
      metadata: { key: 'sla.triageHours', before: 72, after: 48 },
    });
    expect(await settings.get('sla.triageHours')).toBe(48);
    await put(admin, 'sla.triageHours', { value: 72 }).expect(200);
  });

  it('mesmo valor: 200 sem escrita nem trilha', async () => {
    const before = (await audit('SETTING_UPDATED')).length;
    await put(admin, 'sla.investigationDays', { value: 30 }).expect(200);
    expect((await audit('SETTING_UPDATED')).length).toBe(before);
  });

  it('chave de outro perfil: 403 com o código da chave; nada muda', async () => {
    await put(admin, 'retention.substantiatedDays', { value: 100 }).expect(403);
    expect((await waitDenial(admin.id, 1)).at(-1)?.metadata).toEqual({
      policy: 'SettingsPolicy',
      ability: 'retention',
      code: 'retention.manage',
    });
    await put(dpo, 'sla.triageHours', { value: 10 }).expect(403);
    expect(await value('retention.substantiatedDays')).toBe(1825);
    expect(await value('sla.triageHours')).toBe(72);
  });

  it('chave fora do catálogo: 404 e nada criado', async () => {
    await put(admin, 'sla.inexistente', { value: 10 }).expect(404);
    const [{ count }] = (await ds.query(`SELECT count(*)::int AS count FROM settings`)) as Array<{ count: number }>;
    expect(count).toBe(8);
  });

  it.each([
    ['acima do limite', { value: 721 }],
    ['abaixo do limite', { value: 0 }],
  ])(
    'valor inteiro fora dos limites (%s): 400 SETTING_VALUE_OUT_OF_RANGE com { min, max }, sem eco (017)',
    async (_l, body) => {
      const res = await put(admin, 'sla.triageHours', body).expect(400);
      // Corpo inteiro conferido: só os limites do catálogo, nunca o valor recebido.
      expect(res.body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Valor fora dos limites do parâmetro.',
        code: 'SETTING_VALUE_OUT_OF_RANGE',
        details: { min: 1, max: 720 },
        requestId: expect.any(String),
      });
      expect(await value('sla.triageHours')).toBe(72);
    },
  );

  it('decimal em chave fora do catálogo: 400 de validação (formato antes da chave, 017)', async () => {
    const res = await put(admin, 'sla.inexistente', { value: 1.5 }).expect(400);
    expect(res.body.code).toBeUndefined();
    expect(Array.isArray(res.body.message)).toBe(true);
  });

  it.each([
    ['acima do limite', { value: 721 }],
    ['abaixo do limite', { value: 0 }],
    ['decimal', { value: 1.5 }],
    ['texto', { value: 'XQZ' }],
    ['campo extra', { value: 10, extra: 'XQZ' }],
  ])('valor inválido (%s): 400 sem eco e nada muda', async (_label, body) => {
    const res = await put(admin, 'sla.triageHours', body).expect(400);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(JSON.stringify(res.body)).not.toContain('721');
    expect(await value('sla.triageHours')).toBe(72);
  });

  it('DPO: retenção aceita 30 e 3650 e recusa 29 e 3651 (Q2 = A)', async () => {
    await put(dpo, 'retention.invalidDays', { value: 30 }).expect(200);
    await put(dpo, 'retention.invalidDays', { value: 3650 }).expect(200);
    await put(dpo, 'retention.invalidDays', { value: 29 }).expect(400);
    await put(dpo, 'retention.invalidDays', { value: 3651 }).expect(400);
    expect(await value('retention.invalidDays')).toBe(3650);
    await put(dpo, 'retention.invalidDays', { value: 180 }).expect(200);
  });

  it('duas alterações simultâneas: cada registro com o valor anterior que de fato substituiu', async () => {
    const before = (await audit('SETTING_UPDATED', `resource_id = 'sla.investigationDays'`)).length;
    await Promise.all([
      put(admin, 'sla.investigationDays', { value: 40 }),
      put(admin, 'sla.investigationDays', { value: 50 }),
    ]);
    const rows = (await audit('SETTING_UPDATED', `resource_id = 'sla.investigationDays'`)).slice(before);
    const final = await value('sla.investigationDays');
    const chain = rows.map((r) => r.metadata as { before: number; after: number });
    expect(chain[0].before).toBe(30);
    if (chain.length === 2) expect(chain[1].before).toBe(chain[0].after);
    expect(chain.at(-1)!.after).toBe(final);
    await put(admin, 'sla.investigationDays', { value: 30 }).expect(200);
  });
});
