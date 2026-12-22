export function slugify(text) {
  const slug = (text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/[\s_-]+/g, '_');
  return slug || 'section';
}

export function words(text) {
  return (text ?? '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2);
}

export function squash(text) {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}
