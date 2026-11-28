import { connect } from 'node:net';
import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../common/http/domain-error.js';

const CHUNK = 64 * 1024;

/**
 * Antivírus fora do ar, lento ou com resposta fora do protocolo (D96): o envio é recusado (falha fechada). Mensagem e
 * código fixos, sem conteúdo, nome de arquivo nem resposta do servidor.
 */
export class AntivirusUnavailableError extends DomainError {
  constructor() {
    super(
      HttpStatus.SERVICE_UNAVAILABLE,
      'ANTIVIRUS_UNAVAILABLE',
      'Não foi possível verificar o arquivo agora. Tente de novo mais tarde.',
    );
    this.name = 'AntivirusUnavailableError';
  }
}

export interface ClamavOptions {
  host: string;
  port: number;
  timeoutMs: number;
}

export type ScanResult = 'CLEAN' | 'INFECTED';

/**
 * Cliente mínimo do `clamd` (feature 013, D96), protocolo `zINSTREAM`: comando terminado em byte nulo, blocos de até
 * 64 KiB com o tamanho em 4 bytes big-endian e um bloco de tamanho zero no fim. `stream: OK` → limpo;
 * `stream: <assinatura> FOUND` → infectado (a assinatura é descartada); qualquer outra coisa ou tempo esgotado →
 * `AntivirusUnavailableError`. Nada é logado.
 */
export class ClamavClient {
  constructor(private readonly options: ClamavOptions) {}

  scan(content: Buffer): Promise<ScanResult> {
    return new Promise<ScanResult>((resolve, reject) => {
      const socket = connect({ host: this.options.host, port: this.options.port });
      const parts: Buffer[] = [];
      let settled = false;
      const finish = (error: Error | null, result?: ScanResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (error) reject(error);
        else resolve(result!);
      };
      const timer = setTimeout(() => finish(new AntivirusUnavailableError()), this.options.timeoutMs);
      socket.on('error', () => finish(new AntivirusUnavailableError()));
      socket.on('data', (data) => parts.push(data));
      socket.on('end', () => {
        const answer = Buffer.concat(parts).toString('latin1').replace(/\0+$/, '').trim();
        if (answer === 'stream: OK') finish(null, 'CLEAN');
        else if (/^stream: .+ FOUND$/.test(answer)) finish(null, 'INFECTED');
        else finish(new AntivirusUnavailableError());
      });
      socket.on('close', () => finish(new AntivirusUnavailableError()));
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        for (let offset = 0; offset < content.length; offset += CHUNK) {
          const chunk = content.subarray(offset, offset + CHUNK);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(chunk.length);
          socket.write(size);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4));
      });
    });
  }
}
