import { type Model, Unsupported } from "./model.ts";
import { kindOf, type Shapes } from "./decode.ts";

// Codec definitions commit together with an operation's typed shape graph.
// A rejected operation must not leave helpers referencing rolled-back types.
export abstract class ShapeCodecs {
  protected abstract readonly prefix: string;
  protected readonly recursiveReader: boolean = false;
  protected abstract definition(
    id: string,
    fn: string,
    type: string,
    kind: string,
    writing: boolean,
  ): string;
  private committed = new Map<string, string>();
  private pending = new Map<string, string>();
  private active = new Set<string>();
  private names = new Map<string, string>();

  constructor(
    protected model: Model,
    protected shapes: Shapes,
    private module: number,
  ) {}

  commit() {
    for (const [key, fn] of this.pending) this.committed.set(key, fn);
    this.pending.clear();
  }
  code() {
    return [...this.committed.values()].join("\n\n");
  }

  begin() {
    this.pending.clear();
  }
  protected codec(id: string, writing: boolean, representation?: string): string {
    const type = representation ?? this.shapes.resolve(this.model, id);
    const key = (writing ? "w:" : "r:") + id + ":" + type;
    if (this.active.has(key)) {
      if (!writing && this.recursiveReader) return this.names.get(key)!;
      throw new Unsupported("recursive AWS wire shape");
    }
    let fn = this.names.get(key);
    if (!fn) {
      fn = `${this.prefix}_${writing ? "write" : "read"}_${this.module}_${this.names.size}`;
      this.names.set(key, fn);
    }
    if (this.committed.has(key) || this.pending.has(key)) return fn;
    this.active.add(key);
    try {
      const kind = kindOf(this.model, id);
      this.pending.set(key, this.definition(id, fn, type, kind, writing));
      return fn;
    } finally {
      this.active.delete(key);
    }
  }
}
