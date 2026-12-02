/**
 * Text helper for the editor. The editor is English only; `t()` fills in `{name}` placeholders with the values
 * passed in `vars`.
 */
export function t(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}
