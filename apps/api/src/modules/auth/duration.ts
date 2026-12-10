const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

/** Parses "900", "15m", "1h", "7d" into seconds. Format is validated by env.ts. */
export function parseDurationSeconds(value: string): number {
  const match = /^(\d+)([smhd])?$/.exec(value);
  if (!match) throw new Error(`Invalid duration: ${value}`);
  return Number(match[1]) * (UNIT_SECONDS[match[2] ?? 's'] ?? 1);
}
