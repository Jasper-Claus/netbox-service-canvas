/**
 * Export of a canvas as a diagrams.net / draw.io file (.drawio, uncompressed XML), built from the same scene as the
 * Excalidraw export. Pure functions, covered by drawio.test.ts. The file is a copy: boxes keep their link to the
 * NetBox object, nothing else links back.
 */
import { lineEnds } from './ends';
import type { SceneBox, SceneLine } from './excalidraw';

/** Text for an XML attribute value. */
export function xmlAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

/** Text for an HTML label (draw.io labels with html=1), before it goes into an attribute. */
function html(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
}

function style(parts: Record<string, string | number | undefined>): string {
  return Object.entries(parts)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join(';') + ';';
}

const round = (n: number) => Math.round(n * 100) / 100;

function geometry(box: SceneBox): string {
  return `<mxGeometry x="${round(box.x)}" y="${round(box.y)}" width="${round(box.width)}" height="${round(box.height)}" as="geometry"/>`;
}

function vertex(id: string, label: string, styleText: string, box: SceneBox): string {
  const cell = `<mxCell style="${xmlAttr(styleText)}" vertex="1" parent="1">${geometry(box)}</mxCell>`;
  // UserObject carries the link to the NetBox object (opens with a click in draw.io)
  if (box.link) return `<UserObject id="${id}" label="${xmlAttr(label)}" link="${xmlAttr(box.link)}">${cell}</UserObject>`;
  return `<mxCell id="${id}" value="${xmlAttr(label)}" ${cell.slice('<mxCell '.length)}`;
}

/** The scene as a .drawio document; `title` names the page. */
export function toDrawio(boxes: SceneBox[], lines: SceneLine[], title = 'Canvas'): string {
  const cells: string[] = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'];
  const ids = new Map<string, string>();
  // Groups first, so they lie behind the boxes in them
  const ordered = [...boxes].sort((a, b) => Number(b.kind === 'group') - Number(a.kind === 'group'));
  ordered.forEach((box, i) => {
    const id = `b${i + 1}`;
    ids.set(box.id, id);
    if (box.kind === 'group') {
      cells.push(vertex(id, html(box.title), style({
        rounded: 1, arcSize: 4, whiteSpace: 'wrap', html: 1, dashed: 1, fillColor: 'none',
        strokeColor: box.stroke ?? '#868e96', fontColor: box.stroke ?? '#495057', align: 'left', verticalAlign: 'top',
        spacingLeft: 10, spacingTop: 4, fontStyle: 1,
      }), box));
    } else if (box.kind === 'note') {
      cells.push(vertex(id, html(box.title), style({
        shape: 'note', size: 14, whiteSpace: 'wrap', html: 1, fillColor: box.background ?? '#ffe082', strokeColor: 'none',
        align: 'left', verticalAlign: 'top', spacingLeft: 8, spacingTop: 4, fontColor: '#2b2b2b',
      }), box));
    } else {
      const label = `<b>${html(box.title)}</b>${(box.lines ?? []).filter(Boolean).map((l) => `<br><font style="font-size:11px">${html(l)}</font>`).join('')}`;
      cells.push(vertex(id, label, style({
        rounded: 1, arcSize: 8, whiteSpace: 'wrap', html: 1, fillColor: box.background ?? '#ffffff',
        strokeColor: box.stroke ?? '#1e1e1e', strokeWidth: 2, align: 'left', verticalAlign: 'top', spacingLeft: 8,
        spacingTop: 4, fontColor: '#1e1e1e',
      }), box));
    }
  });

  const byId = new Map(boxes.map((b) => [b.id, b]));
  lines.forEach((line, i) => {
    const from = byId.get(line.source);
    const to = byId.get(line.target);
    const source = ids.get(line.source);
    const target = ids.get(line.target);
    if (!from || !to || !source || !target) return;
    // Same ends as on the canvas: the facing side (or the chosen one), parallel lines side by side
    const ends = lineEnds(from, to, line.points ?? [], line.from, line.to, line.lane ?? 0);
    const arrows = line.arrows ?? 'end';
    const edgeStyle = style({
      edgeStyle: 'none', html: 1, rounded: 0,
      endArrow: arrows === 'none' ? 'none' : 'classic', startArrow: arrows === 'both' ? 'classic' : 'none',
      strokeColor: line.color ?? '#1e1e1e', strokeWidth: line.dashed ? 1 : 2, dashed: line.dashed ? 1 : 0,
      fontSize: 11, fontColor: line.color ?? '#1e1e1e', labelBackgroundColor: '#ffffff',
      exitX: round((ends.source.x - from.x) / from.width), exitY: round((ends.source.y - from.y) / from.height),
      exitPerimeter: 0,
      entryX: round((ends.target.x - to.x) / to.width), entryY: round((ends.target.y - to.y) / to.height),
      entryPerimeter: 0,
    });
    const points = (line.points ?? []).length
      ? `<Array as="points">${(line.points ?? []).map((p) => `<mxPoint x="${round(p.x)}" y="${round(p.y)}"/>`).join('')}</Array>`
      : '';
    cells.push(
      `<mxCell id="e${i + 1}" value="${xmlAttr(html(line.label ?? ''))}" style="${xmlAttr(edgeStyle)}" edge="1" parent="1" `
      + `source="${source}" target="${target}"><mxGeometry relative="1" as="geometry">${points}</mxGeometry></mxCell>`,
    );
  });

  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<mxfile host="netbox-service-canvas" type="device">'
    + `<diagram id="netbox-service-canvas" name="${xmlAttr(title)}">`
    + '<mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" '
    + 'page="0" pageScale="1" background="#ffffff" math="0" shadow="0">'
    + `<root>${cells.join('')}</root></mxGraphModel></diagram></mxfile>\n`;
}
