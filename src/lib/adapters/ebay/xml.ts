/**
 * A small, dependency-free XML reader for eBay Trading API responses.
 *
 * Handles what those responses use: nested elements, attributes (for example
 * `<CurrentPrice currencyID="USD">`), CDATA, comments, the XML declaration and
 * the five named entities plus numeric ones. It is deliberately not a general
 * parser: DOCTYPE declarations are skipped and never expanded (no entity
 * tricks), and parsing is iterative so a deeply nested document can't exhaust
 * the call stack.
 */

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Text directly inside this element (trimmed), with entities decoded. */
  text: string;
}

const MAX_DEPTH = 64;

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e: string) => {
    switch (e) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
    }
  });
}

const localName = (n: string) => n.slice(n.indexOf(':') + 1);

function parseAttrs(src: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const name = localName(m[1]);
    if (name === 'xmlns' || m[1].startsWith('xmlns')) continue;
    attrs[name] = decodeEntities(m[3] ?? m[4] ?? '');
  }
  return attrs;
}

/** Parse an XML document and return its root element. Throws on malformed input. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const texts = new Map<XmlNode, string[]>();
  const addText = (node: XmlNode, t: string) => {
    if (!texts.has(node)) texts.set(node, []);
    texts.get(node)!.push(t);
  };

  // Tokens: comments, CDATA, processing instructions, DOCTYPE, tags, text.
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([^\s>\/]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const [token, cdata, closing, rawName, attrSrc, selfClosing, text] = m;
    const top = stack[stack.length - 1];
    if (cdata !== undefined) {
      addText(top, cdata);
    } else if (rawName !== undefined) {
      const name = localName(rawName);
      if (closing) {
        if (stack.length === 1 || top.name !== name) throw new Error(`Malformed XML: unexpected </${name}>`);
        stack.pop();
      } else {
        const node: XmlNode = { name, attrs: parseAttrs(attrSrc ?? ''), children: [], text: '' };
        top.children.push(node);
        if (!selfClosing) {
          if (stack.length > MAX_DEPTH) throw new Error('Malformed XML: nested too deeply');
          stack.push(node);
        }
      }
    } else if (text !== undefined) {
      addText(top, decodeEntities(text));
    } else if (token.startsWith('<!DOCTYPE')) {
      // ignored on purpose
    }
  }
  if (stack.length !== 1) throw new Error(`Malformed XML: <${stack[stack.length - 1].name}> is never closed`);
  for (const [node, parts] of texts) node.text = parts.join('').trim();
  const rootEl = root.children[0];
  if (!rootEl) throw new Error('Malformed XML: no root element');
  return rootEl;
}

/** First descendant along a path of child names, e.g. child(item, 'SellingStatus', 'CurrentPrice'). */
export function child(node: XmlNode | undefined, ...path: string[]): XmlNode | undefined {
  let cur = node;
  for (const name of path) {
    cur = cur?.children.find((c) => c.name === name);
    if (!cur) return undefined;
  }
  return cur;
}

export function childrenOf(node: XmlNode | undefined, ...path: string[]): XmlNode[] {
  if (!node) return [];
  if (path.length === 0) return node.children;
  const parent = path.length > 1 ? child(node, ...path.slice(0, -1)) : node;
  const last = path[path.length - 1];
  return parent ? parent.children.filter((c) => c.name === last) : [];
}

/** Text of a descendant, or undefined when it's missing or empty. */
export function textOf(node: XmlNode | undefined, ...path: string[]): string | undefined {
  const t = child(node, ...path)?.text;
  return t ? t : undefined;
}
