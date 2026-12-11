/** Minimal D1 surface used by analytics modules (matches Worker bindings). */
export interface AnalyticsD1Statement {
  bind(...values: unknown[]): AnalyticsD1Statement;
  run(): Promise<{ success?: boolean }>;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results?: T[] }>;
}

export interface AnalyticsD1Database {
  prepare(query: string): AnalyticsD1Statement;
}
