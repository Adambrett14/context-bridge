import {formatBridge, sampleSource, sampleBridge} from './formats.mjs';

// Preserve every character and match the gateway's per-request allowance.
// Prefer complete messages and leave enough context for the final section.
export function partsOf(source) {
  const parts = [];
  for (let start = 0; start < source.length;) {
    let end = source.length;
    if (end - start > 23000) {
      const limit = Math.min(start + 23000, end - 2500);
      end = source.lastIndexOf('\n', limit - 1) + 1;
      if (end < limit - 4000) end = source.lastIndexOf(' ', limit - 1) + 1;
      if (end < limit - 4000) end = limit;
      if (/[\uDC00-\uDFFF]/.test(source[end])) end--;
    }
    parts.push(source.slice(start, end));
    start = end;
  }
  return parts;
}

export function checkFile(name, bytes) {
  if (!/\.(txt|md)$/i.test(name)) throw Error('Choose a .txt or .md file, or paste the conversation.');
  let text;
  try {
    text = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
  } catch {
    throw Error('Save this file as UTF-8 text or paste the conversation.');
  }
  if (text.includes('\0') || !text.trim()) throw Error('This file has no readable chat text.');
  return text.replace(/\r\n?/g, '\n');
}

export function plan(source) {
  if (source === sampleSource) return [];
  let offset = 0;
  return partsOf(source).map(text => {
    const part = {text,offset};
    offset += text.length;
    return part;
  }).filter(part => part.text.trim());
}

export async function processChat(source, cache, request, progress, signal) {
  if (source === sampleSource) return sampleBridge;
  const parts = plan(source);
  if (!parts.length) throw Error('Paste a chat or add a text file first.');
  for (let i = cache.length; i < parts.length; i++) {
    signal.throwIfAborted();
    progress(i + 1, parts.length);
    const data = await request(parts[i].text);
    signal.throwIfAborted();
    // Fail before caching or copying anything if the output has no matching evidence.
    formatBridge(data, parts[i].text);
    cache.push(data);
  }
  if (cache.length === 1) return cache[0];
  const seen = new Set();
  const items = [];
  for (let i = cache.length - 1; i >= 0; i--) {
    for (const item of cache[i].items) {
      const id = item.kind + ':' + item.text.toLowerCase().trim();
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({...item, offset: parts[i].offset, part:i + 1});
    }
  }
  return {title: cache[0].title, model: cache[0].model, parts: cache.length, items};
}

export function fileFor(bridge, source, type) {
  const stem = bridge.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g,'').slice(0,68);
  const mime = {txt:'text/plain',md:'text/markdown',yaml:'application/yaml'}[type];
  if (!mime) throw Error('Unsupported file type.');
  const data = formatBridge(bridge, source, type === 'yaml' ? type : 'markdown');
  return {name:(stem || 'context')+'-handoff.'+type, blob:new Blob([data],{type:mime+';charset=utf-8'})};
}

// Start clipboard access during the click. The browser receives text only
// when generation succeeds. Cancellation rejects the promised data.
export async function deliver(result, clipboard, Item) {
  if (!clipboard) { result.catch(()=>{}); return false; }
  if (Item && clipboard.write) {
    const data = result.then(text => new Blob([text], {type:'text/plain'}));
    data.catch(()=>{});
    try {
      await clipboard.write([new Item({'text/plain':data})]);
      return true;
    } catch { /* Some browsers only support writeText. */ }
  }
  try {
    const text = await result;
    await clipboard.writeText(text);
    return true;
  } catch { return false; }
}
