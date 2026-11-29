import { expectNoTimeOfDay, reporterTimeLeaks } from './reporter-dates.js';

/** Ids opacos (22 caracteres base64url) que casavam com a regex antiga `/\d{2}:\d{2}|T\d{2}|Z"/` sobre o corpo inteiro. */
const ID_WITH_T = 'abcdQT83bwxyzABCDEFGHI';
const ID_ENDING_Z = 'abcdefghijklmnopqrst9Z';
const ID_WITH_OFFSET = 'abcdefghijklmnopq-1234';

const SHAPE = { dates: ['sentOn', 'on', 'replyDeadline'], ids: ['id', 'messageId'] } as const;

describe('Sem horário nas respostas do denunciante (feature 019, D124)', () => {
  it('aceita datas exatas e ids opacos quaisquer, sem olhar o conteúdo dos ids', () => {
    const body = {
      items: [
        { id: ID_WITH_T, messageId: ID_ENDING_Z, sentOn: '2026-11-28', author: 'TEAM', sizeBytes: 20 },
        { id: ID_WITH_OFFSET, messageId: null, sentOn: '2026-11-29', name: 'anexo-1.txt' },
      ],
      timeline: [{ on: '2026-11-18', status: 'RECEIVED' }],
      replyDeadline: null,
    };
    // A regex antiga, sobre o corpo inteiro, acusava horário por causa dos ids.
    expect(JSON.stringify(body)).toMatch(/\d{2}:\d{2}|T\d{2}|Z"/);
    expect(reporterTimeLeaks(body, SHAPE)).toEqual([]);
    expect(() => expectNoTimeOfDay(body, SHAPE)).not.toThrow();
  });

  it.each([
    ['instante ISO no campo de data', { sentOn: '2026-11-28T13:00:00.000Z' }],
    ['data com hora no campo de data', { sentOn: '2026-11-28 13:00' }],
    ['data fora do formato', { sentOn: '28/11/2026' }],
    ['data como número', { sentOn: 1795955547127 }],
  ])('recusa %s', (_case, body) => {
    expect(reporterTimeLeaks(body, SHAPE)).toEqual(['$.sentOn']);
    expect(() => expectNoTimeOfDay(body, SHAPE)).toThrow();
  });

  it.each([
    ['hora num texto', { body: 'enviado às 13:05' }],
    ['instante ISO num texto', { name: '2026-11-28T13:00:00Z' }],
    ['data e hora ISO sem segundos', { name: 'em 20261128T1300' }],
    ['UTC no fim', { name: 'feito 130000Z' }],
    ['deslocamento de fuso', { name: 'x-03:00' }],
    ['deslocamento de fuso sem dois-pontos', { name: 'x+0300' }],
    ['marca de tempo em milissegundos', { sizeBytes: 1795955547127 }],
    ['marca de tempo em segundos', { count: 1795955547 }],
  ])('recusa %s em campo que não é data nem id', (_case, body) => {
    expect(reporterTimeLeaks(body, SHAPE)).toHaveLength(1);
  });

  it('recusa chave com nome de instante, mesmo com valor de data', () => {
    expect(reporterTimeLeaks({ createdAt: '2026-11-28' }, SHAPE)).toEqual(['$.createdAt']);
    expect(reporterTimeLeaks({ items: [{ readTime: null }] }, SHAPE)).toEqual(['$.items[0].readTime']);
    expect(reporterTimeLeaks({ timestamp: 1 }, SHAPE)).toEqual(['$.timestamp']);
  });

  it('id fora do formato opaco é problema (um UUID v7 embute o instante)', () => {
    expect(reporterTimeLeaks({ id: '019ad1f2-0c3a-7b4e-8f00-123456789abc' }, SHAPE)).toEqual(['$.id']);
    expect(reporterTimeLeaks({ messageId: 'curto' }, SHAPE)).toEqual(['$.messageId']);
  });

  it('procura em objetos e listas aninhados e aponta o caminho', () => {
    const body = { items: [{ sentOn: '2026-11-28' }, { nested: { note: 'às 09:30' } }] };
    expect(reporterTimeLeaks(body, SHAPE)).toEqual(['$.items[1].nested.note']);
  });

  it('textos comuns, códigos e números pequenos passam', () => {
    const body = {
      status: 'AWAITING_REPORTER',
      category: { code: 'VAZAMENTO_TESTE', name: 'Vazamento de teste' },
      mimeType: 'text/plain',
      format: 'pdf',
      timeline: [],
      canReply: true,
      sizeBytes: 10_485_760,
      body: 'Folha de pagamento do setor T2',
    };
    expect(reporterTimeLeaks(body, SHAPE)).toEqual([]);
  });
});
