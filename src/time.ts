// Time in the simulation is a plain text such as 2026-07-01T09:30, so it sorts, stores and compares the same everywhere.
const ms = (t: string) => Date.parse(`${t.length === 10 ? t + 'T00:00' : t}:00Z`)
export const plus = (t: string, days: number, minutes = 0): string => new Date(ms(t) + days * 864e5 + minutes * 6e4).toISOString().slice(0, 16)
export const day = (t: string): string => t.slice(0, 10)
export const daysBetween = (a: string, b: string): number => Math.round((ms(day(b)) - ms(day(a))) / 864e5)
