// A comma is a grouping separator, never a decimal separator. Validate before
// removing it so a mistyped/localized amount cannot silently become 100x larger.
// Both Western (1,234,567) and Indian (12,34,567) grouping are supported.
export function normalizeDecimalInput(input: string): string | null {
  const text = input.trim();
  if (!text.includes(',')) return text;
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d*)?$/.test(text)) return null;
  return text.replace(/,/g, '');
}
