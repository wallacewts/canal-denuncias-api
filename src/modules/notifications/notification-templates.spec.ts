import { NotificationKind } from './notification-kind.js';
import { renderNotification } from './notification-templates.js';

const URL = 'https://backoffice.exemplo.com.br';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

describe('modelos de e-mail (NOT-01, D111)', () => {
  const all = Object.values(NotificationKind).map((kind) => ({
    kind,
    mail: renderNotification(kind, { backofficeUrl: URL, counts: { overdue: 3, dueSoon: 7 } }),
  }));

  it.each(all)('$kind: assunto fixo, texto puro, link genérico e aviso de segurança', ({ mail }) => {
    expect(mail.subject).toMatch(/^Canal de Denúncias: /);
    expect(mail.subject).not.toMatch(/\n/);
    expect(mail.text).toContain(`${URL}\n`);
    expect(mail.text).toContain('nenhum dado da denúncia é enviado por e-mail');
    expect(mail.text).not.toMatch(/<[a-z!/]/i);
  });

  it.each(all)('$kind: nenhum protocolo, id, marcador ou nome', ({ mail }) => {
    const whole = `${mail.subject}\n${mail.text}`;
    expect(whole).not.toMatch(/DV-/);
    expect(whole).not.toMatch(UUID);
    expect(whole).not.toContain('XQZ');
    expect(whole).not.toMatch(/Categoria|categoria/);
    expect(whole).not.toMatch(/Olá, [A-Z]/);
  });

  it('os modelos são todos diferentes', () => {
    expect(new Set(all.map((m) => m.mail.subject)).size).toBe(all.length);
  });

  it('o resumo leva só os dois números', () => {
    const { text } = renderNotification(NotificationKind.SLA_DIGEST, {
      backofficeUrl: URL,
      counts: { overdue: 3, dueSoon: 7 },
    });
    expect(text).toContain('Denúncias vencidas: 3');
    expect(text).toContain('Denúncias que vencem nas próximas 24 horas: 7');
    expect(text.replace(URL, '').match(/\d+/g)).toEqual(['3', '24', '7']);
  });

  it('os demais modelos ignoram contagens', () => {
    const { text } = renderNotification(NotificationKind.NEW_REPORT, {
      backofficeUrl: URL,
      counts: { overdue: 913, dueSoon: 857 },
    });
    expect(text).not.toMatch(/913|857/);
  });

  it('o resumo sem contagens é recusado', () => {
    expect(() => renderNotification(NotificationKind.SLA_DIGEST, { backofficeUrl: URL })).toThrow();
  });
});
