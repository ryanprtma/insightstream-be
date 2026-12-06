import { SchemaProviderInterface, SchemaDescription } from "../../application/interfaces/SchemaProviderInterface";
import { DB_SCHEMA } from "../db/schema";

export class StaticSchemaProvider implements SchemaProviderInterface {
  getSchemaDescription(): SchemaDescription {
    const schema: SchemaDescription = {};
    for (const [table, definition] of Object.entries(DB_SCHEMA)) {
      schema[table] = {
        columns: [...definition.columns],
        description: definition.description,
      };
    }
    return schema;
  }
}
