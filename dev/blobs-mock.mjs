// Заглушка @netlify/blobs для локального стенда: всё хранится в памяти процесса.
// Поддерживает то, чем пользуется проект: get/getWithMetadata/set/setJSON (onlyIfNew, onlyIfMatch, metadata)/delete/list.
import { randomBytes } from 'node:crypto';

const DB = globalThis.__BLOBS__ || (globalThis.__BLOBS__ = new Map());
const tag = () => randomBytes(8).toString('hex');
function conv(raw, type) {
  if (type === 'json') return JSON.parse(Buffer.from(raw).toString('utf8'));
  if (type === 'arrayBuffer') { const b = Buffer.from(raw); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
  return Buffer.from(raw).toString('utf8');
}
export function getStore(opts) {
  const name = typeof opts === 'string' ? opts : opts.name;
  if (!DB.has(name)) DB.set(name, new Map());
  const m = DB.get(name);
  const write = (key, buf, o = {}) => {
    const cur = m.get(key);
    if (o.onlyIfNew && cur) return { modified: false };
    if (o.onlyIfMatch && (!cur || cur.etag !== o.onlyIfMatch)) return { modified: false };
    const etag = tag();
    m.set(key, { buf, etag, metadata: o.metadata || {} });
    return { modified: true, etag };
  };
  return {
    async get(key, o = {}) { const c = m.get(key); return c ? conv(c.buf, o.type) : null; },
    async getWithMetadata(key, o = {}) { const c = m.get(key); return c ? { data: conv(c.buf, o.type), etag: c.etag, metadata: c.metadata } : null; },
    async getMetadata(key) { const c = m.get(key); return c ? { etag: c.etag, metadata: c.metadata } : null; },
    async set(key, data, o) {
      if (typeof data === 'string') return write(key, Buffer.from(data), o);
      if (data instanceof ArrayBuffer) return write(key, Buffer.from(new Uint8Array(data)), o);
      throw new Error('blobs-mock: unsupported data type');
    },
    async setJSON(key, obj, o) { return write(key, Buffer.from(JSON.stringify(obj)), o); },
    async delete(key) { m.delete(key); },
    async list(o = {}) { return { blobs: [...m.entries()].filter(([k]) => !o.prefix || k.startsWith(o.prefix)).map(([key, v]) => ({ key, etag: v.etag })), directories: [] }; },
  };
}
