/**
 * Parse a port list like "80, 443, 8000-8002" into sorted unique numbers. Returns null on invalid input.
 */
export function parsePorts(input: string): number[] | null {
  const ports = new Set<number>();
  const parts = input.split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return null;
  for (const part of parts) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return null;
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    if (start < 1 || end > 65535 || end < start || end - start > 1000) return null;
    for (let p = start; p <= end; p += 1) ports.add(p);
  }
  return [...ports].sort((a, b) => a - b);
}

export function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** A link target only if it is a relative path or an http(s) URL, otherwise '#' (no javascript: or data: links). */
export function safeHref(url: string | null | undefined): string {
  if (!url) return '#';
  return /^(\/(?!\/)|https?:\/\/)/i.test(url) ? url : '#';
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'canvas';
}

const SVG_PAINT = ['stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'fill', 'fill-opacity', 'opacity'];

/**
 * Copy the computed paint (stroke, fill, …) of the SVG shapes inside `root` into their inline style, so an image
 * export renders lines and label backgrounds that are coloured by CSS classes and variables. html-to-image does not
 * resolve those reliably for SVG (lines disappear, label backgrounds turn black). Returns a function that restores the
 * previous inline styles.
 */
export function inlineSvgPaint(root: Element): () => void {
  const restore: Array<() => void> = [];
  root.querySelectorAll<SVGElement>('svg path, svg rect, svg text, svg circle, svg polyline, svg line, svg polygon')
    .forEach((el) => {
      const computed = getComputedStyle(el);
      const previous = el.getAttribute('style');
      for (const prop of SVG_PAINT) {
        const value = computed.getPropertyValue(prop);
        if (value) el.style.setProperty(prop, value);
      }
      restore.push(() => (previous === null ? el.removeAttribute('style') : el.setAttribute('style', previous)));
    });
  return () => restore.forEach((undo) => undo());
}
