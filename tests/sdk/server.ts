// The one server both SDKs call. It follows a script and keeps what arrives.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** What the server does with a request. `{other}` in a header is a second origin. */
export type Step =
  | { status: number; headers: Record<string, string | string[]>; text: string | Buffer }
  /** These bytes instead of a response, and then the connection ends. */
  | { broken: string };

export interface Arrived {
  origin: "first" | "other";
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Written by each HTTP client itself, whatever the SDK asks for. */
const client = [
  ...["host", "connection", "content-length", "accept-encoding", "transfer-encoding"],
  ...["accept-language", "sec-fetch-mode"],
];

export async function serve() {
  let script: Step[] = [];
  let arrived: Arrived[] = [];
  let last = false;
  const listen = async (origin: "first" | "other") => {
    const server: Server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const headers = Object.fromEntries(
        Object.entries(request.headers).filter(([name]) => !client.includes(name)),
      ) as Record<string, string>;
      if (/^(node|blood)$/.test(headers["user-agent"] ?? "")) delete headers["user-agent"];
      const step = script[Math.min(arrived.length, script.length - 1)]!;
      arrived.push({
        origin,
        method: request.method!,
        url: request.url!,
        headers,
        body: Buffer.concat(chunks).toString(),
      });
      if ("broken" in step) return void request.socket.end(step.broken);
      for (const [name, value] of Object.entries(step.headers))
        response.setHeader(
          name,
          typeof value === "string" ? value.replaceAll("{other}", bases.other) : value,
        );
      if (last) response.setHeader("connection", "close");
      response.writeHead(step.status).end(step.status === 204 ? undefined : step.text);
    });
    server.keepAliveTimeout = 0;
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  };
  const [first, other] = [await listen("first"), await listen("other")];
  const bases = { first: first.base, other: other.base };
  return {
    base: bases.first,
    /**
     * Follow this script, and give what arrives until the next one. `close` ends the
     * connection after each response. A client may quietly send again when a connection it
     * reuses breaks, so a script that breaks one has to start on a new one.
     */
    expect(next: Step[], close: boolean) {
      script = next;
      last = close;
      return (arrived = []);
    },
    close() {
      for (const { server } of [first, other]) {
        server.close();
        server.closeAllConnections();
      }
    },
  };
}
