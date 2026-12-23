import { fieldName, kindOf } from "./decode.ts";
import {
  pascal,
  wireProvider,
  quote,
  snake,
  Unsupported,
  type Model,
  type Operation,
} from "./model.ts";

// Only offer a bearer-token shortcut for known service origins. Callers can
// always supply Client directly for custom endpoints and other auth schemes.
export function defaultClient(model: Model) {
  if (model.provider === "cloudflare")
    return { name: "cloudflare", url: "https://api.cloudflare.com/client/v4" };
  if (wireProvider(model.provider) !== "google") return;
  const url = model.metadata?.baseUrl;
  if (!url || !/^https:\/\/[a-zA-Z0-9.-]+\.googleapis\.com\/[\w./-]*$/.test(url)) return;
  return { name: "google_" + snake(model.resource), url: url.replace(/\/$/, "") };
}

// Host parameters belong to the client. Neither request data nor a nextLink
// should be able to choose a different recipient for the client's credentials.
export function endpointFor(model: Model, op: Operation, http: Record<string, unknown>) {
  if (model.provider === "linkedin" && /^\/(rest|v2)\//.test(op.uri)) {
    return {
      type: "LinkedInClient",
      code: "",
      labels: new Set<string>(),
      resolve: "linkedin_resolve(endpoint)",
    };
  }
  if (!["azure", "unifi"].includes(model.provider)) return;
  const members = Object.entries(model.shapes[op.input]?.members ?? {});
  if (model.provider === "unifi") {
    const labels = members.filter(([, m]) => m.traits?.["com.ui#console"] !== undefined);
    if (!labels.length) return;
    if (labels.length !== 1 || !/^[a-z0-9-]+$/.test(model.resource))
      throw new Unsupported("invalid console binding");
    return {
      type: "UnifiClient",
      code: "",
      labels: new Set([labels[0][0]]),
      resolve: `unifi_resolve(endpoint, ${quote(model.resource)})`,
    };
  }
  const labels = new Set(
    members
      .filter(([, m]) => m.traits?.["com.azure.protocols#hostLabel"] !== undefined)
      .map(([key]) => key),
  );
  if (!labels.size) return;
  const template = http.host;
  if (
    typeof template !== "string" ||
    !/^(?:https:\/\/[\w.{}-]+|\{\w+\})(?:\/[\w./-]+)?$/.test(template)
  )
    throw new Unsupported("unrecognized host template");
  const defaults = (http.hostDefaults ?? {}) as Record<string, unknown>;
  const type = "Azure" + pascal(model.resource) + "Client";
  const fields: string[] = [];
  const names = new Set(["authorization", "headers"]);
  const lines = [`    let base = ${quote(template)}`];
  for (const key of [...labels].sort()) {
    const token = `{${key}}`;
    if (
      !template.includes(token) ||
      kindOf(model, model.shapes[op.input].members![key].target) !== "string"
    )
      throw new Unsupported("invalid host label: " + key);
    const prop = "r#" + fieldName(key, names);
    const fallback = defaults[key];
    fields.push(
      `    pub ${prop}: str${typeof fallback === "string" ? " = " + quote(fallback) : ""},`,
    );
    const value = template.startsWith(token)
      ? `endpoint_url(endpoint.${prop}, false)?`
      : `endpoint_dns(endpoint.${prop}, ${!template.includes(token + ".")})?`;
    lines.push(`    base = base.replace(${quote(token)}, ${value})`);
  }
  if (/[{}]/.test([...labels].reduce((s, k) => s.replaceAll("{" + k + "}", ""), template)))
    throw new Unsupported("unbound host template");
  const resolve = "resolve_" + type;
  return {
    type,
    labels,
    resolve: resolve + "(endpoint)",
    code: `pub struct ${type} {
${fields.join("\n")}
    pub authorization: str = "",
    pub headers: Vec<Header> = [],
}

priv fn ${resolve}(endpoint: ${type}) -> Client fails { TransportError } {
${lines.join("\n")}
    Client { base_url: endpoint_url(base, false)?, authorization: endpoint.authorization.clone(), headers: endpoint.headers.clone() }
}`,
  };
}
