export interface TableDescription {
  columns: string[];
  description: string;
}

export type SchemaDescription = Record<string, TableDescription>;

export interface SchemaProviderInterface {
  getSchemaDescription(): SchemaDescription;
}
