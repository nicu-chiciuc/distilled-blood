// Whether each number in the generated types is the kind Distilled's model says.
//
// The comparison in run.ts can't tell: it makes its samples from the same marks that chose
// the types. So this reads the Blood text and looks each struct up in the model by name.
import { models } from "../../src/model.ts";

export async function checkNumbers(sdk: string, api: readonly string[]) {
  const shapes = new Map<string, Record<string, { target: string }>>();
  for (const model of (await models(sdk)).values())
    for (const [id, shape] of Object.entries(model))
      if (shape.type === "structure") shapes.set(id.split("#")[1]!, shape.members ?? {});
  const plain = (name: string) => name.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
  const wrong: string[] = [];
  let checked = 0;
  for (const [, name, body] of api.join("\n").matchAll(/^pub struct (\w+) \{\n([\s\S]*?)^\}/gm)) {
    const members = Object.entries(shapes.get(name!) ?? {});
    for (const [, field, type] of body!.matchAll(/^ {4}pub (?:r#)?(\w+): (.+?)(?: = .*)?,$/gm)) {
      const kind = type!.match(/^(?:Option<)*(i64|f64)>*$/)?.[1];
      const target = members.find(([m]) => plain(m) === plain(field!))?.[1].target;
      const told = { "smithy.api#Integer": "i64", "smithy.api#Double": "f64" }[target ?? ""];
      if (!told) continue;
      checked++;
      if (kind !== told) wrong.push(`${name}.${field} is ${type}, and the model says ${target}`);
    }
  }
  return { checked, wrong };
}
