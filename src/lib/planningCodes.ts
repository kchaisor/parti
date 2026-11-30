export interface PlanningAttributes {
  scheme_code?: string | null;
  zone_code?: string | null;
  zone_description?: string | null;
}

export function zoneCode(attrs: PlanningAttributes): string | null {
  const code = attrs.zone_code?.trim().toUpperCase();
  if (!code) return null;
  const schedule = attrs.zone_description?.match(/SCHEDULE\s+(\d+)\s*$/i)?.[1];
  if (schedule && code.endsWith(schedule) && code.length > schedule.length) {
    return code.slice(0, -schedule.length);
  }
  return code;
}

export function overlayCode(attrs: PlanningAttributes): string | null {
  return attrs.scheme_code?.trim().toUpperCase() || null;
}

export function uniqueSorted(codes: (string | null)[]): string[] {
  return [...new Set(codes.filter((c): c is string => !!c))].sort();
}
