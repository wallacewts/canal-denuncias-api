import { createServer, type Server, type Socket } from 'node:net';

/** Assinatura do arquivo de teste EICAR, montada em partes para o próprio repositório não ser marcado por antivírus. */
export const EICAR = Buffer.from(
  ['X5O!P%@AP[4\\PZX54(P^)7CC)7}', '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!', '$H+H*'].join(''),
  'latin1',
);

/**
 * Modos do `clamd` falso:
 * - `scan`: lê o fluxo `zINSTREAM` e responde `FOUND` se o conteúdo tem a assinatura EICAR, senão `OK`;
 * - `silent`: aceita a conexão e nunca responde (tempo esgotado);
 * - `close`: fecha a conexão logo depois de receber dados;
 * - `error`: responde `INSTREAM size limit exceeded. ERROR`;
 * - `garbage`: responde algo fora do protocolo;
 * - `hold`: como `scan`, mas só responde quando `release()` é chamado (ocupa vagas nos testes de simultâneos).
 */
export type FakeClamdMode = 'scan' | 'silent' | 'close' | 'error' | 'garbage' | 'hold';

export interface FakeClamd {
  readonly port: number;
  mode: FakeClamdMode;
  /** Quantas varreduras completas (fluxo terminado) o servidor recebeu. */
  readonly scans: number;
  /** Último fluxo recebido, montado a partir dos blocos (para conferir o protocolo). */
  readonly lastPayload: Buffer | null;
  /** Libera as conexões retidas no modo `hold`. */
  release(): void;
  close(): Promise<void>;
}

/** Sobe um `clamd` falso em porta livre de 127.0.0.1 (só testes; nunca usado pelo código de `src/`). */
export async function startFakeClamd(initial: FakeClamdMode = 'scan'): Promise<FakeClamd> {
  const sockets = new Set<Socket>();
  const held: Array<() => void> = [];
  let scans = 0;
  let lastPayload: Buffer | null = null;
  const state = { mode: initial };

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    let buffer = Buffer.alloc(0);
    let commandRead = false;
    const chunks: Buffer[] = [];
    const mode = state.mode;
    socket.on('data', (data) => {
      if (mode === 'silent') return;
      if (mode === 'close') {
        socket.destroy();
        return;
      }
      buffer = Buffer.concat([buffer, data]);
      if (!commandRead) {
        const end = buffer.indexOf(0);
        if (end < 0) return;
        commandRead = true;
        buffer = buffer.subarray(end + 1);
      }
      while (buffer.length >= 4) {
        const size = buffer.readUInt32BE(0);
        if (size === 0) {
          scans += 1;
          const payload = Buffer.concat(chunks);
          lastPayload = payload;
          const answer = () => {
            if (socket.destroyed) return;
            if (mode === 'error') socket.end('INSTREAM size limit exceeded. ERROR\0');
            else if (mode === 'garbage') socket.end('XQZ desconhecido\0');
            else socket.end(payload.includes(EICAR) ? 'stream: Eicar-Signature FOUND\0' : 'stream: OK\0');
          };
          if (mode === 'hold') held.push(answer);
          else answer();
          buffer = Buffer.alloc(0);
          return;
        }
        if (buffer.length < 4 + size) return;
        chunks.push(Buffer.from(buffer.subarray(4, 4 + size)));
        buffer = buffer.subarray(4 + size);
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('porta do clamd falso indisponível');

  return {
    port: address.port,
    get mode() {
      return state.mode;
    },
    set mode(value: FakeClamdMode) {
      state.mode = value;
    },
    get scans() {
      return scans;
    },
    get lastPayload() {
      return lastPayload;
    },
    release() {
      for (const answer of held.splice(0)) answer();
    },
    async close() {
      for (const answer of held.splice(0)) answer();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
