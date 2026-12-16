// Turns a length as typed on site into whole millimetres.
//   feet-inches: 14'6  14'6"  14' 6"  14'-6"  14 ft 6 in  14ft6in  2'6  5'  14.5'  14'6 1/2"
//   inches:      6"  30in  30 inches
//   metric:      4420mm  442cm  4.42m  4420  (a bare number is mm, and must be at least 100)
// The text as typed is always stored next to the result, so a conversion can be checked later.

export type LengthResult = { mm: number } | { error: string };

const MM_PER_INCH = 25.4;

export function parseLength(raw: string | null | undefined): LengthResult {
  if (raw == null || raw.trim() === '') return { error: 'empty' };
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[′’‘`´]/g, "'") // ′ ’ ‘ → '
    .replace(/[″“”]|''/g, '"') // ″ “ ” '' → "
    .replace(/\s+/g, ' ');

  let m = s.match(/^(\d+(?:\.\d+)?) ?(mm|cm|m)$/);
  if (m) return finish(Number(m[1]) * { mm: 1, cm: 10, m: 1000 }[m[2] as 'mm' | 'cm' | 'm'], raw);

  // feet, then optional inches (with an optional fraction), then an optional inch mark
  m = s.match(/^(\d+(?:\.\d+)?) ?(?:'|ft|feet|foot) ?-? ?(?:(\d+(?:\.\d+)?)(?: (\d+)\/(\d+))? ?(?:"|in|inch|inches)?)?$/);
  if (m) {
    const inches = (m[2] ? Number(m[2]) : 0) + (m[3] ? Number(m[3]) / Number(m[4]) : 0);
    if (inches >= 12) return { error: `"${raw}": inches must be under 12` };
    return finish((Number(m[1]) * 12 + inches) * MM_PER_INCH, raw);
  }

  m = s.match(/^(\d+(?:\.\d+)?)(?: (\d+)\/(\d+))? ?(?:"|in|inch|inches)$/);
  if (m) return finish((Number(m[1]) + (m[2] ? Number(m[2]) / Number(m[3]) : 0)) * MM_PER_INCH, raw);

  m = s.match(/^\d+$/);
  if (m) {
    if (Number(s) < 100) return { error: `"${raw}" has no unit: write 14' for feet, 6" for inches or 4420 for mm` };
    return finish(Number(s), raw);
  }
  return { error: `"${raw}" could not be read as a length. Try 14'6", 4420mm or 4.42m` };
}

function finish(mm: number, raw: string): LengthResult {
  const rounded = Math.round(mm);
  return rounded > 0 ? { mm: rounded } : { error: `"${raw}" must be more than 0` };
}

/** 4420 → 14' 6"  (nearest quarter inch), for previews. */
export function formatFtIn(mm: number): string {
  const quarterInches = Math.round((mm / MM_PER_INCH) * 4);
  const ft = Math.floor(quarterInches / 48);
  const inches = (quarterInches - ft * 48) / 4;
  return `${ft}' ${inches}"`;
}
