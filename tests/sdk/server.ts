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
const client = ["host", "connection", "content-length", "transfer-encoding", "sec-fetch-mode"];
/** Written by a client only when the SDK gives none. */
const defaults: Record<string, RegExp> = {
  "accept-encoding": /gzip|deflate|identity/,
  "accept-language": /^\*$/,
  "user-agent": /^(node|blood)$/,
};

export async function serve() {
  let script: Step[] = [];
  let arrived: Arrived[] = [];
  let last = false;
  const listen = async (origin: "first" | "other") => {
    const server: Server = createServer({ maxHeaderSize: 1 << 20 }, async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const headers = Object.fromEntries(
        Object.entries(request.headers).filter(([name]) => !client.includes(name)),
      ) as Record<string, string>;
      // Fetch adds these two to a request with a condition.
      if (headers["pragma"] === "no-cache") {
        delete headers["pragma"];
        if (headers["cache-control"] === "no-cache") delete headers["cache-control"];
      }
      for (const [name, usual] of Object.entries(defaults))
        if (usual.test(headers[name] ?? "")) delete headers[name];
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
    // Another host, not only another port: each has its own retry budget.
    const host = origin === "first" ? "127.0.0.1" : "localhost";
    return { server, base: `http://${host}:${(server.address() as AddressInfo).port}` };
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
