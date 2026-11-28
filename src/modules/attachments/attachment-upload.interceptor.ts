import {
  type CallHandler,
  createParamDecorator,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  type NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import { finalize, type Observable } from 'rxjs';
import { DomainError } from '../../common/http/domain-error.js';
import type { Env } from '../../config/env.schema.js';

/** Arquivo recebido em memória (o multer nunca grava em disco aqui). */
export interface UploadedAttachmentFile {
  buffer: Buffer;
  originalname: string;
  size: number;
}

/** O que o interceptor deixa para o serviço: o arquivo ou a recusa por tamanho (gravada na trilha pelo serviço). */
export interface AttachmentUpload {
  file?: UploadedAttachmentFile;
  tooLarge: boolean;
  maxBytes: number;
}

interface UploadRequest {
  file?: UploadedAttachmentFile;
  attachmentUpload?: AttachmentUpload;
}

/** Teto de processamentos simultâneos por instância (D94): o arquivo inteiro fica em memória durante o envio. */
@Injectable()
export class IngestSlots {
  private busy = 0;
  readonly capacity: number;

  constructor(@Inject(ConfigService) config: ConfigService<Env, true>) {
    this.capacity = config.get('ATTACHMENT_INGEST_CONCURRENCY', { infer: true });
  }

  tryAcquire(): boolean {
    if (this.busy >= this.capacity) return false;
    this.busy += 1;
    return true;
  }

  release(): void {
    this.busy = Math.max(0, this.busy - 1);
  }

  get inUse(): number {
    return this.busy;
  }
}

export function invalidUpload(): DomainError {
  return new DomainError(
    HttpStatus.BAD_REQUEST,
    'ATTACHMENT_UPLOAD_INVALID',
    'Envie um único arquivo no campo "file" (multipart/form-data).',
  );
}

/**
 * Recebimento do arquivo (D94): primeiro a vaga (sem vaga, 503 `ATTACHMENTS_BUSY` sem ler o corpo), depois o multer do
 * `@nestjs/platform-express` **em memória** (sem destino nem armazenamento em disco), com a leitura cortada no tamanho máximo,
 * um arquivo e um campo. O estouro de tamanho não responde aqui: segue para o serviço, que grava a recusa na trilha
 * (depois do escopo, na rota da equipe). Outros erros do multer viram 400 com mensagem fixa (nunca o nome do campo ou
 * do arquivo). A vaga é liberada no fim da resposta, com sucesso ou erro.
 */
@Injectable()
export class AttachmentUploadInterceptor implements NestInterceptor {
  private readonly multer: NestInterceptor;
  private readonly maxBytes: number;

  constructor(
    private readonly slots: IngestSlots,
    @Inject(ConfigService) config: ConfigService<Env, true>,
  ) {
    this.maxBytes = config.get('MAX_ATTACHMENT_BYTES', { infer: true });
    const Multer = FileInterceptor('file', {
      limits: { fileSize: this.maxBytes, files: 1, fields: 1, fieldSize: 64, parts: 2, headerPairs: 20 },
      defParamCharset: 'utf8',
    });
    this.multer = new (Multer as unknown as new () => NestInterceptor)();
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    if (!this.slots.tryAcquire()) {
      http.getResponse<{ setHeader(name: string, value: string): void }>().setHeader('Retry-After', '5');
      throw new DomainError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'ATTACHMENTS_BUSY',
        'Muitos arquivos sendo processados agora. Tente de novo em instantes.',
      );
    }
    const request = http.getRequest<UploadRequest>();
    const handle: CallHandler = { handle: () => next.handle().pipe(finalize(() => this.slots.release())) };
    try {
      const observable = await this.multer.intercept(context, {
        handle: () => {
          request.attachmentUpload = { file: request.file, tooLarge: false, maxBytes: this.maxBytes };
          return handle.handle();
        },
      });
      return observable as Observable<unknown>;
    } catch (error) {
      if (error instanceof PayloadTooLargeException) {
        request.attachmentUpload = { tooLarge: true, maxBytes: this.maxBytes };
        return handle.handle();
      }
      this.slots.release();
      throw invalidUpload();
    }
  }
}

/** Arquivo recebido pelo `AttachmentUploadInterceptor`. */
export const UploadedAttachment = createParamDecorator((_: unknown, context: ExecutionContext): AttachmentUpload => {
  const request = context.switchToHttp().getRequest<UploadRequest>();
  return request.attachmentUpload ?? { tooLarge: false, maxBytes: 0 };
});
