/**
 * Validate and parse AC temperature (must be a finite number in 16..30).
 * Returns { valid: true, value: number } or { valid: false, message: string }.
 */
export function parseAcTemperature(raw) {
  if (typeof raw === 'boolean' || raw === '' || (typeof raw === 'string' && raw.trim() === '')) {
    return { valid: false, message: 'Temperature must be a number between 16 and 30°C' };
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 16 || num > 30) {
    return { valid: false, message: 'Temperature must be a number between 16 and 30°C' };
  }
  return { valid: true, value: num };
}
