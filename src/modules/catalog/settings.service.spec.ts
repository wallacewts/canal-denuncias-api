import type { DataSource } from 'typeorm';
import type { AuditService } from '../audit/audit.service.js';
import { SettingInvalidError, SettingsService, SETTINGS_CACHE_TTL_MS } from './settings.service.js';

const ROWS = [
  ['sla.triageHours', 72],
  ['sla.investigationDays', 30],
  ['reporter.replyDeadlineDays', 30],
  ['identityReveal.windowMinutes', 30],
  ['retention.invalidDays', 180],
  ['retention.unsubstantiatedDays', 365],
  ['retention.substantiatedDays', 1825],
  ['attachments.reporterMaxFiles', 5],
].map(([key, value]) => ({ key, value, updated_at: new Date('2026-11-28T00:00:00Z') }));

function setup(rows: Array<{ key: unknown; value: unknown; updated_at: Date }> = ROWS) {
  let now = 1_000_000;
  const query = vi.fn().mockImplementation(() => Promise.resolve(rows));
  const service = new SettingsService(
    { query } as unknown as DataSource,
    { record: vi.fn() } as unknown as AuditService,
    { now: () => now },
  );
  return { service, query, advance: (ms: number) => (now += ms) };
}

/** Leitura tipada com cache (CAT-03, FR-012, FR-013, research R3). */
describe('SettingsService: leitura e cache', () => {
  it('carrega todas as chaves numa consulta e serve do cache enquanto vale', async () => {
    const { service, query, advance } = setup();
    expect(await service.get('sla.triageHours')).toBe(72);
    expect(await service.get('retention.substantiatedDays')).toBe(1825);
    advance(SETTINGS_CACHE_TTL_MS - 1);
    expect((await service.snapshot())['sla.investigationDays']).toBe(30);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('depois da validade, consulta de novo (outra instância vê a mudança em até 30 s)', async () => {
    const { service, query, advance } = setup();
    await service.get('sla.triageHours');
    advance(SETTINGS_CACHE_TTL_MS);
    await service.get('sla.triageHours');
    expect(query).toHaveBeenCalledTimes(2);
    expect(SETTINGS_CACHE_TTL_MS).toBeLessThanOrEqual(60_000);
  });

  it('invalidate() força a próxima leitura a ir ao banco', async () => {
    const { service, query } = setup();
    await service.get('sla.triageHours');
    service.invalidate();
    await service.get('sla.triageHours');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('chave ausente no banco: erro com código, nunca padrão inventado', async () => {
    const { service } = setup(ROWS.filter((r) => r.key !== 'sla.triageHours'));
    const error = await service.get('sla.investigationDays').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SettingInvalidError);
    expect((error as SettingInvalidError).code).toBe('SETTING_INVALID');
  });

  it.each([['XQZ'], [721], [1.5], [null]])('valor inválido no banco (%j): erro sem ecoar o valor', async (bad) => {
    const { service } = setup(ROWS.map((r) => (r.key === 'sla.triageHours' ? { ...r, value: bad } : r)));
    const error = (await service.snapshot().catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(SettingInvalidError);
    expect(error.message).not.toContain(String(bad));
    expect(error.message).toContain('sla.triageHours');
  });

  it('erro de carga não fica em cache: a leitura seguinte tenta de novo', async () => {
    const { service, query } = setup(ROWS.filter((r) => r.key !== 'sla.triageHours'));
    await service.snapshot().catch(() => undefined);
    await service.snapshot().catch(() => undefined);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
