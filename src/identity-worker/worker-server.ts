import { createServer, type Server } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TLSSocket } from 'node:tls';
import type { LoggerService } from '@nestjs/common';
import type { z } from 'zod';
import { KeyServiceUnavailableError } from '../infra/vault/key-service.errors.js';
import {
  revealRequestSchema,
  sealRequestSchema,
  WORKER_MAX_BODY_BYTES,
  WORKER_PATHS,
  type RevealResponse,
  type SealResponse,
  type WorkerErrorCode,
} from '../modules/identity-vault/worker-contract.js';
import { IdentityMissingError, RevealNotAllowedError, type IdentityWorkerService } from './identity-worker.service.js';

export interface WorkerTls {
  ca: Buffer;
  cert: Buffer;
  key: Buffer;
}

export interface WorkerServerOptions {
  tls: WorkerTls;
  /** Nome que o certificado do cliente precisa ter (CN ou SAN DNS). */
  clientName: string;
  service: Pick<IdentityWorkerService, 'seal' | 'reveal'>;
  logger: LoggerService;
}

class HttpFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: WorkerErrorCode,
  ) {
    super(code);
  }
}

/** Nomes do certificado do cliente: CN e SAN do tipo DNS. */
function peerNames(socket: TLSSocket): string[] {
  const cert = socket.getPeerCertificate();
  if (!cert || Object.keys(cert).length === 0) return [];
  const sans = (cert.subjectaltname ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('DNS:'))
    .map((s) => s.slice(4));
  const cn = cert.subject?.CN;
  return [...(typeof cn === 'string' ? [cn] : []), ...sans];
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > WORKER_MAX_BODY_BYTES) throw new HttpFailure(413, 'INVALID_REQUEST');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > WORKER_MAX_BODY_BYTES) throw new HttpFailure(413, 'INVALID_REQUEST');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parse<S extends z.ZodType>(schema: S, raw: Buffer): z.infer<S> {
  let value: unknown;
  try {
    value = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpFailure(400, 'INVALID_REQUEST');
  }
  const result = schema.safeParse(value);
  // As issues do zod não saem daqui: podem citar trechos da identificação.
  if (!result.success) throw new HttpFailure(400, 'INVALID_REQUEST');
  return result.data;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': payload.length,
    'cache-control': 'no-store',
  });
  res.end(payload);
}

/**
 * Servidor interno do identity-worker (D101): HTTPS com TLS 1.3 e certificado obrigatório do cliente, emitido pela CA
 * do canal e com o nome esperado. Duas rotas (`/v1/seal`, `/v1/reveal`), corpo JSON fechado até 16 KiB, erros só com
 * código. O log registra rota, status e código, nunca corpo, identificação ou justificativa.
 */
export function createWorkerServer(options: WorkerServerOptions): Server {
  const { service, logger } = options;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = (req.url ?? '').split('?')[0];
    let status = 200;
    let code: WorkerErrorCode | undefined;
    try {
      const socket = req.socket as TLSSocket;
      if (!socket.authorized || !peerNames(socket).includes(options.clientName)) {
        throw new HttpFailure(403, 'CLIENT_NOT_ALLOWED');
      }
      if (req.method !== 'POST' || (path !== WORKER_PATHS.seal && path !== WORKER_PATHS.reveal)) {
        throw new HttpFailure(404, 'NOT_FOUND');
      }
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
        throw new HttpFailure(400, 'INVALID_REQUEST');
      }
      const raw = await readBody(req);
      if (path === WORKER_PATHS.seal) {
        const sealed = await service.seal(parse(sealRequestSchema, raw));
        const body: SealResponse = { wrappedDek: sealed.wrappedDek, payloadEnc: sealed.payloadEnc.toString('base64') };
        send(res, 200, body);
      } else {
        const identity = await service.reveal(parse(revealRequestSchema, raw));
        const body: RevealResponse = { identity };
        send(res, 200, body);
      }
    } catch (error) {
      if (error instanceof HttpFailure) [status, code] = [error.status, error.code];
      else if (error instanceof RevealNotAllowedError) [status, code] = [403, 'REVEAL_NOT_ALLOWED'];
      else if (error instanceof IdentityMissingError) [status, code] = [404, 'IDENTITY_NOT_FOUND'];
      else if (error instanceof KeyServiceUnavailableError) [status, code] = [503, 'KEY_SERVICE_UNAVAILABLE'];
      else {
        [status, code] = [500, 'INTERNAL_ERROR'];
        // Só o tipo do erro: a mensagem de bibliotecas pode citar dados.
        logger.error({ msg: 'falha no identity-worker', error: (error as Error | null)?.name ?? 'desconhecido' });
      }
      if (!res.headersSent) send(res, status, { code });
    } finally {
      logger.log({ msg: 'identity-worker', path, status, ...(code ? { code } : {}) });
    }
  };

  const server = createServer(
    {
      ca: options.tls.ca,
      cert: options.tls.cert,
      key: options.tls.key,
      minVersion: 'TLSv1.3',
      requestCert: true,
      rejectUnauthorized: true,
    },
    (req, res) => void handle(req, res),
  );
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  return server;
}
