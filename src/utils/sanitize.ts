/**
 * Safe HTML and URL sanitization utilities.
 * Uses native DOMParser with strict tag/attribute allowlists to prevent
 * script injection while preserving official Thai government document formatting.
 */

const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'center', 'code', 'col', 'colgroup',
  'div', 'em', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li',
  'ol', 'p', 'pre', 's', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody',
  'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul'
]);

const ALLOWED_ATTRS = new Set([
  'align', 'alt', 'border', 'cellpadding', 'cellspacing', 'class', 'color', 'colspan',
  'dir', 'face', 'height', 'href', 'lang', 'rowspan', 'size', 'src', 'style',
  'target', 'title', 'valign', 'width'
]);

const FORBIDDEN_CSS_PATTERNS = /expression\s*\(|javascript:|vbscript:|behavior\s*:|url\s*\(\s*['"]?\s*(?!data:image\/(png|jpeg|jpg|webp|gif);base64,|https?:|\/)/i;

export function sanitizeUrl(rawUrl: string | undefined | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') || trimmed.startsWith('#') || trimmed.startsWith('./') || trimmed.startsWith('../')) {
    return trimmed;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') {
      return trimmed;
    }
  } catch {
    return '';
  }
  return '';
}

export function sanitizeHtml(dirty: string | undefined | null): string {
  if (!dirty || typeof dirty !== 'string') return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return dirty
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(['"]).*?\1/gi, '')
      .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
      .replace(/javascript:/gi, '');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(dirty, 'text/html');

  const sanitizeNode = (node: Node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        const tag = el.tagName.toLowerCase();

        if (!ALLOWED_TAGS.has(tag)) {
          if (['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'textarea', 'button', 'link', 'meta', 'base'].includes(tag)) {
            el.remove();
          } else {
            // Unwrap unknown formatting tags while keeping safe child text
            while (el.firstChild) {
              node.insertBefore(el.firstChild, el);
            }
            el.remove();
          }
          continue;
        }

        const attrs = Array.from(el.attributes);
        for (const attr of attrs) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on') || !ALLOWED_ATTRS.has(name)) {
            el.removeAttribute(attr.name);
            continue;
          }
          if (name === 'href' || name === 'src') {
            const safe = sanitizeUrl(attr.value);
            if (!safe) {
              el.removeAttribute(attr.name);
            } else {
              el.setAttribute(attr.name, safe);
            }
          } else if (name === 'style') {
            if (FORBIDDEN_CSS_PATTERNS.test(attr.value)) {
              el.removeAttribute('style');
            }
          } else if (name === 'target' && attr.value === '_blank') {
            el.setAttribute('rel', 'noopener noreferrer');
          }
        }
        sanitizeNode(el);
      } else if (child.nodeType === Node.COMMENT_NODE) {
        child.remove();
      }
    }
  };

  sanitizeNode(doc.body);
  return doc.body.innerHTML;
}

export function escapeHtml(str: string | undefined | null): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
