import type { Database } from "bun:sqlite";

const activeFacts = "SELECT 'memory', id, slug || ' ' || description || ' ' || body FROM memory WHERE state = 'active'";

export function indexMemoryFact(database: Database, id: string): void {
  database.query("DELETE FROM search_index WHERE surface = 'memory' AND entity_id = ?").run(id);
  database.query(`INSERT INTO search_index(surface, entity_id, text) ${activeFacts} AND id = ?`).run(id);
}

export function fillMemorySearch(database: Database): void {
  database.run("DELETE FROM search_index WHERE surface = 'memory'");
  database.run(`INSERT INTO search_index(surface, entity_id, text) ${activeFacts}`);
}
