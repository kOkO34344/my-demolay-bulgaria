/** Opens the implicit-TLS connection the Gmail provider speaks SMTP over (the only port Supabase allows). */
import type { SmtpConnect, SmtpSocket } from '../core/providers/smtp.ts';

export const smtpConnect: SmtpConnect = async (hostname, port) => {
  const connection = await Deno.connectTls({ hostname, port });
  const buffer = new Uint8Array(4096);
  const socket: SmtpSocket = {
    async read() {
      const count = await connection.read(buffer);
      return count === null ? null : buffer.slice(0, count);
    },
    async write(data) {
      let sent = 0;
      while (sent < data.length) sent += await connection.write(data.subarray(sent));
    },
    close() {
      connection.close();
    },
  };
  return socket;
};
