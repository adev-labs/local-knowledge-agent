import { slugify } from './text.js';

const MARKDOWN_HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const NUMBERED_HEADING = /^(\d+(?:\.\d+)*)\.?\s+(\S.*)$/;

function isStructuralLine(line) {
  return line.startsWith('|') || line.startsWith('>') || /^[-*+]\s/.test(line) || /^[-*=_]{3,}$/.test(line);
}

function headingOf(line) {
  const markdown = line.match(MARKDOWN_HEADING);
  if (markdown) return { level: markdown[1].length, title: markdown[2] };
  if (isStructuralLine(line) || line.length > 80) return null;

  const numbered = line.match(NUMBERED_HEADING);
  if (numbered && !/[.!?:;,]$/.test(numbered[2])) {
    return { level: numbered[1].split('.').length, title: numbered[2] };
  }

  const capitals = line.match(/\p{Lu}/gu)?.length ?? 0;
  if (capitals >= 3 && !/\p{Ll}/u.test(line) && /^[\p{L}\p{N}\s\-:,.()&/]+$/u.test(line)) {
    return { level: 1, title: line };
  }
  return null;
}

export function splitIntoSections(text) {
  const sections = [];
  const used = new Map();
  const parents = [];
  let current = { id: 'introduction', title: 'Introduction', parentId: null, lines: [] };
  let inCode = false;

  const flush = () => {
    const body = current.lines.join('\n').trim();
    if (body) sections.push({ id: current.id, title: current.title, parentId: current.parentId, text: body });
  };

  for (const raw of (text ?? '').split('\n')) {
    const line = raw.trim();
    if (line.startsWith('```')) inCode = !inCode;
    const heading = !inCode && line ? headingOf(line) : null;
    if (!heading) {
      current.lines.push(raw);
      continue;
    }
    flush();
    const base = slugify(heading.title);
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    const id = count === 1 ? base : `${base}_${count}`;
    parents.length = heading.level - 1;
    const parentId = parents.findLast(Boolean) ?? null;
    parents[heading.level - 1] = id;
    current = { id, title: heading.title, parentId, lines: [] };
  }
  flush();
  return sections;
}
