export type Field = { name: string; type: number; array: boolean; id: number };
export type Definition = { name: string; kind: number; fields: Field[] };
export type Schema = { definitions: Definition[]; byName: Map<string, number>; byId: Map<number, Field>[] };
export type Keep = Record<string, string[]>;

const BYTE = -2;
const ENUM = 0;
const STRUCT = 1;

export class Reader {
  at = 0;
  private bits = new DataView(new ArrayBuffer(4));
  constructor(private data: string) {}

  byte(): number {
    if (this.at >= this.data.length) throw new Error("the design message is cut");
    return this.data.charCodeAt(this.at++);
  }

  uint(): number {
    let value = 0;
    let shift = 0;
    let byte = 0;
    do {
      byte = this.byte();
      value |= (byte & 127) << shift;
      shift += 7;
    } while ((byte & 128) !== 0 && shift < 35);
    return value >>> 0;
  }

  int(): number {
    const value = this.uint();
    return value & 1 ? ~(value >>> 1) : value >>> 1;
  }

  long() {
    for (let count = 0; count < 9 && (this.byte() & 128) !== 0; count++);
  }

  float(): number {
    const first = this.byte();
    if (first === 0) return 0;
    const read = first | (this.byte() << 8) | (this.byte() << 16) | (this.byte() << 24);
    this.bits.setInt32(0, (read << 23) | (read >>> 9));
    return this.bits.getFloat32(0);
  }

  skipText() {
    const end = this.data.indexOf("\0", this.at);
    if (end < 0) throw new Error("the design message is cut");
    this.at = end + 1;
  }

  text(): string {
    const start = this.at;
    this.skipText();
    const raw = this.data.slice(start, this.at - 1);
    if (!/[^\x00-\x7f]/.test(raw)) return raw;
    return decodeURIComponent([...raw].map((letter) => `%${letter.charCodeAt(0).toString(16).padStart(2, "0")}`).join(""));
  }
}

export function schemaOf(data: string): Schema {
  const reader = new Reader(data);
  const definitions: Definition[] = [];
  const count = reader.uint();
  for (let at = 0; at < count; at++) {
    const name = reader.text();
    const kind = reader.byte();
    const fields: Field[] = [];
    const size = reader.uint();
    for (let one = 0; one < size; one++) fields.push({ name: reader.text(), type: reader.int(), array: (reader.byte() & 1) === 1, id: reader.uint() });
    definitions.push({ name, kind, fields });
  }
  const byName = new Map(definitions.map((found, at) => [found.name, at]));
  return { definitions, byName, byId: definitions.map((found) => new Map(found.fields.map((field) => [field.id, field]))) };
}

function primitive(reader: Reader, type: number) {
  switch (type) {
    case -1:
      return reader.byte() === 1;
    case BYTE:
      return reader.byte();
    case -3:
      return reader.int();
    case -4:
      return reader.uint();
    case -5:
      return reader.float();
    case -6:
      return reader.text();
    default:
      return reader.long();
  }
}

function passed(schema: Schema, reader: Reader, type: number) {
  if (type === -6) reader.skipText();
  else if (type < 0) primitive(reader, type);
  else read(schema, reader, type, {}, false);
}

function passedField(schema: Schema, reader: Reader, field: Field) {
  if (!field.array) return passed(schema, reader, field.type);
  const size = reader.uint();
  if (field.type === BYTE) reader.at += size;
  else for (let at = 0; at < size; at++) passed(schema, reader, field.type);
}

function value(schema: Schema, reader: Reader, field: Field, keep: Keep) {
  const one = () => (field.type < 0 ? primitive(reader, field.type) : read(schema, reader, field.type, keep, true));
  if (!field.array) return one();
  const found = [];
  for (let left = reader.uint(); left > 0; left--) found.push(one());
  return found;
}

function read(schema: Schema, reader: Reader, at: number, keep: Keep, kept: boolean): any {
  const definition = schema.definitions[at];
  if (definition === undefined) throw new Error("the design schema is incomplete");
  if (definition.kind === ENUM) {
    const number = reader.uint();
    return definition.fields.find((field) => field.id === number)?.name ?? number;
  }
  const wanted = kept ? keep[definition.name] : [];
  const found: Record<string, unknown> = {};
  const take = (field: Field) => {
    if (kept && (wanted === undefined || wanted.includes(field.name))) found[field.name] = value(schema, reader, field, keep);
    else passedField(schema, reader, field);
  };
  if (definition.kind === STRUCT) {
    definition.fields.forEach(take);
    return found;
  }
  for (let id = reader.uint(); id !== 0; id = reader.uint()) {
    const field = schema.byId[at].get(id);
    if (field === undefined) throw new Error(`the design message has an unknown field ${id} in ${definition.name}`);
    take(field);
  }
  return found;
}

export function message(schema: Schema, data: string, keep: Keep): any {
  return read(schema, new Reader(data), schema.byName.get("Message") ?? -1, keep, true);
}

export function uint(given: number): number[] {
  const bytes: number[] = [];
  let left = given >>> 0;
  do {
    bytes.push(left > 127 ? (left & 127) | 128 : left);
    left >>>= 7;
  } while (left !== 0);
  return bytes;
}

export function idOf(schema: Schema, definition: string, field: string): number {
  const found = schema.definitions[schema.byName.get(definition) ?? -1]?.fields.find((one) => one.name === field);
  if (found === undefined) throw new Error(`the design schema has no ${definition}.${field}`);
  return found.id;
}
