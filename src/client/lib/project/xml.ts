// The XML of a 3MF project, read piece by piece: the elements with their attributes, never a tree, so that a model of
// hundreds of megabytes costs time and no memory. A stranger's file: no DOCTYPE and no CDATA, a longest tag, a
// deepest level, every element closed as it was opened. Text between the elements says nothing a project needs.
// DOM-free (a worker has no DOMParser).

import { invalid } from './error';

export interface XmlHandler {
  open(name: string, attributes: Attributes): void;
  close?(name: string): void;
}

const MAX_TAG_CHARS = 4 * 1024 * 1024;
const MAX_DEPTH = 32;
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decoded = (text: string) =>
  text.includes('&') ? text.replace(/&(lt|gt|amp|quot|apos);/g, (_, name: string) => NAMED[name]!) : text;

const isSpace = (code: number) => code === 0x20 || code === 0x0a || code === 0x0d || code === 0x09;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const EQUALS = 0x3d;
const SLASH = 0x2f;
const GREATER = 0x3e;

/** The attributes of the element at hand; one object reused for every element: read them before returning. */
export class Attributes {
  size = 0;
  private readonly names: string[] = [];
  private readonly values: string[] = [];

  /** Reads them from `text` between `from` and `to`. */
  read(text: string, from: number, to: number): void {
    this.size = 0;
    let at = from;
    for (;;) {
      while (at < to && isSpace(text.charCodeAt(at))) at += 1;
      if (at >= to) return;
      const start = at;
      while (at < to && text.charCodeAt(at) !== EQUALS && !isSpace(text.charCodeAt(at))) at += 1;
      const name = text.slice(start, at);
      while (at < to && isSpace(text.charCodeAt(at))) at += 1;
      if (text.charCodeAt(at) !== EQUALS || name === '') throw invalid('an attribute has no value');
      at += 1;
      while (at < to && isSpace(text.charCodeAt(at))) at += 1;
      const quote = text.charCodeAt(at);
      if (at >= to || (quote !== QUOTE && quote !== APOSTROPHE)) throw invalid('an attribute has no value');
      const end = text.indexOf(quote === QUOTE ? '"' : "'", at + 1);
      if (end === -1 || end >= to) throw invalid('an attribute is not closed');
      // Two readers could take different ones.
      for (let i = 0; i < this.size; i += 1)
        if (this.names[i] === name) throw invalid('an attribute stands twice in one element');
      this.names[this.size] = name;
      this.values[this.size] = decoded(text.slice(at + 1, end));
      this.size += 1;
      at = end + 1;
    }
  }

  get(name: string): string | undefined {
    for (let i = 0; i < this.size; i += 1) if (this.names[i] === name) return this.values[i];
    return undefined;
  }

  /** By its name without the prefix, which every file may choose. */
  local(name: string): string | undefined {
    for (let i = 0; i < this.size; i += 1) {
      const own = this.names[i]!;
      if (own === name || own.endsWith(`:${name}`)) return this.values[i];
    }
    return undefined;
  }
}

/** Where the tag that begins before `from` ends: the first `>` outside quotes, or -1. */
function tagEnd(text: string, from: number): number {
  let quote = 0;
  for (let at = from; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (quote !== 0) {
      if (code === quote) quote = 0;
    } else if (code === GREATER) return at;
    else if (code === QUOTE || code === APOSTROPHE) quote = code;
  }
  return -1;
}

/** Reads one document; anything that is none is a `ProjectError` `project_invalid`. */
export async function readXml(
  pieces: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  handler: XmlHandler,
): Promise<void> {
  const decoder = new TextDecoder('utf-8');
  const attributes = new Attributes();
  const inside: string[] = [];
  let rootSeen = false;
  let rest = '';

  const take = (last: boolean) => {
    let at = 0;
    for (;;) {
      at = rest.indexOf('<', at);
      if (at === -1) {
        rest = '';
        return;
      }
      const next = rest[at + 1];
      if (next === undefined) break;
      if (next === '!' || next === '?') {
        if (next === '!' && !rest.startsWith('<!--', at)) {
          if (!last && rest.length - at < 4) break;
          throw invalid('an XML file with a DOCTYPE or CDATA');
        }
        const closing = next === '?' ? '?>' : '-->';
        const end = rest.indexOf(closing, at + (next === '?' ? 2 : 4));
        if (end === -1) break;
        at = end + closing.length;
        continue;
      }
      const end = tagEnd(rest, at + 1);
      if (end === -1) break;
      if (next === '/') {
        const name = rest.slice(at + 2, end).trim();
        if (inside.pop() !== name) throw invalid('an XML element is not closed');
        handler.close?.(name);
        at = end + 1;
        continue;
      }
      const empty = rest.charCodeAt(end - 1) === SLASH;
      const to = empty ? end - 1 : end;
      let nameEnd = at + 1;
      while (nameEnd < to && !isSpace(rest.charCodeAt(nameEnd))) nameEnd += 1;
      const name = rest.slice(at + 1, nameEnd);
      if (!/^[A-Za-z_][\w:.-]*$/.test(name)) throw invalid('an XML element has no name');
      if (inside.length === 0 && rootSeen) throw invalid('an XML file with two roots');
      rootSeen = true;
      attributes.read(rest, nameEnd, to);
      handler.open(name, attributes);
      if (empty) handler.close?.(name);
      else if (inside.push(name) > MAX_DEPTH) throw invalid('XML elements are nested too deeply');
      at = end + 1;
    }
    rest = rest.slice(at);
    if (rest.length > MAX_TAG_CHARS) throw invalid('an XML element is too long');
  };

  for await (const piece of pieces) {
    rest += decoder.decode(piece, { stream: true });
    take(false);
  }
  rest += decoder.decode();
  take(true);
  if (!rootSeen || inside.length > 0 || rest !== '') throw invalid('an XML file is cut off');
}
