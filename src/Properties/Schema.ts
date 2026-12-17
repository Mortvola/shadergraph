// A codec owns both conversion and copying. Mutable outputs must never alias inputs.
export interface Codec<T, D = T> {
  readonly kind: string;
  decode(input: unknown): T;
  encode(value: T): D;
}

export function codec<T, D = T>(kind: string, decode: (input: unknown) => T, encode: (value: T) => D): Codec<T, D> {
  return Object.freeze({ kind, decode, encode });
}

function checked<T>(kind: string, accepts: (input: unknown) => input is T) {
  function parse(input: unknown) {
    if (!accepts(input)) throw new TypeError(`Expected ${kind}`);
    return input;
  }
  return Object.freeze({ ...codec(kind, parse, parse), accepts });
}

export const text = checked('string', (v): v is string => typeof v === 'string');
export const flag = checked('boolean', (v): v is boolean => typeof v === 'boolean');

export function numeric(min = -Infinity, max = Infinity) {
  if (!(min <= max)) throw new RangeError('Invalid number bounds');
  const number = checked('number', (v): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max);
  return Object.freeze({ ...number, min, max });
}

export function enumeration<const T extends readonly [string, ...string[]]>(...values: T) {
  const options = Object.freeze([...values]);
  return Object.freeze({
    ...checked('enum', (v): v is T[number] => typeof v === 'string' && options.includes(v)),
    options,
  });
}

export function assetReference(asset: string, { allowZero = false } = {}) {
  const id = checked('asset', (v): v is number =>
    typeof v === 'number' && Number.isInteger(v) && (v > 0 || (allowZero && v === 0)) && v <= 2147483647);
  return Object.freeze({ ...id, asset });
}

function tuple<T extends number[]>(kind: string, length: T['length']) {
  function parse(input: unknown) {
    if (!Array.isArray(input) || input.length !== length) {
      throw new TypeError(`Expected ${kind}`);
    }
    const copy = [...input];
    if (!copy.every(Number.isFinite)) throw new TypeError(`Expected ${kind}`);
    return copy as T;
  }
  return codec(kind, parse, parse);
}

export const vector3 = tuple<[number, number, number]>('vector3', 3);
export const color = tuple<[number, number, number, number]>('color', 4);

export function nullable<T, D>(inner: Codec<T, D>) {
  return codec<T | null, D | null>('nullable',
    input => input === null ? null : inner.decode(input),
    value => value === null ? null : inner.encode(value));
}

export function collection<T, D>(inner: Codec<T, D>) {
  function map<U>(input: unknown, convert: (value: T) => U) {
    if (!Array.isArray(input)) throw new TypeError('Expected an array');
    return Array.from(input, convert);
  }
  return codec<T[], D[]>('collection',
    input => map(input, value => inner.decode(value)),
    values => map(values, value => inner.encode(value)));
}

export function optional<T, D>(inner: Codec<T, D>) {
  return codec<T | undefined, D | undefined>('optional',
    input => input === undefined ? undefined : inner.decode(input),
    value => value === undefined ? undefined : inner.encode(value));
}

type OptionalKeys<T> = { [K in keyof T]-?: undefined extends T[K] ? K : never }[keyof T];
type WithOptional<T> = Omit<T, OptionalKeys<T>> & Partial<Pick<T, OptionalKeys<T>>>;

// Fixed-shape records can be atomic values, e.g. one entry in an ordered collection.
export function record<F extends Record<string, Codec<unknown, unknown>>>(members: F) {
  const fields = Object.entries(members);
  const names = new Set(Object.keys(members));
  type Value = WithOptional<{ [K in keyof F]: ReturnType<F[K]['decode']> }>;
  type Descriptor = WithOptional<{ [K in keyof F]: ReturnType<F[K]['encode']> }>;
  function convert(input: unknown, direction: 'encode' | 'decode') {
    const source = object(input);
    for (const key of Object.keys(source)) {
      if (!names.has(key)) throw new TypeError(`Unknown member ${key}`);
    }
    const result = [];
    for (const [key, type] of fields) {
      const value = type[direction](Object.hasOwn(source, key) ? source[key] : undefined);
      if (value !== undefined) result.push([key, value]);
    }
    return Object.fromEntries(result);
  }
  return codec<Value, Descriptor>('record', input => convert(input, 'decode'), value => convert(value, 'encode'));
}

const defaults = {
  serializable: true, overridable: true, animatable: false, scriptReadable: false, scriptWritable: false,
} as const;
type Options = Partial<Record<keyof typeof defaults, boolean>>;
export type AnimationMetadata = Readonly<{ id: string, component: string, label: string, labels: readonly string[],
  min: number, max: number, base: number, discrete: boolean }>;

type FieldOptions = Options & (
  { animation?: undefined } | { animatable: true, animation: AnimationMetadata }
);

export function field<C extends Codec<unknown, unknown>, const O extends FieldOptions = Record<never, never>>(
  type: C, initial: ReturnType<C['decode']>, options?: O,
) {
  const serialized = type.encode(initial);
  const flags = { ...defaults, ...options } as {
    [K in keyof typeof defaults]: O[K] extends boolean ? O[K] : typeof defaults[K]
  } & Pick<O, Extract<keyof O, 'animation'>>;
  return Object.freeze({
    ...flags,
    codec: Object.freeze(type),
    get defaultValue() { return type.decode(serialized) as ReturnType<C['decode']>; },
  });
}

