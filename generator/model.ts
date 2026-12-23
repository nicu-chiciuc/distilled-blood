export interface Member {
  target: string;
  traits?: Record<string, unknown>;
}
export interface Shape {
  type: string;
  version?: string;
  key?: Member;
  traits?: Record<string, unknown>;
  members?: Record<string, Member>;
  member?: Member;
  value?: Member;
}
export interface Operation {
  name: string;
  id: string;
  method: string;
  uri: string;
  input: string;
  output: string;
  kind: string;
  errors: string[];
  pagination?: Record<string, unknown>;
}
export interface Model {
  provider: string;
  metadata?: { baseUrl?: string };
  resource: string;
  tier: string;
  shapes: Record<string, Shape>;
  operations: Operation[];
}

// Keep original names in the catalog, but share wire behavior across renames.
export function wireProvider(provider: string) {
  return provider === "gcp" ? "google" : provider;
}

export function snake(s: string) {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}
export function pascal(s: string) {
  return snake(s)
    .split("_")
    .map((k) => k.charAt(0).toUpperCase() + k.slice(1))
    .join("");
}
export class Unsupported extends Error {}
export function quote(s: string) {
  if (!/^[ -~]+$/.test(s) || /["\\]/.test(s)) throw new Unsupported("unrepresentable literal");
  return (s.includes("$") ? "r" : "") + JSON.stringify(s);
}
