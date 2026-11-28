import { mapValidationIssues } from '../../common/validation/validation-error.mapper.js';
import { reportSubmissionSchema } from './report-submission.schema.js';

const SHORT = 'XQZ';
const DESCRIPTION = 'D'.repeat(100);
const MINIMAL = { reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: DESCRIPTION };
const FULL = {
  ...MINIMAL,
  occurredOn: '2026-11',
  location: 'Sede',
  affectedSystems: 'ERP',
  dataTypes: ['PERSONAL', 'CREDENTIALS'],
  involved: [{ name: 'Fulano' }, { role: 'Gerente' }, { name: 'Beltrano', role: 'Analista' }],
  howKnown: 'Vi a planilha',
  evidenceNotes: 'Print guardado',
};

const accepts = (body: unknown) => reportSubmissionSchema.safeParse(body).success;

/** Rejeita e devolve as issues já no formato da API (sem valores recebidos). */
function issues(body: unknown) {
  const result = reportSubmissionSchema.safeParse(body);
  expect(result.success).toBe(false);
  return mapValidationIssues(result.success ? [] : result.error.issues);
}

/** Schema de entrada do envio (REP-02, feature 009, R5; compatível com o `toSubmission` do portal). */
describe('reportSubmissionSchema', () => {
  it('aceita o corpo mínimo e o completo', () => {
    expect(accepts(MINIMAL)).toBe(true);
    expect(accepts(FULL)).toBe(true);
    expect(accepts({ ...MINIMAL, occurredOn: '2024-02-29' })).toBe(true);
    expect(accepts({ ...MINIMAL, occurredOn: '2026-02' })).toBe(true);
    expect(accepts({ ...MINIMAL, dataTypes: [] })).toBe(true);
  });

  it('aceita a identificação opcional: só nome, ou nome, cargo e contato (feature 014)', () => {
    expect(accepts({ ...MINIMAL, identity: { name: 'Ana' } })).toBe(true);
    expect(accepts({ ...MINIMAL, identity: { name: 'Ana', jobTitle: 'Analista', contact: 'ramal 10' } })).toBe(true);
  });

  it('guarda os textos como recebidos (sem aparar)', () => {
    const description = `  ${'x'.repeat(98)}  `;
    const parsed = reportSubmissionSchema.parse({ ...MINIMAL, description });
    expect(parsed.description).toBe(description);
  });

  it.each([
    // Identificação opcional (feature 014, D106): objeto fechado, nome obrigatório, 200 caracteres por campo.
    ['identificação sem nome', { ...MINIMAL, identity: { jobTitle: SHORT } }],
    ['identificação vazia', { ...MINIMAL, identity: {} }],
    ['campo extra na identificação', { ...MINIMAL, identity: { name: 'Ana', cpf: SHORT } }],
    ['nome da identificação só com espaços', { ...MINIMAL, identity: { name: '   ' } }],
    ['contato com 201', { ...MINIMAL, identity: { name: 'Ana', contact: 'C'.repeat(201) } }],
    ['nome', { ...MINIMAL, name: SHORT }],
    ['e-mail', { ...MINIMAL, email: `${SHORT}@x.com` }],
    ['anexos', { ...MINIMAL, attachments: [SHORT] }],
    ['reporterType fora da lista', { ...MINIMAL, reporterType: SHORT }],
    ['categoryCode fora do formato', { ...MINIMAL, categoryCode: 'data leak' }],
    ['descrição com 99', { ...MINIMAL, description: 'D'.repeat(99) }],
    ['descrição com 10.001', { ...MINIMAL, description: 'D'.repeat(10_001) }],
    ['descrição só com espaços', { ...MINIMAL, description: ' '.repeat(120) }],
    ['texto opcional vazio', { ...MINIMAL, location: '' }],
    ['texto opcional só com espaços', { ...MINIMAL, howKnown: '   ' }],
    ['texto opcional com 2.001', { ...MINIMAL, evidenceNotes: 'E'.repeat(2_001) }],
    ['mês 13', { ...MINIMAL, occurredOn: '2026-13' }],
    ['31 de abril', { ...MINIMAL, occurredOn: '2026-04-31' }],
    ['30 de fevereiro', { ...MINIMAL, occurredOn: '2026-02-30' }],
    ['29 de fevereiro fora de bissexto', { ...MINIMAL, occurredOn: '2025-02-29' }],
    ['tipo de dado fora da lista', { ...MINIMAL, dataTypes: [SHORT] }],
    ['tipo de dado repetido', { ...MINIMAL, dataTypes: ['PERSONAL', 'PERSONAL'] }],
    ['21 envolvidos', { ...MINIMAL, involved: Array.from({ length: 21 }, () => ({ name: 'A' })) }],
    ['envolvido vazio', { ...MINIMAL, involved: [{}] }],
    ['envolvido só com espaços', { ...MINIMAL, involved: [{ name: '  ' }] }],
    ['nome de envolvido com 201', { ...MINIMAL, involved: [{ name: 'N'.repeat(201) }] }],
    ['papel de envolvido com 201', { ...MINIMAL, involved: [{ role: 'R'.repeat(201) }] }],
    ['campo extra no envolvido', { ...MINIMAL, involved: [{ name: 'A', email: SHORT }] }],
  ])('recusa %s sem repetir o valor recebido', (_label, body) => {
    const mapped = issues(body);
    expect(mapped.length).toBeGreaterThan(0);
    expect(JSON.stringify(mapped)).not.toContain(SHORT);
  });

  it('aceita nome e papel com exatamente 200 e textos opcionais com exatamente 2.000', () => {
    expect(accepts({ ...MINIMAL, involved: [{ name: 'N'.repeat(200), role: 'R'.repeat(200) }] })).toBe(true);
    expect(accepts({ ...MINIMAL, location: 'L'.repeat(2_000) })).toBe(true);
    expect(accepts({ ...MINIMAL, description: 'D'.repeat(10_000) })).toBe(true);
  });
});