type Field = Readonly<Required<Options> & {
  animation?: AnimationMetadata, codec: Codec<unknown, unknown>, defaultValue: unknown,
}>;
type Entry = Field & { readonly id: string, readonly path: readonly string[] };
type Fields = { readonly [key: string]: Field | { readonly fields: Fields } };

export function group<const F extends Fields>(fields: F) {
  return Object.freeze({ fields: Object.freeze({ ...fields }) });
}

type Sparse = 'overrides' | 'patch';
type Mode = 'values' | 'descriptor' | Sparse;
type Included<T, M extends Mode> = M extends 'values' ? true
  : T extends { serializable: false } ? false
  : M extends Sparse ? T extends { overridable: false } ? false : true
  : true;
type Shape<F extends Fields, M extends Mode> = {
  -readonly [K in keyof F as Included<F[K], M> extends true ? K : never]:
    F[K] extends { fields: infer G extends Fields } ? Result<G, M>
    : F[K] extends Field ? ReturnType<F[K]['codec'][M extends 'values' | 'overrides' ? 'decode' : 'encode']> : never
};
type Result<F extends Fields, M extends Mode> = M extends Sparse ? Partial<Shape<F, M>> : WithOptional<Shape<F, M>>;
// Complete values may be a discriminated union (Mesh). The component codecs
// determine which fields coexist, while sparse overrides use the field catalog.
export type ValuesOf<C extends { decode(input: unknown): unknown }> = ReturnType<C['decode']>;
export type DescriptorOf<C extends { encode(values: never): unknown }> = ReturnType<C['encode']>;
export type OverridesOf<C extends { fields: Fields }> = Result<C['fields'], 'overrides'>;
export type OverrideDescriptorOf<C extends { fields: Fields }> = Result<C['fields'], 'patch'>;

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Expected an object');
  return input as Record<string, unknown>;
}

function transform(fields: Fields, input: unknown, prefix: string, mode: Mode) {
  const sparse = mode === 'overrides' || mode === 'patch';
  const encode = mode === 'descriptor' || mode === 'patch';
  const source = object(input);
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    if (!Object.hasOwn(fields, key)) throw new TypeError(`Unknown property ${prefix}.${key}`);
  }
  for (const [key, entry] of Object.entries(fields)) {
    const id = prefix + '.' + key;
    const value = Object.hasOwn(source, key) ? source[key] : undefined;
    if (sparse && value === undefined) continue;
    if ('fields' in entry) {
      const nested = transform(entry.fields, value === undefined ? {} : value, id, mode);
      if (!sparse || Object.keys(nested).length) result[key] = nested;
    } else {
      if (!entry.serializable || (sparse && !entry.overridable)) {
        if (sparse && value !== undefined) throw new TypeError(`Cannot override ${id}`);
        if (!encode) result[key] = entry.defaultValue;
        continue;
      }
      try {
        const converted = encode ? entry.codec.encode(value === undefined ? entry.defaultValue : value)
          : value === undefined ? entry.defaultValue : entry.codec.decode(value);
        if (converted !== undefined) result[key] = converted;
      } catch (error) {
        throw new TypeError(`${id}: ${String(error)}`);
      }
    }
  }
  return result;
}

export function defineComponent<const F extends Fields>(id: string, fields: F) {
  const schema = group(fields);
  const entries: Entry[] = [];
  const groups = new Set<string>();
  function discover(children: Fields, path: string[]) {
    for (const [key, entry] of Object.entries(children)) {
      if (!key || key.includes('.') || key === '__proto__') throw new TypeError(`Invalid field ID ${key}`);
      const next = [...path, key];
      if ('fields' in entry) {
        groups.add(next.join('.'));
        discover(entry.fields, next);
      }
      else entries.push(Object.freeze({
        id: [id, ...next].join('.'), path: Object.freeze(next), codec: entry.codec,
        get defaultValue() { return entry.defaultValue; },
        serializable: entry.serializable, overridable: entry.overridable, animatable: entry.animatable,
        animation: entry.animation,
        scriptReadable: entry.scriptReadable, scriptWritable: entry.scriptWritable,
      }));
    }
  }
  if (!id || id.includes('.')) throw new TypeError('Invalid component ID');
  discover(schema.fields, []);
  return Object.freeze({
    id, ...schema, entries: Object.freeze(entries),
    isGroup: (path: string) => groups.has(path),
    decode(input: unknown = {}) {
      return transform(schema.fields, input, id, 'values') as Result<F, 'values'>;
    },
    encode(values: Result<F, 'values'>) {
      return transform(schema.fields, values, id, 'descriptor') as Result<F, 'descriptor'>;
    },
    decodeOverrides(input: unknown) {
      return transform(schema.fields, input, id, 'overrides') as Result<F, 'overrides'>;
    },
    encodeOverrides(values: Result<F, 'overrides'>) {
      return transform(schema.fields, values, id, 'patch') as Result<F, 'patch'>;
    },
  });
}

type Definition = {
  readonly id: string;
  readonly entries: readonly Entry[];
  decode(input?: unknown): unknown;
  encode(values: unknown): unknown;
  decodeOverrides(input: unknown): unknown;
  encodeOverrides(values: unknown): unknown;
};

export class PropertyRegistry {
  private readonly components = new Map<string, Definition>();

  register<C extends Definition>(component: C): C {
    if (this.components.has(component.id)) throw new Error(`Duplicate component ${component.id}`);
    this.components.set(component.id, component);
    return component;
  }

  find(id: string) {
    return this.components.get(id);
  }
}
