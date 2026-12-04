export type Row = { id: number; label: string }
export type Card = { id: number; label: string; value: number; active: boolean }

export function buildData(count: number): Row[]
export function buildCards(count: number): Card[]
