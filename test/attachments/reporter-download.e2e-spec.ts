import { Readable } from 'node:stream';
import { Role } from '../../src/common/enums/role.enum.js';
import { HMAC_KEYS, type HmacKeys } from '../../src/infra/auth/hmac-keys.js';
import { attachmentPublicId } from '../../src/modules/attachments/attachment-public-id.js';
import { messagePublicId } from '../../src/modules/messages/message-public-id.js';
import { caseReport } from '../case-management/support.js';
import { createMessage, createUser } from '../support/factories.js';
import { expectNoTimeOfDay } from '../support/reporter-dates.js';
import {
  auditRows,
  createAttachment,
  createAttachmentsApp,
  downloadAsReporter,
  listAsReporter,
  reporterToken,
  uploadAsReporter,
  type AttachmentsApp,
} from './support.js';

const PUBLIC_KEYS = ['author', 'id', 'messageId', 'mimeType', 'name', 'sentOn', 'sizeBytes'];

describe('Anexos: o denunciante lista e baixa (feature 013, US3, ATT-04)', () => {
  let t: AttachmentsApp;
  let keys: HmacKeys;
  let staffId: string;

  beforeAll(async () => {
    t = await createAttachmentsApp();
    keys = t.app.get<HmacKeys>(HMAC_KEYS);
    staffId = (await createUser(t.ds, { roles: [Role.ANALYST], name: 'Fulana XQZ da Silva' })).id;
  });

  afterAll(async () => {
    await t?.close();
  });

  async function prepared(status = 'UNDER_INVESTIGATION') {
    const reportId = await caseReport(t, { status });
    const token = await reporterToken(t, reportId);
    const own = await createAttachment(t, { reportId, content: Buffer.from('prova do denunciante') });
    const teamMessage = await createMessage(t.ds, { reportId, authorType: 'STAFF', authorUserId: staffId });
    const sent = await createAttachment(t, {
      reportId,
      content: Buffer.from('modelo enviado pela equipe'),
      uploader: { type: 'STAFF', userId: staffId, name: 'modelo.txt' },
      messageId: teamMessage,
    });
    const internal = await createAttachment(t, {
      reportId,
      content: Buffer.from('nota interna'),
      uploader: { type: 'STAFF', userId: staffId, name: 'interno.txt' },
    });
    return { reportId, token, own, sent, internal, teamMessage };
  }

  it('lista os próprios e os da equipe ligados a mensagem, sem os internos; sem horário, nome de pessoa nem id interno', async () => {
    const { reportId, token, own, sent, internal, teamMessage } = await prepared();
    const res = await listAsReporter(t, token);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.items).toHaveLength(2);
    for (const item of res.body.items) expect(Object.keys(item).sort()).toEqual(PUBLIC_KEYS);
    expect(res.body.items[0]).toMatchObject({
      id: attachmentPublicId(keys, own.id),
      name: 'anexo-1.txt',
      author: 'REPORTER',
      messageId: null,
    });
    expect(res.body.items[1]).toMatchObject({
      id: attachmentPublicId(keys, sent.id),
      name: 'modelo.txt',
      author: 'TEAM',
      messageId: messagePublicId(keys, teamMessage),
    });
    const body = JSON.stringify(res.body);
    for (const leak of [own.id, sent.id, internal.id, staffId, 'XQZ', 'Fulana', 'CLEAN', 'scanStatus']) {
      expect(body).not.toContain(leak);
    }
    expectNoTimeOfDay(res.body, { dates: ['sentOn'], ids: ['id', 'messageId'] });
    const again = await listAsReporter(t, token);
    expect(again.body.items.map((i: { id: string }) => i.id)).toEqual(res.body.items.map((i: { id: string }) => i.id));
    const viewed = (await auditRows(t, 'ATTACHMENTS_VIEWED')).filter((a) => a.resource_id === reportId);
    expect(viewed[0]).toMatchObject({ actor_type: 'REPORTER', ip: null, user_agent: null, metadata: { count: 2 } });
  });

  it('o id devolvido no envio é o mesmo da lista e baixa o arquivo', async () => {
    const { token } = await prepared();
    const sent = await uploadAsReporter(t, token, Buffer.from('enviado agora'), { filename: 'x.txt' });
    expect(sent.status).toBe(201);
    expectNoTimeOfDay(sent.body, { dates: ['sentOn'], ids: ['id', 'messageId'] });
    const list = await listAsReporter(t, token);
    expect(list.body.items.map((i: { id: string }) => i.id)).toContain(sent.body.id);
    const res = await downloadAsReporter(t, token, sent.body.id);
    expect(res.status).toBe(200);
    expect((res.body as Buffer).toString()).toBe('enviado agora');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="anexo-2.txt"; filename*=UTF-8''anexo-2.txt`);
  });

  it('baixa os próprios e os da equipe ligados a mensagem; ATTACHMENT_DOWNLOADED sem IP', async () => {
    const { reportId, token, own, sent } = await prepared();
    const res = await downloadAsReporter(t, token, attachmentPublicId(keys, own.id));
    expect(res.status).toBe(200);
    expect((res.body as Buffer).toString()).toBe('prova do denunciante');
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    const team = await downloadAsReporter(t, token, attachmentPublicId(keys, sent.id));
    expect((team.body as Buffer).toString()).toBe('modelo enviado pela equipe');
    const audit = (await auditRows(t, 'ATTACHMENT_DOWNLOADED')).filter((a) => a.resource_id === own.id);
    expect(audit).toEqual([
      expect.objectContaining({ actor_type: 'REPORTER', ip: null, user_agent: null, metadata: { reportId } }),
    ]);
  });

  it('anexo de outra denúncia, interno, inexistente ou malformado → o mesmo 404', async () => {
    const { token, internal } = await prepared();
    const other = await prepared();
    const bodies = [];
    for (const id of [
      attachmentPublicId(keys, other.own.id),
      attachmentPublicId(keys, internal.id),
      'AAAAAAAAAAAAAAAAAAAAAA',
      'curto',
      internal.id,
    ]) {
      const res = await downloadAsReporter(t, token, id);
      expect(res.status, id).toBe(404);
      expect(res.headers['cache-control']).toBe('no-store');
      const { requestId: _ignored, ...rest } = JSON.parse((res.body as Buffer).toString()) as Record<string, unknown>;
      bodies.push(JSON.stringify(rest));
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it('denúncia encerrada continua listando e baixando; sem anexos, lista vazia', async () => {
    const { token, own } = await prepared('CONCLUDED');
    expect((await listAsReporter(t, token)).body.items).toHaveLength(2);
    expect((await downloadAsReporter(t, token, attachmentPublicId(keys, own.id))).status).toBe(200);
    const empty = await reporterToken(t, await caseReport(t));
    expect((await listAsReporter(t, empty)).body).toEqual({ items: [] });
  });

  it('integridade adulterada → 500 e trilha', async () => {
    const { token, own } = await prepared();
    await t.storage.put(own.storageKey, Readable.from([Buffer.from('lixo no lugar do arquivo')]));
    const res = await downloadAsReporter(t, token, attachmentPublicId(keys, own.id));
    expect(res.status).toBe(500);
    const failed = (await auditRows(t, 'ATTACHMENT_INTEGRITY_FAILED')).filter((a) => a.resource_id === own.id);
    expect(failed[0]).toMatchObject({ actor_type: 'REPORTER', ip: null, result: 'FAILURE' });
  });

  it('sem credencial → 401 nas duas rotas', async () => {
    expect((await listAsReporter(t, 'invalida')).status).toBe(401);
    expect((await downloadAsReporter(t, 'invalida', 'AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(401);
  });
});
