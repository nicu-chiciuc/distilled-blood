// Only loaded by the Blood run. Distilled owns the operations' declarations,
// error classes, test HTTP client, fixtures and assertions.
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { Duration, Effect, Redacted, Stream } from "effect";
import * as Http from "effect/http/HttpClient";
import { recordNativeExchange } from "./check-native.ts";
import { exchange } from "./transport.ts";
import operations from "./operations.json";

type Secret = Redacted.Redacted<string>;
type Token = { apiBaseUrl: string } & (
  | { type: "apiToken"; apiToken: Secret }
  | { type: "apiKey"; apiKey: Secret; email: string }
  | { type: "oauth"; accessToken: Secret }
);
type Failure = {
  tag: string;
  field?: string | null;
  code?: number | null;
  message?: string;
  retryable?: boolean;
  retry_after?: number | null;
};
type Class = new (values: Record<string, unknown>) => Error;
type Config = { span: string; errors: Class[] };
type RecordValue = Record<string, unknown>;
const pageFields = {
  page: "page",
  count: "count",
  per_page: "perPage",
  total_count: "totalCount",
  total_pages: "totalPages",
  cursor: "cursor",
  cursors: "cursors",
  next_page_token: "nextPageToken",
  page_token: "pageToken",
};

function fields(value: RecordValue, names: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => {
      if (!Object.hasOwn(names, key)) throw Error("Unexpected native field " + key);
      return [names[key], v];
    }),
  );
}

export function constructors(
  credentials: Effect.Effect<Token>,
  mode: Effect.Effect<string>,
  classes: Record<string, Class>,
  retryKey: string,
) {
  function invoke(config: () => Config, input: RecordValue, items: boolean, paginated: boolean) {
    return Effect.gen(function* () {
      const { span, errors } = config();
      if (!Object.hasOwn(operations, span)) throw Error("Unsupported native operation " + span);
      const spec = operations[span as keyof typeof operations];
      if (spec.paginated !== paginated) throw Error("Unexpected factory for " + span);
      for (const key of Object.keys(input))
        if (!spec.inputs.includes(key)) throw Error("Unexpected input " + span + "." + key);
      const validation = yield* mode;
      if (
        validation !== "lenient" &&
        (!spec.validation || !["strict", "additionalProperties"].includes(validation))
      )
        throw Error("Unsupported validation mode for " + span);
      const auth = yield* credentials;
      const secret =
        auth.type === "apiToken"
          ? auth.apiToken
          : auth.type === "apiKey"
            ? auth.apiKey
            : auth.accessToken;
      const http = yield* Http.HttpClient;
      const result = yield* Effect.promise(async () => {
        const exchanges: { path: string; status: number; body: string }[] = [];
        const collected: RecordValue[] = [];
        let info: RecordValue | null | undefined;
        let output: { error: Failure } | { value: RecordValue | RecordValue[] } | undefined;
        await exchange(
          resolve("../replay"),
          {
            operation: span,
            arguments: JSON.stringify(input),
            items,
            token: Redacted.value(secret),
            base: auth.apiBaseUrl,
            auth: auth.type,
            email: auth.type === "apiKey" ? auth.email : "",
            strict: validation === "strict",
          },
          async (line) => {
            if (output) throw Error("Unexpected output after result");
            if (line.startsWith("REQUEST ")) {
              const {
                method,
                url,
                headers,
              }: {
                method: string;
                url: string;
                headers: { name: string; value: string }[];
              } = JSON.parse(line.slice(8));
              if (method !== "GET" || (!items && exchanges.length))
                throw Error("Unexpected native request");
              return Effect.runPromise(
                Effect.gen(function* () {
                  const reply = yield* http.get(url, {
                    headers: headers.map(({ name, value }) => [name, value] as const),
                  });
                  const bytes = new Uint8Array(yield* reply.arrayBuffer);
                  if (!url.startsWith(auth.apiBaseUrl + "/")) throw Error("Unexpected native host");
                  exchanges.push({
                    path: url.slice(auth.apiBaseUrl.length),
                    status: reply.status,
                    body: new TextDecoder().decode(bytes),
                  });
                  return {
                    status: reply.status,
                    body: Array.from(bytes),
                    headers: Object.entries(reply.headers).map(([name, value]) => ({
                      name,
                      value,
                    })),
                  };
                }),
              );
            }
            if (line.startsWith("ERROR ")) output = { error: JSON.parse(line.slice(6)) };
            else if (items && line.startsWith("ITEM "))
              collected.push(fields(JSON.parse(line.slice(5)), spec.fields));
            else if (items && line === "END") output = { value: collected };
            else if (!items && paginated && info === undefined && line.startsWith("INFO "))
              info = JSON.parse(line.slice(5));
            else if (!items && line.startsWith("RESULT ")) {
              const data = JSON.parse(line.slice(7));
              if (!paginated) {
                const value = spec.response === "root" ? data : fields(data, spec.fields);
                if (spec.response === "bytes") {
                  if (
                    !Array.isArray(value.body) ||
                    value.body.some(
                      (n: unknown) =>
                        typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 255,
                    )
                  )
                    throw Error("Malformed binary reply");
                  value.body = Stream.make(Uint8Array.from(value.body));
                }
                output = { value };
              } else {
                if (info === undefined) throw Error("Missing native page metadata");
                const page: RecordValue = {
                  result: data.map((row: RecordValue) => fields(row, spec.fields)),
                };
                if (info !== null)
                  page.resultInfo = fields(
                    Object.fromEntries(Object.entries(info).filter(([, v]) => v !== null)),
                    pageFields,
                  );
                output = { value: page };
              }
            } else throw Error("Unexpected native output");
          },
        );
        if (!output || !exchanges.length) throw Error("Missing native exchange");
        const test = recordNativeExchange();
        if (items)
          appendFileSync(
            "native.jsonl",
            JSON.stringify({
              test,
              operation: span,
              input,
              exchanges,
              names: collected.map((s) => s.name),
            }) + "\n",
          );
        else appendFileSync("calls.jsonl", JSON.stringify({ test, operation: span }) + "\n");
        return output;
      });
      if ("error" in result) {
        const e = result.error;
        const C =
          errors.find((c) => c.name === e.tag) ??
          (Object.hasOwn(classes, e.tag) ? classes[e.tag] : undefined);
        if (!C) throw Error("Unexpected native error " + e.tag);
        if (e.tag === "CloudflareParseError")
          return yield* Effect.fail(
            new C({ body: undefined, cause: { path: e.field == null ? [] : [e.field] } }),
          );
        const err = new C({
          message: e.message,
          code: e.code ?? undefined,
          retryAfter: e.retry_after == null ? undefined : Duration.seconds(e.retry_after),
        });
        if (e.retryable) Object.assign(err, { [retryKey]: {} });
        return yield* Effect.fail(err);
      }
      return result.value;
    });
  }
  const make = (config: () => Config) => (input: RecordValue) =>
    invoke(config, input, false, false);
  // The pinned pagination suite drains each iterator. The Blood consumer
  // performs every pull. This hook cannot test early stream cancellation.
  const makePaginated = (config: () => Config) =>
    Object.assign((input: RecordValue) => invoke(config, input, false, true), {
      items: (input: RecordValue) =>
        Stream.unwrap(
          Effect.map(invoke(config, input, true, true), (rows) => {
            if (!Array.isArray(rows)) throw Error("Expected items");
            return Stream.fromIterable(rows);
          }),
        ),
    });
  return { make, makePaginated };
}
