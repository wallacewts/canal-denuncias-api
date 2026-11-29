import { Role } from '../../src/common/enums/role.enum.js';
import { CliCommandsModule } from '../../src/cli/cli-commands.module.js';
import { CliOutput } from '../../src/cli/cli-output.js';
import { RetentionRunCommand } from '../../src/cli/retention-run.command.js';
import { createCaseApp, DAY, session, type CaseApp } from '../case-management/support.js';
import { createBareReport } from '../support/factories.js';

class CapturedOutput {
  lines: string[] = [];
  info(message: string) {
    this.lines.push(message);
  }
  error(message: string) {
    this.lines.push(message);
  }
}

/**
 * `retention-run` (contracts/retencao-api.md, FR-007, D114): enfileira o job avulso na fila `maintenance`, o processador
 * da API (aqui, no processo do teste) executa, e o comando imprime os totais numa linha JSON.
 */
describe('retention-run (e2e)', () => {
  let t: CaseApp;
  const output = new CapturedOutput();
  let command: RetentionRunCommand;

  beforeAll(async () => {
    t = await createCaseApp({ imports: [CliCommandsModule], overrides: [{ provide: CliOutput, useValue: output }] });
    command = t.app.get(RetentionRunCommand);
    await session(t, Role.DPO);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('expurgo: executa pela fila e imprime { shredded, failed } com código 0', async () => {
    const { id } = await createBareReport(t.ds, {
      status: 'INVALID',
      closedAt: new Date(t.reportsClock.now().getTime() - 60 * DAY),
      retentionUntil: new Date(t.reportsClock.now().getTime() - DAY),
    });
    output.lines = [];
    expect(await command.execute({})).toBe(0);
    expect(output.lines).toEqual([JSON.stringify({ shredded: 1, failed: 0 })]);
    const [row] = (await t.ds.query(`SELECT shredded_at FROM reports WHERE id = $1`, [id])) as Array<{
      shredded_at: Date | null;
    }>;
    expect(row.shredded_at).not.toBeNull();
  });

  it('--cleanup: executa a limpeza e imprime as quantidades', async () => {
    output.lines = [];
    expect(await command.execute({ cleanup: true })).toBe(0);
    expect(JSON.parse(output.lines[0])).toEqual({ sessionsDeleted: expect.any(Number), revealRequestsExpired: 0 });
  });

  it('tempo esgotado: código 1 e mensagem fixa', async () => {
    output.lines = [];
    expect(await command.execute({ timeout: 0.001 })).toBe(1);
    expect(output.lines).toEqual([
      'A rotina de retenção falhou ou passou do tempo. Confira se a API está no ar e rode de novo.',
    ]);
  });
});
