/** Stable version stamped on every machine-readable JSON payload. */
export const SCHEMA_VERSION = 1;

export const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

/** JSON Schema files shipped with the package for the public JSON outputs. */
export const SCHEMA_PATHS = {
  preflight: "schemas/preflight.schema.json",
  explain: "schemas/explain.schema.json",
  prove: "schemas/prove.schema.json",
} as const;

export type SchemaName = keyof typeof SCHEMA_PATHS;
