import { pascal, wireProvider, type Model, type Operation } from "./model.ts";

type Rule = { variant: string; terms: string[]; message: boolean; body: boolean };
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const literal = (value: string) => JSON.stringify(value).replaceAll("$", "$$$$");

// Lower the literal subset of ECMAScript regexes. Reject any other syntax
// as one unsupported rule rather than running a partial regex on a response.
function patternTest(expr: string, pattern: string) {
  const start = pattern.startsWith("^"),
    end = pattern.endsWith("$");
  const parts = pattern.slice(start ? 1 : 0, end ? -1 : undefined).split(".*");
  if (parts.length > 2 || parts.some((p) => /[\\^$.*+?()[\]{}|\r\n\u2028\u2029]/.test(p))) return;
  return `fault_pattern(${expr}, ${literal(parts[0]!)}, ${literal(parts[1] ?? "")}, ${parts.length === 2}, ${start}, ${end})`;
}

function textTest(expr: string, expected: unknown) {
  if (typeof expected === "string") return `fault_matches(${expr}, ${literal(expected)}, false)`;
  if (isRecord(expected) && Object.keys(expected).length === 1) {
    if (typeof expected.includes === "string")
      return `fault_matches(${expr}, ${literal(expected.includes)}, true)`;
    if (typeof expected.matches === "string") return patternTest(expr, expected.matches);
  }
  return undefined;
}

// These paths name provider envelope fields, not keys guessed by scanning
// text. For default REST errors Distilled reads message, then a string error.
function messageExpr(provider: string): string {
  switch (provider) {
    case "cloudflare":
      return 'if fault_envelope_list(details) { fault_text(details, ["/errors/0/message", "/message"]) } else { fault_text(details, ["/error/message", "/message"]) }';
    case "zerossl":
      return 'fault_text(details, ["/error/type", "/error/info"])';
    case "tencentcloud":
      return 'fault_text(details, ["/Response/Error/Message", "/Response/Error/Code"])';
    case "fly-io":
      return 'fault_text(details, ["/error", "/message"])';
    case "inngest":
      return 'fault_text(details, ["/errors/0/message", "/message", "/error", ""])';
    case "entire":
      return 'fault_text(details, ["/detail", "/error", "/title"])';
    case "bunny":
      return 'fault_text(details, ["/Message", "/error/message", "/detail", "/title", "/error"])';
    case "motherduck":
      return 'fault_text(details, ["/error"])';
    case "polar":
      return 'fault_text(details, ["/detail"])';
    case "stripe":
    case "google":
    case "azure":
    case "anthropic":
    case "hetzner":
    case "prisma":
      return 'fault_text(details, ["/error/message"])';
    default:
      return 'fault_text(details, ["/message", "/error"])';
  }
}

function codeExpr(provider: string) {
  switch (provider) {
    case "cloudflare":
      return 'if fault_envelope_list(details) { fault_code(details, "/errors/0/code") } else { fault_code(details, "/error/code") }';
    case "zerossl":
    case "whatsapp":
      return 'fault_code(details, "/error/code")';
    case "discord":
      return 'fault_code(details, "/code")';
    default:
      return undefined;
  }
}

function compileMatcher(m: unknown, provider: string, variant: string): Rule | undefined {
  if (!isRecord(m)) return;
  const terms: string[] = [];
  for (const [key, expected] of Object.entries(m)) {
    if (
      key === "status" &&
      typeof expected === "number" &&
      Number.isInteger(expected) &&
      expected >= 100 &&
      expected <= 599
    )
      terms.push(`res.status == ${expected}`);
    else if (
      key === "code" &&
      codeExpr(provider) !== undefined &&
      typeof expected === "number" &&
      Number.isSafeInteger(expected) &&
      expected > 0
    )
      terms.push(`code == ${expected}`);
    else if (key === "code" && expected === 0 && provider === "cloudflare") {
      // A missing code *inside a reported error* means zero. No errors at all
      // must not trigger an operation's zero-code rule.
      terms.push("code == 0 && fault_reported(details)");
    } else if (key === "message") {
      const term = textTest("message", expected);
      if (!term) return;
      terms.push(term);
    } else if (key === "headers" && isRecord(expected)) {
      for (const [name, value] of Object.entries(expected)) {
        const term = textTest(`response_header(res, ${literal(name)})`, value);
        if (!term) return;
        terms.push(term);
      }
    } else if (key === "body" && isRecord(expected)) {
      for (const [pointer, value] of Object.entries(expected)) {
        if ((pointer && !pointer.startsWith("/")) || /~(?![01])/.test(pointer)) return;
        const path = literal(pointer);
        const term =
          typeof value === "boolean"
            ? `fault_bool(details, ${path}, ${value})`
            : textTest(`fault_text(details, [${path}])`, value);
        if (!term) return;
        terms.push(term);
      }
    } else return; // A partial match would misclassify other errors at this status.
  }
  if (terms.length) return { variant, terms, message: "message" in m, body: "body" in m };
}

