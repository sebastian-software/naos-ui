export declare const VIRTUAL_WORDS: readonly string[]
export type VirtualRow = { id: number; label: string }
export declare function expectedVirtualLabel(id: number, updates?: number): string
export declare function buildVirtualRows(count: number): VirtualRow[]
