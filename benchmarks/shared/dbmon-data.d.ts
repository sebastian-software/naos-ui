export type Query = { className: string; elapsed: string; id: number; statement: string }
export type Database = {
  count: number
  countClass: string
  name: string
  queries: [Query, Query, Query, Query, Query]
}

export const TICKS: number
export function databasesAt(tick: number): Database[]
