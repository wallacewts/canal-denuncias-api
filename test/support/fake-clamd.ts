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

export interface FakeClamdOptions {
  /**
   * Guarda os blocos e monta o arquivo recebido (`lastPayload`). Com `false`, a EICAR é procurada numa janela móvel (o
   * fim do bloco anterior mais o bloco atual) e nada do arquivo fica guardado: o teste de memória dos anexos não conta
   * cópias do arquivo que só existem no antivírus falso, dentro do processo do teste (feature 017, R6).
   */
  keepPayload?: boolean;
}

/** Sobe um `clamd` falso em porta livre de 127.0.0.1 (só testes; nunca usado pelo código de `src/`). */
export async function startFakeClamd(
  initial: FakeClamdMode = 'scan',
  { keepPayload = true }: FakeClamdOptions = {},
): Promise<FakeClamd> {
  const sockets = new Set<Socket>();
  const held: Array<() => void> = [];
  let scans = 0;
  let lastPayload: Buffer | null = null;
  const state = { mode: initial };

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    // Leitura em fluxo do `zINSTREAM`: o comando até o NUL, depois blocos `[tamanho][dados]` até o de tamanho zero. Só o
    // comando e os 4 bytes do tamanho são acumulados; os dados vão direto para `onData`, sem recopiar o que chegou.
    let pending = Buffer.alloc(0);
    let commandRead = false;
    let remaining = 0;
    let finished = false;
    const chunks: Buffer[] = [];
    let tail = Buffer.alloc(0);
    let found = false;
    const mode = state.mode;
    const onData = (part: Buffer) => {
      if (keepPayload) {
        chunks.push(Buffer.from(part));
        return;
      }
      const window = Buffer.concat([tail, part]);
      found ||= window.includes(EICAR);
      tail = Buffer.from(window.subarray(Math.max(0, window.length - (EICAR.length - 1))));
    };
    const finish = () => {
      finished = true;
      scans += 1;
      const payload = keepPayload ? Buffer.concat(chunks) : null;
      lastPayload = payload;
      const infected = payload ? payload.includes(EICAR) : found;
      const answer = () => {
        if (socket.destroyed) return;
        if (mode === 'error') socket.end('INSTREAM size limit exceeded. ERROR\0');
        else if (mode === 'garbage') socket.end('XQZ desconhecido\0');
        else socket.end(infected ? 'stream: Eicar-Signature FOUND\0' : 'stream: OK\0');
      };
      if (mode === 'hold') held.push(answer);
      else answer();
    };
    socket.on('data', (data: Buffer) => {
      if (mode === 'silent' || finished) return;
      if (mode === 'close') {
        socket.destroy();
        return;
      }
      let buf = data;
      if (!commandRead) {
        pending = Buffer.concat([pending, buf]);
        const end = pending.indexOf(0);
        if (end < 0) return;
        commandRead = true;
        buf = pending.subarray(end + 1);
        pending = Buffer.alloc(0);
      }
      while (buf.length > 0) {
        if (remaining > 0) {
          const take = Math.min(remaining, buf.length);
          onData(buf.subarray(0, take));
          remaining -= take;
          buf = buf.subarray(take);
          continue;
        }
        const missing = 4 - pending.length;
        pending = Buffer.concat([pending, buf.subarray(0, missing)]);
        buf = buf.subarray(missing);
        if (pending.length < 4) return;
        const size = pending.readUInt32BE(0);
        pending = Buffer.alloc(0);
        if (size === 0) {
          finish();
          return;
        }
        remaining = size;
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
