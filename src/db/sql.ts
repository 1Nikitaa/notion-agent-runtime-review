export interface QueryResult<Row> {
  rows: Row[];
  rowCount: number;
}

/**
 * Minimal surface over the Postgres driver (node-postgres `Pool`). Parameters
 * are passed positionally as $1, $2, ... exactly as the driver expects.
 */
export interface SqlClient {
  query<Row = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<QueryResult<Row>>;
}
