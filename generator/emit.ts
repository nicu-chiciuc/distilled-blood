import { cloudflareModel } from "./cloudflare.ts";
import { requestCode } from "./request.ts";
import { Shapes, responseType } from "./decode.ts";
import { quote, Unsupported, type Model } from "./model.ts";
import { plan, declarations, type Plan } from "./contract.ts";

// Cloudflare models carry a title followed by a prose description. Keep the
// latter on the callable symbol so it appears in Blood's own documentation.
function description(value: unknown) {
  if (typeof value !== "string") return "";
  const [title, summary] = value.trim().split(/\r?\n\s*\r?\n/);
  const text = (summary || title).replace(/\s+/g, " ").trim();
  return text ? "/// " + text + "\n" : "";
}

function operation(model: Model, p: Plan, shapes: Shapes) {
  const binary = p.kind === "cloudflare" ? p.binary : undefined;
  const empty = p.kind === "cloudflare" && p.empty;
  const discriminated = p.kind === "cloudflare" && p.byMetadata;
  const output = discriminated
    ? p.prefix + "Response"
    : binary
      ? p.prefix + "Response"
      : empty
        ? ""
        : responseType(model, p.op, shapes);
  const { prefix, fn } = p;
  const type = p.pagination ? `sdk.Page<${output}>` : output;
  const err = prefix + "Error";
  if (p.kind === "aws-json") {
    const input = shapes.resolve(model, p.op.input);
    const variants = p.errors.map((name) => name + "(aws.Failure)");
    const declaration = variants.length
      ? "pub enum " + err + " { " + variants.join(", ") + " }\n\n"
      : "";
    const call = `aws.rpc(${quote(p.span)}, ${quote(p.service)}, ${quote(p.target)}, ${quote(p.version)}, std.json.encode(input))?`;
    const rpc = variants.length
      ? `try { ${call} } catch {
        aws.Service.Api(e) => {
${p.errors.map((n) => `            if e.tag == ${quote(n)} { fail ${err}.${n}(move e) }`).join("\n")}
            fail aws.Service.Api(move e)
        },
        _ => ?
    }`
      : call;
    return `${declaration}pub fn ${fn}(input: ${input}) -> ${output}
    needs { aws.Runtime } fails { sdk.TransportError, aws.MissingCredentials, aws.Service, aws.Decode${variants.length ? ", " + err : ""} } {
    let payload = ${rpc}
    std.json.decode<${output}>(payload) ?? fail aws.Decode {}
}`;
  }
  const request = requestCode(model, p, shapes);
  if (p.kind === "stripe-form")
    return `${request}

pub fn ${fn}(input: ${prefix}Request) -> ${type}
    needs { stripe.Runtime } fails { sdk.TransportError, stripe.MissingCredentials, stripe.Failure, stripe.Decode } {
    let payload = stripe.post_form(${quote(p.span)}, stripe.version(), prepare_${fn}(input)?)?
    std.json.decode<${output}>(payload) ?? fail stripe.Decode {}
}`;
  const { errors } = p;
  const variants = [...new Set(errors.map((e) => e.name))];
  const declared = variants.length
    ? `pub enum ${err} { ${variants.map((x) => x + "(cloudflare.Failure)").join(", ")} }\n\n`
    : "";
  const effect = `needs { cloudflare.Runtime } fails { sdk.TransportError, cloudflare.MissingCredentials, cloudflare.Service, cloudflare.Decode${variants.length ? ", " + err : ""} }`;
  const rules = errors.map(
    (rule) =>
      `.{ name: ${quote(rule.name)}, code: ${rule.code}${rule.includes !== undefined ? ", includes: .Some(" + quote(rule.includes) + ")" : ""} }`,
  );
  const spec = `.{ name: ${quote(p.span)}, method: ${quote(p.op.method)}${binary ? ", binary: true" : empty ? ", empty: true" : ""}${rules.length ? ", errors: [" + rules.join(", ") + "]" : ""} }`;
  const call = `cloudflare.execute(${spec}, prepare_${fn}(input)?)?`;
  const dispatch = variants.length
    ? `try { ${call} } catch {
        cloudflare.Service.Api(e) => {
            if e.kind is .Declared(tag) {
${variants.map((name) => `                if tag == ${quote(name)} { fail ${err}.${name}(move e) }`).join("\n")}
            }
            fail cloudflare.Service.Api(move e)
        },
        _ => ?
    }`
    : call;
  const summary = description(model.shapes[p.op.id]?.traits?.["smithy.api#documentation"]);
  const paging = p.pagination
    ? `/// Returns one page. Use ${fn}_items for individual results or ${fn}_pages for page metadata.\n`
    : "";
  const failures = variants.length
    ? `/// Declared errors include ${variants.map((v) => err + "." + v).join(", ")}.\n`
    : "";
  const branches = discriminated && {
    plain: shapes.resolve(model, discriminated.plain),
    tagged: shapes.resolve(model, discriminated.tagged),
  };
  const response = branches
    ? `/// Selected by the request's with_metadata flag, even when no keys match.
pub enum ${output} { Values(${branches.plain}), WithMetadata(${branches.tagged}) }

`
    : binary
      ? `@derive(std.Json)
pub struct ${output} {
    pub body: Vec<u8>,
${binary.map((h) => `    pub ${h.field}: Option<${h.number ? "i64" : "str"}>,`).join("\n")}
}

`
      : "";
  const check = p.validation
    ? `if input.validation is .Strict { cloudflare.check_fields(${quote(p.span)}, page.value, [${p.validation.map(quote).join(", ")}])? }\n    `
    : "";
  const result = branches
    ? `if input.with_metadata ?? false {
        .WithMetadata(cloudflare.decode<${branches.tagged}>(${quote(p.span)}, page.value)?)
    } else {
        .Values(cloudflare.decode<${branches.plain}>(${quote(p.span)}, page.value)?)
    }`
    : binary
      ? `${output} {
${binary.map((h) => `        ${h.field}: cloudflare.${h.number ? "number_header(" + quote(p.span) + ", " : "header("}page, ${quote(h.wire)})${h.number ? "?" : ""},`).join("\n")}
        body: move page.bytes,
    }`
      : empty
        ? ""
        : `${check}let value = cloudflare.decode<${output}>(${quote(p.span)}, page.value)?
    ${p.pagination ? "sdk.Page { value: move value, info: move page.info }" : "move value"}`;
  const main = `${request}

${response}${declared}${summary}${paging}${failures}/// ${p.op.method} ${p.op.uri}
pub fn ${fn}(input: ${prefix}Request)${type ? " -> " + type : ""}
    ${effect} {
    let ${empty ? "_" : "page"} = ${dispatch}${result ? "\n    " + result : ""}
}`;
  if (!p.pagination) return main;
  const item = shapes.resolve(model, p.pagination.item);
  const cursor = p.pagination.strategy === "cloudflare.Cursors";
  return (
    main +
    `

pub struct ${prefix}Pages {
    priv input: ${prefix}Request,
    priv state: ${p.pagination.strategy},
}

/// Iterate over pages of ${fn}. Each next() fetches a page until pagination ends.
pub fn ${fn}_pages(move input: ${prefix}Request) -> ${prefix}Pages {
    let state = ${p.pagination.strategy}.start(${cursor ? "input.cursor" : "input.page, input.per_page"})
    ${prefix}Pages { input: move input, state }
}

pub fn ${prefix}Pages.next(mut pages: ${prefix}Pages) -> Option<${type}>
    ${effect} {
    if pages.state.done { return .None }
    ${cursor ? "pages.input.cursor = pages.state.cursor.clone()" : "pages.input.page = .Some(pages.state.page)"}
    let page = ${fn}(pages.input)?
    ${cursor ? "cloudflare.Cursors.accept(mut pages.state, page.info)" : "if !cloudflare.Pages.accept(mut pages.state, page.info, page.value.len()) { return .None }"}
    .Some(move page)
}

pub struct ${prefix}Items {
    priv pages: ${prefix}Pages,
    priv values: ${output} = [],
    priv index: u64 = 0,
}

/// Iterate over results of ${fn}. The first next() starts the request. Later pages load on demand.
pub fn ${fn}_items(move input: ${prefix}Request) -> ${prefix}Items {
    ${prefix}Items { pages: ${fn}_pages(move input) }
}

pub fn ${prefix}Items.next(mut items: ${prefix}Items) -> Option<${item}>
    ${effect} {
    while items.index == items.values.len() {
        let .Some(page) = ${prefix}Pages.next(mut items.pages)? else { return .None }
        items.values = move page.value
        items.index = 0
    }
    let value = items.values[items.index].clone()
    items.index += 1
    .Some(move value)
}`
  );
}

export function render(model: Model, source: string, selection: string[], namespace: string) {
  model = cloudflareModel(model);
  const descriptor = declarations(source);
  const plans = selection.map((name) => {
    const op = model.operations.find((op) => op.name === name);
    if (!op) throw Error("unknown operation " + name);
    return plan(model, op, descriptor(op));
  });
  if (new Set(plans.map((p) => p.fn)).size !== plans.length)
    throw new Unsupported("operation name collision");
  const shapes = new Shapes(new Set(), "sdk.");
  const code = plans.map((p) => {
    shapes.begin();
    return operation(model, p, shapes);
  });
  return {
    shapes,
    plans,
    source: [`namespace ${namespace}`, shapes.code(), ...code].join("\n\n") + "\n",
  };
}
