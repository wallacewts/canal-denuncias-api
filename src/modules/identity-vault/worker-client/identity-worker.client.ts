import { readFile } from 'node:fs/promises';
import { Agent, request } from 'node:https';
import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { z } from 'zod';
import type { Env } from '../../../config/env.schema.js';
import { DomainError } from '../../../common/http/domain-error.js';
import type { IdentityInput } from '../identity-payload.js';
import {
  revealResponseSchema,
  sealResponseSchema,
  WORKER_MAX_BODY_BYTES,
  WORKER_PATHS,
  workerErrorSchema,
} from '../worker-contract.js';

/** Serviço isolado fora do ar, lento, mal configurado ou com resposta fora do contrato (D101). Mensagem fixa. */
export class IdentityServiceUnavailable extends DomainError {
  constructor() {
    super(503, 'IDENTITY_SERVICE_UNAVAILABLE', 'O serviço de identidade está indisponível. Tente de novo mais tarde.');
  }
}

/** O worker recusou a abertura pelas regras dele (D104). */
export class RevealRefusedByWorker extends DomainError {
  constructor() {
    super(403, 'REVEAL_NOT_APPROVED', 'A revelação não está aprovada.');
  }
}

interface WorkerReply {
  status: number;
  body: unknown;
}

/**
 * Cliente da API para o identity-worker (D101): HTTPS com o certificado do cliente, CA do canal e conferência do nome
 * do servidor pelo host da URL; tempo e tamanho de resposta limitados. Nenhum erro carrega corpo de requisição ou de
 * resposta (identificação em claro), como o cliente do Vault (D28). Sem configuração, falha fechada (503).
 */
@Injectable()
export class IdentityWorkerClient {
  private agent?: Promise<Agent>;

  constructor(private readonly config: ConfigService<Env, true>) {}

  async seal(reportId: string, identity: IdentityInput): Promise<{ wrappedDek: string; payloadEnc: Buffer }> {
    const reply = await this.post(WORKER_PATHS.seal, { reportId, identity });
    const body = this.expect(reply, sealResponseSchema);
    return { wrappedDek: body.wrappedDek, payloadEnc: Buffer.from(body.payloadEnc, 'base64') };
  }

  async reveal(requestId: string, requesterId: string): Promise<IdentityInput> {
    const reply = await this.post(WORKER_PATHS.reveal, { requestId, requesterId });
    return this.expect(reply, revealResponseSchema).identity;
  }

  private expect<S extends z.ZodType>(reply: WorkerReply, schema: S): z.infer<S> {
    if (reply.status === 200) {
      const parsed = schema.safeParse(reply.body);
      if (parsed.success) return parsed.data;
      throw new IdentityServiceUnavailable();
    }
    const error = workerErrorSchema.safeParse(reply.body);
    const code = error.success ? error.data.code : null;
    if (reply.status === 403 && code === 'REVEAL_NOT_ALLOWED') throw new RevealRefusedByWorker();
    if (reply.status === 404 && code === 'IDENTITY_NOT_FOUND')
      throw new NotFoundException('Identificação não encontrada.');
    throw new IdentityServiceUnavailable();
  }

  private getAgent(): Promise<Agent> {
    this.agent ??= (async () => {
      const files = [
        this.config.get('IDENTITY_WORKER_CA_FILE', { infer: true }),
        this.config.get('IDENTITY_WORKER_CERT_FILE', { infer: true }),
        this.config.get('IDENTITY_WORKER_KEY_FILE', { infer: true }),
      ];
      if (files.some((f) => !f)) throw new IdentityServiceUnavailable();
      const [ca, cert, key] = await Promise.all(files.map((f) => readFile(f!)));
      return new Agent({ ca, cert, key, minVersion: 'TLSv1.3', keepAlive: true, maxSockets: 16 });
    })().catch((error: unknown) => {
      this.agent = undefined;
      throw error instanceof IdentityServiceUnavailable ? error : new IdentityServiceUnavailable();
    });
    return this.agent;
  }

  private async post(path: string, payload: unknown): Promise<WorkerReply> {
    const base = this.config.get('IDENTITY_WORKER_URL', { infer: true });
    if (!base) throw new IdentityServiceUnavailable();
    const agent = await this.getAgent();
    const url = new URL(path, base);
    const timeout = this.config.get('IDENTITY_WORKER_TIMEOUT_MS', { infer: true });
    const data = Buffer.from(JSON.stringify(payload), 'utf8');

    return new Promise<WorkerReply>((resolve, reject) => {
      // Qualquer falha de rede, TLS ou tempo vira o mesmo 503, sem a causa (pode citar o host ou o corpo).
      const fail = () => reject(new IdentityServiceUnavailable());
      const req = request(
        url,
        {
          method: 'POST',
          agent,
          headers: { 'content-type': 'application/json', 'content-length': data.length },
          signal: AbortSignal.timeout(timeout),
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > WORKER_MAX_BODY_BYTES) {
              res.destroy();
              fail();
              return;
            }
            chunks.push(chunk);
          });
          res.on('error', fail);
          res.on('end', () => {
            let body: unknown = null;
            try {
              body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            } catch {
              body = null;
            }
            resolve({ status: res.statusCode ?? 0, body });
          });
        },
      );
      req.on('error', fail);
      req.end(data);
    });
  }
}