export function checks(
  model: Model,
  op: Operation,
  prefix: string,
  bindPayload = true,
  binary = false,
  protocol?: "xml" | "cbor",
) {
  const cloudflare = model.provider === "cloudflare";
  const aws = model.provider === "aws";
  const tencent = model.provider === "tencentcloud";
  const zerossl = model.provider === "zerossl";
  const awsTags = new Map<string, string>();
  const provider = wireProvider(model.provider);
  const code = codeExpr(provider);
  const cases: Rule[] = [];
  const unmatched = new Set<string>();
  const variants = new Map<string, string>();
  // EC2 has distinct error codes differing only in acronym casing (ID/Id).
  // Preserve both original names when normalizing them would lose a variant.
  const spellings = new Map<string, string>();
  const collisions = new Set<string>();
  if (aws)
    for (const id of op.errors) {
      const normalized = pascal(id.split("#").at(-1)!);
      if (spellings.has(normalized) && spellings.get(normalized) !== id) collisions.add(normalized);
      spellings.set(normalized, id);
    }
  for (const id of op.errors) {
    const traits = model.shapes[id]?.traits ?? {};
    const tag = id.split("#").at(-1)!;
    const normalized = pascal(tag);
    const variant = collisions.has(normalized) ? tag : normalized;
    if (
      !/^[A-Z][A-Za-z0-9]*$/.test(variant) ||
      ["Service", "Http", "Transport", "Decode", "Tencent"].includes(variant) ||
      (variants.has(variant) && variants.get(variant) !== id)
    ) {
      unmatched.add(id + ": error variant collision");
      continue;
    }
    if (aws) {
      // AWS JSON identifies errors by the Smithy shape name. Like Distilled's
      // response parser, register short spellings and prefer later declarations.
      const short = tag.replace(/(?:Exception|Error)$/, "");
      variants.set(variant, id);
      awsTags.set(tag, variant);
      if (short) awsTags.set(short, variant);
      const errorTag = traits["aws.codegen#errorTag"];
      if (typeof errorTag === "string") awsTags.set(errorTag, variant);
      const query = traits["aws.protocols#awsQueryError"];
      if (isRecord(query) && typeof query.code === "string") awsTags.set(query.code, variant);
      continue;
    }
    // A smithy.api#httpError is commonly redundant with a more restrictive
    // matcher. Never insert it as an alternative if the class has matchers.
    const explicit = Object.entries(traits).find(([name]) => name.endsWith("#errorMatchers"));
    const matchers = explicit
      ? explicit[1]
      : traits["smithy.api#httpError"] !== undefined
        ? [{ status: traits["smithy.api#httpError"] }]
        : undefined;
    if (!Array.isArray(matchers) || !matchers.length) {
      unmatched.add(id + ": no HTTP matcher");
      continue;
    }
    for (const matcher of matchers) {
      const compiled = compileMatcher(matcher, provider, variant);
      if (!compiled) {
        unmatched.add(id + ": unsupported matcher");
        continue;
      }
      variants.set(variant, id);
      cases.push(compiled);
    }
  }
  // Same precedence as Distilled's matchTypedError. All constraints must
  // hold. The first declaration wins ties of equal specificity.
  cases.sort((a, b) => b.terms.length - a.terms.length);
  const hasMessage = cases.some((c) => c.message);
  const hasBody = code !== undefined || hasMessage || cases.some((c) => c.body);
  let failed = "res.status < 200 || res.status >= 300";
  if (cloudflare && !binary) failed += " || !succeeded(res.body)?";
  if (tencent) failed += " || tencent is .Some(_)";
  if (zerossl) failed += " || fault_zerossl(res.body)";
  const lines = [
    ...(tencent ? ["    let tencent = fault_tencent_error(res.body)"] : []),
    "    if " + failed + " {",
    ...(hasBody ? ["        let details = std.json.Value.parse(res.body) ?? .Null"] : []),
    "        let code: i64 = " + (code ?? "0"),
    ...(awsTags.size
      ? [
          protocol === "cbor"
            ? '        let tag = cbor_error(res) ?? ""'
            : protocol === "xml"
              ? '        let tag = query_error(res.body) ?? ""'
              : "        let tag = fault_aws_code(res)",
          ...Array.from(
            awsTags,
            ([tag, variant]) => `        if tag == ${literal(tag)} { fail .${variant} }`,
          ),
        ]
      : []),
    ...(hasMessage ? ["        let message = " + messageExpr(provider)] : []),
    ...cases.map((c) => "        if " + c.terms.join(" && ") + " { fail ." + c.variant + " }"),
    ...(tencent
      ? [
          "        if tencent is .Some(.ServiceUnavailable) { fail .Service(.ServiceUnavailable, res.status, 0) }",
          "        if tencent is .Some(kind) { fail .Tencent(kind, res.status) }",
        ]
      : []),
    `        if fault_service(res.status, code, ${cloudflare}, ${cloudflare || tencent}) is .Some(kind) { fail .Service(kind, res.status, code) }`,
    "        fail .Http(res.status, code)",
    "    }",
    ...(cloudflare && !binary
      ? ["    let result = envelope(res.body)?", "    let payload = move result.value"]
      : tencent
        ? ["    let payload = fault_tencent_payload(res.body)?"]
        : bindPayload
          ? ["    let payload: view str = res.body"]
          : []),
  ];
  const tags = [
    ...variants.keys(),
    ...(tencent ? ["Tencent(TencentError, u64)"] : []),
    "Service(ServiceError, u64, i64)",
    "Http(u64, i64)",
    "Transport(TransportError)",
    "Decode",
  ];
  return {
    error: `@derive(Copy)\npub enum ${prefix}Error { ${tags.join(", ")} }`,
    lines,
    unmatched: [...unmatched],
  };
}
