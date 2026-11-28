/**
 * Validador mínimo de JSON Schema SÓ DE TESTE, para conferir respostas reais contra o schema publicado no
 * `openapi/admin.json` (o que o cliente gerado do front usa). Cobre o subconjunto que o zod e o componente `ApiError`
 * emitem: tipos, `properties`/`required`/`additionalProperties`, `items`, `enum`, `const`, `anyOf`/`oneOf`, `$ref`
 * local, limites de tamanho e de número, `pattern` e os formatos `uuid` e `date-time`. Devolve a lista de problemas
 * (vazia quando a resposta bate).
 */
export interface JsonSchema {
  $ref?: string;
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  const?: unknown;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

export function checkJsonSchema(
  value: unknown,
  schema: JsonSchema,
  components: Record<string, JsonSchema> = {},
  path = '$',
): string[] {
  if (schema.$ref) {
    const name = schema.$ref.replace('#/components/schemas/', '');
    const target = components[name];
    return target ? checkJsonSchema(value, target, components, path) : [`${path}: $ref ${schema.$ref} ausente`];
  }
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) {
    const ok = variants.filter((v) => checkJsonSchema(value, v, components, path).length === 0).length;
    if (schema.oneOf ? ok !== 1 : ok === 0) return [`${path}: nenhuma alternativa de anyOf/oneOf bate`];
  }
  const problems: string[] = [];
  const actual = typeOf(value);
  if (schema.type) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const matches = allowed.includes(actual) || (actual === 'integer' && allowed.includes('number'));
    if (!matches) return [`${path}: tipo ${actual}, esperado ${allowed.join(' | ')}`];
  }
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${path}: fora do enum`);
  if ('const' in schema && schema.const !== value) problems.push(`${path}: diferente de const`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) problems.push(`${path}: curto demais`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) problems.push(`${path}: longo demais`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) problems.push(`${path}: fora do pattern`);
    if (schema.format === 'uuid' && !UUID.test(value)) problems.push(`${path}: não é uuid`);
    if (schema.format === 'date-time' && !DATE_TIME.test(value)) problems.push(`${path}: não é date-time`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) problems.push(`${path}: abaixo do mínimo`);
    if (schema.maximum !== undefined && value > schema.maximum) problems.push(`${path}: acima do máximo`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) problems.push(`${path}: itens de menos`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) problems.push(`${path}: itens demais`);
    if (schema.items) value.forEach((v, i) => problems.push(...checkJsonSchema(v, schema.items!, components, `${path}[${i}]`)));
  }
  if (actual === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in record)) problems.push(`${path}.${key}: obrigatório ausente`);
    for (const [key, v] of Object.entries(record)) {
      const prop = schema.properties?.[key];
      if (prop) problems.push(...checkJsonSchema(v, prop, components, `${path}.${key}`));
      else if (schema.additionalProperties === false) problems.push(`${path}.${key}: chave a mais`);
      else if (typeof schema.additionalProperties === 'object') {
        problems.push(...checkJsonSchema(v, schema.additionalProperties, components, `${path}.${key}`));
      }
    }
  }
  return problems;
}
