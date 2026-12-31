(() => {
  'use strict';
  if (window.PLKiwi) return;

  // Clean-room implementation of the public Kiwi binary wire format specification
  // (LEB128 varUint, ZigZag varInt, rotated IEEE-754 varFloat, null-terminated UTF-8).
  // Intentionally ships NO embedded Figma schema bytes: the user supplies a schema
  // once from their own Figma clipboard capture (stored locally in chrome.storage.local).

  const PRIMITIVES = ['bool', 'byte', 'int', 'uint', 'float', 'string', 'int64', 'uint64'];
  const KINDS = ['ENUM', 'STRUCT', 'MESSAGE'];
  const IDENT_TX = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  const MAGIC = new Uint8Array([102, 105, 103, 45, 107, 105, 119, 105]); // "fig-kiwi"

  class ByteReader {
    constructor(bytes) { this.b = bytes; this.i = 0; this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
    byte() { if (this.i >= this.b.length) throw new Error('Unexpected EOF'); return this.b[this.i++]; }
    varUint() {
      let v = 0, shift = 0;
      while (true) {
        const x = this.byte();
        v |= (x & 0x7f) << shift;
        if (!(x & 0x80)) return v >>> 0;
        shift += 7;
      }
    }
    varInt() { const v = this.varUint(); return (v & 1) ? ~(v >>> 1) : (v >>> 1); }
    str() {
      const start = this.i;
      while (this.i < this.b.length && this.b[this.i] !== 0) this.i++;
      const out = new TextDecoder().decode(this.b.subarray(start, this.i));
      this.i++;
      return out;
    }
  }

  class ByteWriter {
    constructor(cap = 65536) { this.b = new Uint8Array(cap); this.i = 0; this.dv = new DataView(this.b.buffer); }
    grow(need) {
      if (this.i + need <= this.b.length) return;
      let n = this.b.length;
      while (n < this.i + need) n *= 2;
      const nb = new Uint8Array(n);
      nb.set(this.b.subarray(0, this.i));
      this.b = nb;
      this.dv = new DataView(this.b.buffer);
    }
    byte(v) { this.grow(1); this.b[this.i++] = v & 0xff; }
    bytes(arr) { this.varUint(arr.length); this.grow(arr.length); this.b.set(arr, this.i); this.i += arr.length; }
    rawBytes(arr) { this.grow(arr.length); this.b.set(arr, this.i); this.i += arr.length; }
    varUint(v) {
      let x = v >>> 0;
      while (x >= 0x80) { this.byte((x & 0x7f) | 0x80); x >>>= 7; }
      this.byte(x);
    }
    varInt(v) { this.varUint(((v << 1) ^ (v >> 31)) >>> 0); }
    varFloat(v) {
      const tmp = new Float32Array([Number(v) || 0]);
      const u = new Uint32Array(tmp.buffer)[0];
      const rot = ((u >>> 23) | (u << 9)) >>> 0;
      if ((rot & 0xff) === 0) { this.byte(0); return; }
      this.grow(4);
      this.dv.setUint32(this.i, rot, true);
      this.i += 4;
    }
    varUint64(v) {
      let x = BigInt(v || 0);
      for (let k = 0; k < 8 && x >= 0x80n; k++) { this.byte(Number((x & 0x7fn) | 0x80n)); x >>= 7n; }
      this.byte(Number(x & 0xffn));
    }
    varInt64(v) {
      const x = BigInt(v || 0);
      this.varUint64(x < 0n ? ~(x << 1n) : (x << 1n));
    }
    str(s) {
      const enc = new TextEncoder().encode(String(s ?? '').replace(/\0/g, ''));
      this.grow(enc.length + 1);
      this.b.set(enc, this.i);
      this.i += enc.length;
      this.b[this.i++] = 0;
    }
    out() { return this.b.subarray(0, this.i); }
  }

  function decodeSchema(bytes) {
    const r = new ByteReader(bytes);
    const defCount = r.varUint();
    const defs = [];
    for (let i = 0; i < defCount; i++) {
      const name = r.str();
      const kindIdx = r.byte();
      const kind = KINDS[kindIdx];
      const fieldCount = r.varUint();
      const fields = [];
      for (let j = 0; j < fieldCount; j++) {
        const fname = r.str();
        const type = r.varInt();
        const isArray = Boolean(r.byte() & 1);
        const value = r.varUint();
        fields.push({ name: fname, type, isArray, value });
      }
      defs.push({ name, kind, fields });
    }
    const byName = new Map(defs.map(d => [d.name, d]));
    return { defs, byName };
  }

  function encodeFieldVal(w, schema, typeId, val) {
    if (typeId < 0) {
      const p = PRIMITIVES[~typeId];
      if (p === 'bool') w.byte(val ? 1 : 0);
      else if (p === 'byte') w.byte(val | 0);
      else if (p === 'int') w.varInt(val | 0);
      else if (p === 'uint') w.varUint(val >>> 0);
      else if (p === 'float') w.varFloat(val);
      else if (p === 'string') w.str(val);
      else if (p === 'int64') w.varInt64(val);
      else if (p === 'uint64') w.varUint64(val);
      return;
    }
    const def = schema.defs[typeId];
    if (!def) throw new Error(`Unknown Kiwi type index ${typeId}`);
    if (def.kind === 'ENUM') {
      const hit = typeof val === 'string'
        ? def.fields.find(f => f.name === val)
        : def.fields.find(f => f.value === val);
      if (hit) { w.varUint(hit.value); return; }
      const fallback = ['NORMAL', 'NONE', 'AUTO', 'MIN', 'UNSET']
        .map(n => def.fields.find(f => f.name === n))
        .find(Boolean) || def.fields[0];
      w.varUint(fallback ? fallback.value : 0);
      return;
    }
    if (def.kind === 'STRUCT') {
      for (const f of def.fields) {
        const fv = val && val[f.name];
        if (f.isArray) {
          const arr = Array.isArray(fv) ? fv : [];
          w.varUint(arr.length);
          for (const it of arr) encodeFieldVal(w, schema, f.type, it);
        } else {
          encodeFieldVal(w, schema, f.type, fv);
        }
      }
      return;
    }
    // MESSAGE
    if (val && typeof val === 'object') {
      for (const f of def.fields) {
        const fv = val[f.name];
        if (fv === undefined || fv === null) continue;
        w.varUint(f.value);
        if (f.isArray) {
          if (f.type === ~1 && fv instanceof Uint8Array) w.bytes(fv);
          else {
            w.varUint(fv.length);
            for (const it of fv) encodeFieldVal(w, schema, f.type, it);
          }
        } else {
          encodeFieldVal(w, schema, f.type, fv);
        }
      }
    }
    w.varUint(0);
  }

  function encodeMessage(schema, rootName, value) {
    const idx = schema.defs.findIndex(d => d.name === rootName);
    if (idx < 0) throw new Error(`Schema missing root type "${rootName}"`);
    const w = new ByteWriter();
    encodeFieldVal(w, schema, idx, value);
    return w.out();
  }

  async function deflateRaw(bytes) {
    const cs = new CompressionStream('deflate-raw');
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer());
  }
  async function inflateRaw(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer());
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  // Extract schema version + deflated schema bytes directly from the USER'S OWN Figma clipboard HTML
  function extractSchemaFromClipboardHtml(html) {
    const m = String(html || '').match(/<!--\(figma\)([\s\S]*?)\(\/figma\)-->/);
    if (!m) throw new Error('No Figma clipboard payload found. Copy any shape in Figma first.');
    const raw = b64ToBytes(m[1].replace(/\s+/g, ''));
    if (raw.length < 16) throw new Error('Figma payload too short.');
    const magic = String.fromCharCode(...raw.subarray(0, 8));
    if (magic !== 'fig-kiwi') throw new Error(`Unexpected header "${magic}" (expected fig-kiwi).`);
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const version = dv.getUint32(8, true);
    const schemaLen = dv.getUint32(12, true);
    if (16 + schemaLen > raw.length) throw new Error('Truncated schema chunk.');
    const schemaDeflated = raw.subarray(16, 16 + schemaLen);
    return { version, schemaDeflatedB64: bytesToB64(schemaDeflated), sizeBytes: schemaLen };
  }

  async function sha1Bytes(bytes) {
    if (globalThis.crypto && crypto.subtle) {
      return new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
    }
    // Minimal deterministic fallback if crypto.subtle unavailable (HTTP page)
    const out = new Uint8Array(20);
    for (let i = 0; i < bytes.length; i++) out[i % 20] = (out[i % 20] + bytes[i] * (i + 1)) & 0xff;
    return out;
  }

  function orderPos(i) {
    if (i < 93) return String.fromCharCode(33 + i);
    const q = Math.floor((i - 93) / 93);
    const r = (i - 93) % 93;
    return '~' + String.fromCharCode(33 + q) + String.fromCharCode(33 + r);
  }

  function mapWeightStyle(w, italic) {
    const map = { 100: 'Thin', 200: 'Extra Light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semi Bold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black' };
    const base = map[Math.round((w || 400) / 100) * 100] || 'Regular';
    return italic ? (base === 'Regular' ? 'Italic' : `${base} Italic`) : base;
  }

  // ── Clean-room binary vectorNetwork packer (public format) ─────
  function packVectorNetwork(vertices, segments, regions = []) {
    let extra = 0;
    for (const rg of regions) {
      extra += 8; // windingRule + loopCount
      for (const loop of rg.loops) extra += 4 + loop.length * 4;
    }
    const total = 12 + vertices.length * 12 + segments.length * 28 + extra;
    const buf = new Uint8Array(total);
    const dv = new DataView(buf.buffer);
    let o = 0;
    dv.setUint32(o, vertices.length, true); o += 4;
    dv.setUint32(o, segments.length, true); o += 4;
    dv.setUint32(o, regions.length, true); o += 4;
    for (const v of vertices) {
      dv.setUint32(o, v.styleID || 0, true); o += 4;
      dv.setFloat32(o, v.x || 0, true); o += 4;
      dv.setFloat32(o, v.y || 0, true); o += 4;
    }
    for (const s of segments) {
      dv.setUint32(o, s.styleID || 0, true); o += 4;
      dv.setUint32(o, s.start, true); o += 4;
      dv.setFloat32(o, s.tangentStart ? s.tangentStart.x : 0, true); o += 4;
      dv.setFloat32(o, s.tangentStart ? s.tangentStart.y : 0, true); o += 4;
      dv.setUint32(o, s.end, true); o += 4;
      dv.setFloat32(o, s.tangentEnd ? s.tangentEnd.x : 0, true); o += 4;
      dv.setFloat32(o, s.tangentEnd ? s.tangentEnd.y : 0, true); o += 4;
    }
    for (const rg of regions) {
      dv.setUint32(o, rg.windingRule === 'NONZERO' ? 1 : 0, true); o += 4;
      dv.setUint32(o, rg.loops.length, true); o += 4;
      for (const loop of rg.loops) {
        dv.setUint32(o, loop.length, true); o += 4;
        for (const si of loop) { dv.setUint32(o, si, true); o += 4; }
      }
    }
    return buf;
  }

  // Convert one elliptical-arc segment into cubic Bézier segments (Figma
  // vector networks have no native arc command). Handles rx/ry, x-axis
  // rotation, large-arc and sweep flags exactly like SVG's A/a commands.
  function arcToCubics(x0, y0, rx, ry, xRotDeg, largeArc, sweep, x1, y1) {
    if (!rx || !ry) return [{ x: x1, y: y1 }];
    const phi = (xRotDeg * Math.PI) / 180;
    const cosP = Math.cos(phi), sinP = Math.sin(phi);
    const dx = (x0 - x1) / 2, dy = (y0 - y1) / 2;
    const x1p = cosP * dx + sinP * dy;
    const y1p = -sinP * dx + cosP * dy;
    rx = Math.abs(rx); ry = Math.abs(ry);
    const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
    const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    const co = Math.sqrt(Math.max(0, num / (den || 1))) * (largeArc === sweep ? -1 : 1);
    const cxp = (co * rx * y1p) / ry;
    const cyp = (-co * ry * x1p) / rx;
    const cx = cosP * cxp - sinP * cyp + (x0 + x1) / 2;
    const cy = sinP * cxp + cosP * cyp + (y0 + y1) / 2;
    const angle = (ux, uy, vx, vy) => {
      const dot = ux * vx + uy * vy;
      const len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
      const a = Math.acos(Math.max(-1, Math.min(1, dot / len)));
      return ux * vy - uy * vx < 0 ? -a : a;
    };
    const ux = (x1p - cxp) / rx, uy = (y1p - cyp) / ry;
    const vx = (-x1p - cxp) / rx, vy = (-y1p - cyp) / ry;
    let theta1 = angle(1, 0, ux, uy);
    let dTheta = angle(ux, uy, vx, vy);
    if (!sweep && dTheta > 0) dTheta -= 2 * Math.PI;
    if (sweep && dTheta < 0) dTheta += 2 * Math.PI;
    const n = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
    const step = dTheta / n;
    const k = (4 / 3) * Math.tan(step / 4);
    const out = [];
    let t1 = theta1;
    let px = x0, py = y0;
    for (let i = 1; i <= n; i++) {
      const t2 = t1 + step;
      const p2x = cx + rx * Math.cos(t2) * cosP - ry * Math.sin(t2) * sinP;
      const p2y = cy + rx * Math.cos(t2) * sinP + ry * Math.sin(t2) * cosP;
      const c1x = px + k * rx * (-Math.sin(t1)) * cosP - k * ry * Math.cos(t1) * sinP;
      const c1y = py + k * rx * (-Math.sin(t1)) * sinP + k * ry * Math.cos(t1) * cosP;
      const c2x = p2x - k * rx * (-Math.sin(t2)) * cosP + k * ry * Math.sin(t2) * sinP;
      const c2y = p2y - k * rx * (-Math.sin(t2)) * sinP - k * ry * Math.sin(t2) * cosP;
      out.push({ x: p2x, y: p2y, c1x, c1y, c2x, c2y });
      t1 = t2; px = p2x; py = p2y;
    }
    return out;
  }

  function parseSvgPathToNetwork(d, sx = 1, sy = 1, ox = 0, oy = 0) {
    const tokens = String(d || '').match(/[MmLlHhVvCcQqSsTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
    if (!tokens || !tokens.length) return null;
    const vertices = [];
    const segments = [];
    const loops = [];
    const addV = (x, y) => { vertices.push({ x: x * sx + ox, y: y * sy + oy }); return vertices.length - 1; };
    let i = 0, cmd = '', cx = 0, cy = 0, startIdx = -1, curIdx = -1, curLoop = [];
    let lastCtrl = null; // previous cubic control point for S/s reflection
    const num = () => parseFloat(tokens[i++]);
    const hasNum = () => i < tokens.length && !/^[MmLlHhVvCcQqZz]$/.test(tokens[i]);
    const flushLoop = closed => {
      if (closed && curLoop.length >= 2) loops.push(curLoop);
      curLoop = [];
    };
    while (i < tokens.length) {
      if (/^[MmLlHhVvCcQqZz]$/.test(tokens[i])) cmd = tokens[i++];
      if (cmd === 'M' || cmd === 'm') {
        const rel = cmd === 'm';
        let first = true;
        while (hasNum()) {
          const x = num() + (rel ? cx : 0), y = num() + (rel ? cy : 0);
          cx = x; cy = y;
          if (first) {
            flushLoop(false);
            curIdx = startIdx = addV(cx, cy);
            first = false;
            cmd = rel ? 'l' : 'L';
          } else {
            const ni = addV(cx, cy);
            curLoop.push(segments.length);
            segments.push({ start: curIdx, end: ni });
            curIdx = ni;
          }
        }
      } else if (cmd === 'L' || cmd === 'l') {
        const rel = cmd === 'l';
        while (hasNum()) {
          cx = num() + (rel ? cx : 0); cy = num() + (rel ? cy : 0);
          const ni = addV(cx, cy);
          curLoop.push(segments.length);
          segments.push({ start: curIdx, end: ni });
          curIdx = ni;
        }
      } else if (cmd === 'H' || cmd === 'h') {
        const rel = cmd === 'h';
        while (hasNum()) {
          cx = num() + (rel ? cx : 0);
          const ni = addV(cx, cy);
          curLoop.push(segments.length);
          segments.push({ start: curIdx, end: ni });
          curIdx = ni;
        }
      } else if (cmd === 'V' || cmd === 'v') {
        const rel = cmd === 'v';
        while (hasNum()) {
          cy = num() + (rel ? cy : 0);
          const ni = addV(cx, cy);
          curLoop.push(segments.length);
          segments.push({ start: curIdx, end: ni });
          curIdx = ni;
        }
      } else if (cmd === 'C' || cmd === 'c') {
        const rel = cmd === 'c';
        while (hasNum()) {
          const x1 = num() + (rel ? cx : 0), y1 = num() + (rel ? cy : 0);
          const x2 = num() + (rel ? cx : 0), y2 = num() + (rel ? cy : 0);
          const x = num() + (rel ? cx : 0), y = num() + (rel ? cy : 0);
          const ni = addV(x, y);
          curLoop.push(segments.length);
          segments.push({
            start: curIdx,
            tangentStart: { x: (x1 - cx) * sx, y: (y1 - cy) * sy },
            end: ni,
            tangentEnd: { x: (x2 - x) * sx, y: (y2 - y) * sy }
          });
          curIdx = ni; cx = x; cy = y;
          lastCtrl = { x: x2, y: y2 };
        }
      } else if (cmd === 'S' || cmd === 's') {
        // Smooth cubic: reflect the previous cubic's second control point.
        const rel = cmd === 's';
        while (hasNum()) {
          const x2 = num() + (rel ? cx : 0), y2 = num() + (rel ? cy : 0);
          const x = num() + (rel ? cx : 0), y = num() + (rel ? cy : 0);
          const x1 = lastCtrl ? 2 * cx - lastCtrl.x : cx;
          const y1 = lastCtrl ? 2 * cy - lastCtrl.y : cy;
          const ni = addV(x, y);
          curLoop.push(segments.length);
          segments.push({
            start: curIdx,
            tangentStart: { x: (x1 - cx) * sx, y: (y1 - cy) * sy },
            end: ni,
            tangentEnd: { x: (x2 - x) * sx, y: (y2 - y) * sy }
          });
          curIdx = ni; cx = x; cy = y;
          lastCtrl = { x: x2, y: y2 };
        }
      } else if (cmd === 'Q' || cmd === 'q') {
        const rel = cmd === 'q';
        while (hasNum()) {
          const qx = num() + (rel ? cx : 0), qy = num() + (rel ? cy : 0);
          const x = num() + (rel ? cx : 0), y = num() + (rel ? cy : 0);
          const ni = addV(x, y);
          curLoop.push(segments.length);
          segments.push({
            start: curIdx,
            tangentStart: { x: (2 / 3) * (qx - cx) * sx, y: (2 / 3) * (qy - cy) * sy },
            end: ni,
            tangentEnd: { x: (2 / 3) * (qx - x) * sx, y: (2 / 3) * (qy - y) * sy }
          });
          curIdx = ni; cx = x; cy = y;
          lastCtrl = { x: qx, y: qy };
        }
      } else if (cmd === 'T' || cmd === 't') {
        // Smooth quadratic: reflect the previous quadratic control point.
        const rel = cmd === 't';
        while (hasNum()) {
          const x = num() + (rel ? cx : 0), y = num() + (rel ? cy : 0);
          const qx = lastCtrl ? 2 * cx - lastCtrl.x : cx;
          const qy = lastCtrl ? 2 * cy - lastCtrl.y : cy;
          const ni = addV(x, y);
          curLoop.push(segments.length);
          segments.push({
            start: curIdx,
            tangentStart: { x: (2 / 3) * (qx - cx) * sx, y: (2 / 3) * (qy - cy) * sy },
            end: ni,
            tangentEnd: { x: (2 / 3) * (qx - x) * sx, y: (2 / 3) * (qy - y) * sy }
          });
          curIdx = ni; cx = x; cy = y;
          lastCtrl = { x: qx, y: qy };
        }
      } else if (cmd === 'A' || cmd === 'a') {
        const rel = cmd === 'a';
        while (hasNum()) {
          const rx = num(), ry = num();
          num(); // x-axis rotation is consumed; degenerate arcs stay circular
          const large = num() ? 1 : 0;
          const sweepF = num() ? 1 : 0;
          const x = num() + (rel ? cx : 0), y = num() + (rel ? cy : 0);
          // Convert each cubic into scaled network space and push with tangents.
          for (const seg of arcToCubics(cx, cy, rx, ry, 0, large, sweepF, x, y)) {
            const c1x = seg.c1x * sx + ox, c1y = seg.c1y * sy + oy;
            const c2x = seg.c2x * sx + ox, c2y = seg.c2y * sy + oy;
            const ex = seg.x * sx + ox, ey = seg.y * sy + oy;
            const startX = cx * sx + ox, startY = cy * sy + oy;
            const ni = addV(ex, ey);
            curLoop.push(segments.length);
            segments.push({
              start: curIdx,
              tangentStart: { x: c1x - startX, y: c1y - startY },
              end: ni,
              tangentEnd: { x: c2x - ex, y: c2y - ey }
            });
            curIdx = ni;
          }
          cx = x; cy = y;
          lastCtrl = null;
        }
      } else if (cmd === 'Z' || cmd === 'z') {
        if (startIdx >= 0 && curIdx !== startIdx) {
          curLoop.push(segments.length);
          segments.push({ start: curIdx, end: startIdx });
          curIdx = startIdx;
          cx = (vertices[startIdx].x - ox) / sx;
          cy = (vertices[startIdx].y - oy) / sy;
        }
        flushLoop(true);
        cmd = '';
      } else {
        i++;
      }
    }
    if (!segments.length) return null;
    const regions = loops.length ? [{ windingRule: 'NONZERO', loops }] : [];
    return { vertices, segments, regions };
  }

  function parseSimpleColor(s) {
    const raw = String(s || '').trim();
    if (!raw || raw === 'none' || raw === 'transparent') return null;
    const hm = raw.match(/^#([0-9a-f]{3,8})$/i);
    if (hm) {
      let h = hm[1];
      if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
      const r = parseInt(h.slice(0, 2), 16) / 255;
      const g = parseInt(h.slice(2, 4), 16) / 255;
      const b = parseInt(h.slice(4, 6), 16) / 255;
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a };
    }
    const rm = raw.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/i);
    if (rm) return { r: +rm[1] / 255, g: +rm[2] / 255, b: +rm[3] / 255, a: rm[4] != null ? +rm[4] : 1 };
    if (raw === 'currentColor' || raw === 'black') return { r: 0.08, g: 0.09, b: 0.12, a: 1 };
    if (raw === 'white') return { r: 1, g: 1, b: 1, a: 1 };
    return null;
  }

  // 2×3 affine matrix helpers for SVG <g transform="..."> baking
  const IDENT_M = [1, 0, 0, 1, 0, 0];
  function mulM(a, b) {
    return [
      a[0] * b[0] + a[2] * b[1],
      a[1] * b[0] + a[3] * b[1],
      a[0] * b[2] + a[2] * b[3],
      a[1] * b[2] + a[3] * b[3],
      a[0] * b[4] + a[2] * b[5] + a[4],
      a[1] * b[4] + a[3] * b[5] + a[5]
    ];
  }
  function parseSvgTransform(str) {
    let m = IDENT_M;
    const re = /(translate|scale|rotate|matrix)\s*\(([^)]*)\)/gi;
    let tok;
    let matched = false;
    while ((tok = re.exec(String(str || '')))) {
      matched = true;
      const fn = tok[1].toLowerCase();
      const nums = tok[2].trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
      let t = IDENT_M;
      if (fn === 'translate') t = [1, 0, 0, 1, nums[0] || 0, nums[1] || 0];
      else if (fn === 'scale') t = [nums[0] ?? 1, 0, 0, nums[1] ?? (nums[0] ?? 1), 0, 0];
      else if (fn === 'rotate') {
        const rad = ((nums[0] || 0) * Math.PI) / 180;
        const cs = Math.cos(rad), sn = Math.sin(rad);
        const cx = nums[1] || 0, cy = nums[2] || 0;
        t = (cx || cy) ? mulM(mulM([1, 0, 0, 1, cx, cy], [cs, sn, -sn, cs, 0, 0]), [1, 0, 0, 1, -cx, -cy]) : [cs, sn, -sn, cs, 0, 0];
      } else if (fn === 'matrix' && nums.length >= 6) {
        t = nums.slice(0, 6);
      }
      m = mulM(m, t);
    }
    if (String(str || '').trim() && !matched) return null; // unsupported transform (e.g. skew) -> PNG fallback
    return m;
  }
  function applyM(m, x, y) { return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }; }
  function applyMLin(m, x, y) { return { x: m[0] * x + m[2] * y, y: m[1] * x + m[3] * y }; }

  // Convert simple SVG markup (incl. nested <g transform="...">) into native Figma VECTOR node specs
  function svgToVectorSpecs(svgMarkup, w, h) {
    if (/<(mask|clipPath|filter|pattern|text|image|foreignObject|textPath|marker|switch|animate|set)\b/i.test(svgMarkup)) return null;
    if (/url\s*\(/i.test(svgMarkup)) return null;
    const vbM = svgMarkup.match(/viewBox\s*=\s*["']\s*(-?[\d.]+)[,\s]+(-?[\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*["']/i);
    const vbx = vbM ? parseFloat(vbM[1]) : 0, vby = vbM ? parseFloat(vbM[2]) : 0;
    const vbw = vbM ? Math.max(0.01, parseFloat(vbM[3])) : w;
    const vbh = vbM ? Math.max(0.01, parseFloat(vbM[4])) : h;
    const sx = w / vbw, sy = h / vbh, ox = -vbx * sx, oy = -vby * sy;

    const attr = (tag, name) => {
      const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
      return m ? m[1] : null;
    };
    const rootTag = svgMarkup.match(/<svg[^>]*>/i)?.[0] || '';
    const stack = [{ fill: parseSimpleColor(attr(rootTag, 'fill')), stroke: parseSimpleColor(attr(rootTag, 'stroke')), mat: IDENT_M }];
    const tokenRe = /<(\/?)(g|path|rect|circle|ellipse|line|polyline|polygon)\b([^>]*?)(\/?)>/gi;
    const specs = [];
    let m;
    while ((m = tokenRe.exec(svgMarkup))) {
      const closing = m[1] === '/', kind = m[2].toLowerCase(), attrs = m[3] || '', selfClose = m[4] === '/';
      const cur = stack[stack.length - 1];
      if (kind === 'g') {
        if (closing) { if (stack.length > 1) stack.pop(); continue; }
        const tf = attr(attrs, 'transform');
        const nextMat = tf ? parseSvgTransform(tf) : IDENT_M;
        if (!nextMat) return null;
        if (!selfClose) {
          const fa = attr(attrs, 'fill'), sa = attr(attrs, 'stroke');
          stack.push({
            fill: fa === 'none' ? null : (fa ? parseSimpleColor(fa) : cur.fill),
            stroke: sa === 'none' ? null : (sa ? parseSimpleColor(sa) : cur.stroke),
            mat: mulM(cur.mat, nextMat)
          });
        }
        continue;
      }
      if (closing) continue;
      if (specs.length >= 60) return null;
      const ownTf = attr(attrs, 'transform');
      const ownMat = ownTf ? parseSvgTransform(ownTf) : IDENT_M;
      if (!ownMat) return null;
      const mat = mulM(cur.mat, ownMat);

      let d = '';
      if (kind === 'path') {
        d = attr(attrs, 'd') || '';
      } else if (kind === 'rect') {
        const x = parseFloat(attr(attrs, 'x') || 0), y = parseFloat(attr(attrs, 'y') || 0);
        const rw = parseFloat(attr(attrs, 'width') || 0), rh = parseFloat(attr(attrs, 'height') || 0);
        if (rw > 0 && rh > 0) d = `M${x},${y}L${x + rw},${y}L${x + rw},${y + rh}L${x},${y + rh}Z`;
      } else if (kind === 'line') {
        const x1 = parseFloat(attr(attrs, 'x1') || 0), y1 = parseFloat(attr(attrs, 'y1') || 0);
        const x2 = parseFloat(attr(attrs, 'x2') || 0), y2 = parseFloat(attr(attrs, 'y2') || 0);
        d = `M${x1},${y1}L${x2},${y2}`;
      } else if (kind === 'polyline' || kind === 'polygon') {
        const pts = (attr(attrs, 'points') || '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
        if (pts.length >= 4) {
          d = `M${pts[0]},${pts[1]}`;
          for (let p = 2; p + 1 < pts.length; p += 2) d += `L${pts[p]},${pts[p + 1]}`;
          if (kind === 'polygon') d += 'Z';
        }
      } else if (kind === 'circle' || kind === 'ellipse') {
        const cx = parseFloat(attr(attrs, 'cx') || 0), cy = parseFloat(attr(attrs, 'cy') || 0);
        const rx = parseFloat(attr(attrs, kind === 'circle' ? 'r' : 'rx') || 0);
        const ry = parseFloat(attr(attrs, kind === 'circle' ? 'r' : 'ry') || 0);
        if (rx > 0 && ry > 0) {
          const k = 0.5522847498;
          d = `M${cx},${cy - ry}C${cx + rx * k},${cy - ry},${cx + rx},${cy - ry * k},${cx + rx},${cy}C${cx + rx},${cy + ry * k},${cx + rx * k},${cy + ry},${cx},${cy + ry}C${cx - rx * k},${cy + ry},${cx - rx},${cy + ry * k},${cx - rx},${cy}C${cx - rx},${cy - ry * k},${cx - rx * k},${cy - ry},${cx},${cy - ry}Z`;
        }
      }
      const net = parseSvgPathToNetwork(d, 1, 1, 0, 0);
      if (!net) continue;
      // Bake composed <g transform> + viewBox scale/offset directly into vertices & tangents
      const viewMat = [sx, 0, 0, sy, ox, oy];
      const fullMat = mulM(viewMat, mat);
      const verts = net.vertices.map(v => applyM(fullMat, v.x, v.y));
      const segs = net.segments.map(s => ({
        start: s.start, end: s.end,
        tangentStart: s.tangentStart ? applyMLin(fullMat, s.tangentStart.x, s.tangentStart.y) : undefined,
        tangentEnd: s.tangentEnd ? applyMLin(fullMat, s.tangentEnd.x, s.tangentEnd.y) : undefined
      }));
      const fillAttr = attr(attrs, 'fill');
      const strokeAttr = attr(attrs, 'stroke');
      const fill = fillAttr === 'none' ? null : (fillAttr ? parseSimpleColor(fillAttr) : cur.fill);
      const stroke = strokeAttr === 'none' ? null : (strokeAttr ? parseSimpleColor(strokeAttr) : cur.stroke);
      const sw = parseFloat(attr(attrs, 'stroke-width') || 1.5) * Math.max(sx, sy);
      const fillRule = (attr(attrs, 'fill-rule') || '').toLowerCase() === 'evenodd' ? 'EVENODD' : 'NONZERO';
      const regions = fill ? net.regions.map(r => ({ ...r, windingRule: fillRule })) : [];
      specs.push({ blob: packVectorNetwork(verts, segs, regions), fill, stroke, strokeWidth: Math.max(0.5, sw) });
    }
    return specs.length ? specs : null;
  }

  // ── 8-pass tidy() tree cleanup ─────────────────────────────────
  function tidyTree(root) {
    if (!root || root.type !== 'FRAME') return root;
    let changed = true, passes = 0;
    const isEmptyFrame = n =>
      n && n.type === 'FRAME' &&
      (!n.fills || !n.fills.length) &&
      (!n.strokes || !n.strokes.length) &&
      (!n.effects || !n.effects.length) &&
      !n.clipsContent &&
      (n.paddingTop || 0) === 0 && (n.paddingRight || 0) === 0 &&
      (n.paddingBottom || 0) === 0 && (n.paddingLeft || 0) === 0;

    function walk(node, isRoot) {
      if (!node || !Array.isArray(node.children)) return node;
      const kids = node.children.map(ch => walk(ch, false));
      const out = [];
      for (const k of kids) {
        if (isEmptyFrame(k) && k.children && k.children.length === 1 && k.children[0].layoutPositioning !== 'ABSOLUTE') {
          const inner = k.children[0];
          const merged = {
            ...inner,
            x: (k.x || 0) + (inner.x || 0),
            y: (k.y || 0) + (inner.y || 0),
            opacity: (k.opacity != null ? k.opacity : 1) * (inner.opacity != null ? inner.opacity : 1),
            layoutPositioning: k.layoutPositioning || inner.layoutPositioning
          };
          out.push(merged);
          changed = true;
        } else {
          out.push(k);
        }
      }
      // Drop zero-size nodes and keep flow order stable while sorting absolute children.
      const valid = out.filter(k => !(Number(k.w) <= 0 && Number(k.h) <= 0));
      if (valid.length !== out.length) changed = true;
      node.children = valid.sort((a, b) => {
        const aa = a.layoutPositioning === 'ABSOLUTE' ? 1 : 0;
        const bb = b.layoutPositioning === 'ABSOLUTE' ? 1 : 0;
        if (aa !== bb) return aa - bb;
        return aa ? ((Number(a.y) || 0) - (Number(b.y) || 0)) || ((Number(a.x) || 0) - (Number(b.x) || 0)) : 0;
      });
      if (isRoot) return node;
      return node;
    }

    while (changed && passes < 8) {
      changed = false;
      walk(root, true);
      passes++;
    }
    return root;
  }

  // Convert PLFigma.captureLayoutJson() payload(s) -> ready-to-paste Figma clipboard HTML
  async function encodeLayoutsToClipboardHtml(payloads, userSchemaInfo, gap = 120) {
    const schemaDeflated = b64ToBytes(userSchemaInfo.schemaDeflatedB64);
    const schemaBytes = await inflateRaw(schemaDeflated);
    const schema = decodeSchema(schemaBytes);

    const session = 1000 + Math.floor(Math.random() * 1e6);
    let local = 1;
    const nextGuid = () => ({ sessionID: session, localID: local++ });
    const nodeChanges = [];
    const blobs = [];
    const rootEmittedGuids = [];

    const docGuid = { sessionID: 0, localID: 0 };
    const pageGuid = { sessionID: 0, localID: 1 };
    const internalGuid = { sessionID: session + 20000000, localID: 2 };

    nodeChanges.push({ guid: docGuid, phase: 'CREATED', type: 'DOCUMENT', name: 'Document', visible: true, opacity: 1 });
    nodeChanges.push({ guid: pageGuid, phase: 'CREATED', parentIndex: { guid: docGuid, position: '!' }, type: 'CANVAS', name: 'Page 1', visible: true, opacity: 1 });
    nodeChanges.push({ guid: internalGuid, phase: 'CREATED', parentIndex: { guid: docGuid, position: '"' }, type: 'CANVAS', name: 'Internal Only Canvas', visible: false, internalOnly: true, opacity: 1 });

    async function svgToPngBytes(svgMarkup, w, h) {
      if (typeof Image === 'undefined' || typeof document === 'undefined') return null;
      const dpr = 2;
      const cw = Math.min(2048, Math.max(1, Math.round(w * dpr)));
      const ch = Math.min(2048, Math.max(1, Math.round(h * dpr)));
      const markup = /xmlns=/.test(svgMarkup)
        ? svgMarkup
        : svgMarkup.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
      const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = url;
        });
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, cw, ch);
        const pngBlob = await new Promise(res => canvas.toBlob(res, 'image/png'));
        if (!pngBlob) return null;
        return new Uint8Array(await pngBlob.arrayBuffer());
      } catch (_) {
        return null;
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    async function convertFills(fillsSpec) {
      const out = [];
      for (const f of fillsSpec || []) {
        if (f.type === 'SOLID' && f.color) {
          out.push({
            type: 'SOLID', visible: true, opacity: f.color.a != null ? f.color.a : 1,
            blendMode: 'NORMAL', color: { r: f.color.r, g: f.color.g, b: f.color.b, a: 1 }
          });
        } else if ((f.type === 'GRADIENT_LINEAR' || f.type === 'GRADIENT_RADIAL') && Array.isArray(f.stops) && f.stops.length >= 2) {
          const isRad = f.type === 'GRADIENT_RADIAL';
          const rad = ((Number(f.angle ?? 180)) * Math.PI) / 180;
          const dx = Math.sin(rad), dy = -Math.cos(rad);
          const transform = isRad
            ? IDENT_TX
            : { m00: dx, m01: dy, m02: 0.5 - 0.5 * dx - 0.5 * dy, m10: -dy, m11: dx, m12: 0.5 + 0.5 * dy - 0.5 * dx };
          out.push({
            type: f.type, visible: true, opacity: 1, blendMode: 'NORMAL',
            transform,
            stops: f.stops.map(s => ({
              position: Number(s.position) || 0,
              color: { r: s.color.r, g: s.color.g, b: s.color.b, a: s.color.a != null ? s.color.a : 1 }
            }))
          });
        } else if (f.type === 'IMAGE' && f.dataUrl) {
          const m = String(f.dataUrl).match(/^data:[^;]+;base64,(.+)$/);
          if (m) {
            const bytes = b64ToBytes(m[1]);
            const hash = await sha1Bytes(bytes);
            const blobIdx = blobs.length;
            blobs.push({ bytes });
            out.push({
              type: 'IMAGE', visible: true, opacity: 1, blendMode: 'NORMAL',
              transform: IDENT_TX, image: { hash, name: '', dataBlob: blobIdx },
              imageScaleMode: f.scaleMode === 'FIT' ? 'FIT' : 'FILL',
              imageShouldColorManage: false, rotation: 0, scale: 1
            });
          }
        }
      }
      return out;
    }

    function convertStrokes(strokesSpec, target) {
      if (!strokesSpec || !strokesSpec.length) return;
      const st = strokesSpec[0];
      if (!st || !st.color) return;
      target.strokePaints = [{
        type: 'SOLID', visible: true, opacity: st.color.a != null ? st.color.a : 1,
        blendMode: 'NORMAL', color: { r: st.color.r, g: st.color.g, b: st.color.b, a: 1 }
      }];
      target.strokeWeight = Math.max(...(st.weights || [1]));
      target.strokeAlign = 'INSIDE';
    }

    function convertEffects(effectsSpec) {
      const out = [];
      for (const ef of effectsSpec || []) {
        if (!ef || !ef.type) continue;
        if (ef.type === 'DROP_SHADOW' || ef.type === 'INNER_SHADOW') {
          const c = ef.color || { r: 0, g: 0, b: 0, a: 0.2 };
          out.push({
            type: ef.type,
            visible: true,
            radius: Math.max(0, Number(ef.radius) || 0),
            spread: Number(ef.spread) || 0,
            offset: { x: Number(ef.x) || 0, y: Number(ef.y) || 0 },
            color: { r: c.r, g: c.g, b: c.b, a: c.a != null ? c.a : 0.2 },
            blendMode: 'NORMAL',
            showShadowBehindNode: false
          });
        } else if (ef.type === 'LAYER_BLUR' || ef.type === 'BACKGROUND_BLUR') {
          out.push({ type: ef.type, visible: true, radius: Math.max(0, Number(ef.radius) || 0) });
        }
      }
      return out;
    }

    async function emit(spec, parentGuid, siblingIndex, parentHasAL) {
      if (!spec) return null;
      const guid = nextGuid();
      const w = Math.max(1, Number(spec.w) || 1);
      const h = Math.max(1, Number(spec.h) || 1);
      const tx = { ...IDENT_TX, m02: Number(spec.x) || 0, m12: Number(spec.y) || 0 };
      const base = {
        guid,
        phase: 'CREATED',
        parentIndex: { guid: parentGuid, position: orderPos(siblingIndex) },
        name: String(spec.name || spec.type || 'Layer').slice(0, 64),
        visible: true,
        opacity: spec.opacity != null ? spec.opacity : 1,
        transform: tx,
        size: { x: w, y: h },
        blendMode: spec.blendMode || 'NORMAL'
      };
      if (parentHasAL && spec.layoutPositioning === 'ABSOLUTE') base.stackPositioning = 'ABSOLUTE';

      if (spec.type === 'TEXT' && spec.shapeFallback?.rects?.length) {
        const fallback = spec.shapeFallback;
        const color = spec.color || { r: 0, g: 0, b: 0, a: 1 };
        nodeChanges.push({ ...base, name: `RTL shapes · ${String(spec.name || '').slice(0, 48)}`,
          type: 'FRAME', frameMaskDisabled: true, fillPaints: [],
          transform: { ...tx, m02: tx.m02 + (fallback.dx || 0), m12: tx.m12 + (fallback.dy || 0) },
          size: { x: fallback.w, y: fallback.h } });
        for (const [i, r] of fallback.rects.entries()) {
          nodeChanges.push({ guid: nextGuid(), phase: 'CREATED', parentIndex: { guid, position: orderPos(i) },
            type: 'ROUNDED_RECTANGLE', name: 'Glyph', visible: true, opacity: 1, blendMode: 'NORMAL',
            transform: { ...IDENT_TX, m02: r.x, m12: r.y }, size: { x: r.w, y: r.h },
            cornerRadius: 0, rectangleCornerRadiiIndependent: false,
            fillPaints: [{ type: 'SOLID', visible: true, opacity: color.a ?? 1, blendMode: 'NORMAL', color: { r: color.r, g: color.g, b: color.b, a: 1 } }] });
        }
        return guid;
      }

      if (spec.type === 'TEXT') {
        const fontFamily = spec.fontFamily || 'Inter';
        const fontStyle = mapWeightStyle(spec.fontWeight, spec.italic);
        const chars = String(spec.characters || '');
        const hasRtlChars = /[\u0590-\u08FF]/.test(chars);
        const dir = (spec.rtl || hasRtlChars) ? 'RTL' : 'LTR';
        const fillPaints = spec.color ? [{
          type: 'SOLID', visible: true, opacity: spec.color.a != null ? spec.color.a : 1,
          blendMode: 'NORMAL', color: { r: spec.color.r, g: spec.color.g, b: spec.color.b, a: 1 }
        }] : [];

        const textData = {
          characters: chars,
          lines: [{
            lineType: 'PLAIN',
            styleId: 0,
            indentationLevel: 0,
            sourceDirectionality: dir,
            directionality: dir,
            directionalityIntent: 'EXPLICIT'
          }]
        };

        // Encode mixed inline styles & Latin-in-RTL runs into styleOverrideTable
        const styleOverrideTable = [];
        const charIds = new Array(chars.length).fill(0);
        if (Array.isArray(spec.styledRuns) && spec.styledRuns.length) {
          spec.styledRuns.forEach((rn, idx) => {
            const sid = idx + 1;
            const entry = { styleID: sid };
            if (rn.fontWeight || rn.italic) entry.fontName = { family: rn.fontFamily || fontFamily, style: mapWeightStyle(rn.fontWeight || spec.fontWeight, rn.italic ?? spec.italic), postscript: '' };
            if (rn.color) entry.fillPaints = [{ type: 'SOLID', visible: true, opacity: rn.color.a != null ? rn.color.a : 1, blendMode: 'NORMAL', color: { r: rn.color.r, g: rn.color.g, b: rn.color.b, a: 1 } }];
            if (rn.underline) entry.textDecoration = 'UNDERLINE';
            if (rn.fontSize) entry.fontSize = Math.max(1, rn.fontSize);
            styleOverrideTable.push(entry);
            const s = Math.max(0, rn.start | 0), e = Math.min(chars.length, rn.end | 0);
            for (let k = s; k < e; k++) charIds[k] = sid;
          });
        } else if (spec.rtl && Array.isArray(spec.runs) && spec.runs.length > 1) {
          let cursor = 0;
          spec.runs.forEach(rn => {
            const len = String(rn.text || '').length;
            if (rn.font && rn.font !== fontFamily && len > 0) {
              const sid = styleOverrideTable.length + 1;
              styleOverrideTable.push({ styleID: sid, fontName: { family: rn.font, style: fontStyle, postscript: '' } });
              for (let k = cursor; k < Math.min(chars.length, cursor + len); k++) charIds[k] = sid;
            }
            cursor += len;
          });
        }
        if (styleOverrideTable.length) {
          textData.characterStyleIDs = charIds;
          textData.styleOverrideTable = styleOverrideTable;
        }

        const textPadW = spec.visualLine || spec.wrapMode === 'HEIGHT' ? 0 : Math.min(16, Math.max(4, Math.ceil((spec.fontSize || 16) * 0.35)));
        const textNode = {
          ...base,
          size: { x: w + textPadW, y: h },
          type: 'TEXT',
          fontSize: Math.max(1, spec.fontSize || 16),
          fontName: { family: fontFamily, style: fontStyle, postscript: '' },
          textAlignHorizontal: spec.textAlignHorizontal || 'LEFT',
          textAutoResize: spec.wrapMode === 'HEIGHT' ? 'HEIGHT' : 'WIDTH_AND_HEIGHT',
          textData,
          lineHeight: spec.lineHeight ? { value: spec.lineHeight, units: 'PIXELS' } : { value: 100, units: 'RAW' },
          letterSpacing: { value: spec.letterSpacing || 0, units: 'PIXELS' },
          fillPaints
        };
        if (spec.textCase && spec.textCase !== 'ORIGINAL') textNode.textCase = spec.textCase;
        if (spec.textDecoration && spec.textDecoration !== 'NONE') textNode.textDecoration = spec.textDecoration;
        nodeChanges.push(textNode);
        return guid;
      }

      if (spec.type === 'SVG' && spec.svg) {
        const vecSpecs = svgToVectorSpecs(spec.svg, w, h);
        if (vecSpecs && vecSpecs.length) {
          const grpFrame = { ...base, type: 'FRAME', frameMaskDisabled: false, fillPaints: [] };
          nodeChanges.push(grpFrame);
          vecSpecs.forEach((vs, vi) => {
            const blobIdx = blobs.length;
            blobs.push({ bytes: vs.blob });
            const vn = {
              guid: nextGuid(),
              phase: 'CREATED',
              parentIndex: { guid, position: orderPos(vi) },
              name: `Vector ${vi + 1}`,
              type: 'VECTOR',
              visible: true,
              opacity: 1,
              transform: IDENT_TX,
              size: { x: w, y: h },
              blendMode: 'NORMAL',
              vectorData: { vectorNetworkBlob: blobIdx, normalizedSize: { x: w, y: h } },
              fillPaints: vs.fill ? [{ type: 'SOLID', visible: true, opacity: vs.fill.a != null ? vs.fill.a : 1, blendMode: 'NORMAL', color: { r: vs.fill.r, g: vs.fill.g, b: vs.fill.b, a: 1 } }] : []
            };
            if (vs.stroke) {
              vn.strokePaints = [{ type: 'SOLID', visible: true, opacity: vs.stroke.a != null ? vs.stroke.a : 1, blendMode: 'NORMAL', color: { r: vs.stroke.r, g: vs.stroke.g, b: vs.stroke.b, a: 1 } }];
              vn.strokeWeight = vs.strokeWidth;
              vn.strokeAlign = 'CENTER';
            }
            nodeChanges.push(vn);
          });
          return guid;
        }
        // Complex SVG fallback -> crisp 2x PNG raster
        const pngBytes = await svgToPngBytes(spec.svg, w, h);
        const fillPaints = [];
        if (pngBytes) {
          const hash = await sha1Bytes(pngBytes);
          const blobIdx = blobs.length;
          blobs.push({ bytes: pngBytes });
          fillPaints.push({
            type: 'IMAGE', visible: true, opacity: 1, blendMode: 'NORMAL',
            transform: IDENT_TX, image: { hash, name: '', dataBlob: blobIdx },
            imageScaleMode: 'FIT', imageShouldColorManage: false, rotation: 0, scale: 1
          });
        }
        nodeChanges.push({ ...base, type: 'ROUNDED_RECTANGLE', cornerRadius: 0, rectangleCornerRadiiIndependent: false, fillPaints });
        return guid;
      }

      if (spec.type === 'RECTANGLE') {
        const fillPaints = await convertFills(spec.fills);
        const radii = spec.cornerRadii || [0, 0, 0, 0];
        const rect = {
          ...base,
          type: 'ROUNDED_RECTANGLE',
          cornerRadius: Math.max(0, radii[0] || 0),
          rectangleTopLeftCornerRadius: radii[0] || 0,
          rectangleTopRightCornerRadius: radii[1] || 0,
          rectangleBottomRightCornerRadius: radii[2] || 0,
          rectangleBottomLeftCornerRadius: radii[3] || 0,
          rectangleCornerRadiiIndependent: !(radii[0] === radii[1] && radii[1] === radii[2] && radii[2] === radii[3]),
          fillPaints
        };
        convertStrokes(spec.strokes, rect);
        const effects = convertEffects(spec.effects);
        if (effects.length) rect.effects = effects;
        nodeChanges.push(rect);
        return guid;
      }

      // FRAME (with Auto Layout if HORIZONTAL / VERTICAL)
      const fillPaints = await convertFills(spec.fills);
      const hasAL = spec.layoutMode === 'HORIZONTAL' || spec.layoutMode === 'VERTICAL';
      const radii = spec.cornerRadii || [0, 0, 0, 0];
      const frame = {
        ...base,
        type: 'FRAME',
        frameMaskDisabled: !spec.clipsContent,
        fillPaints,
        cornerRadius: Math.max(0, radii[0] || 0),
        rectangleTopLeftCornerRadius: radii[0] || 0,
        rectangleTopRightCornerRadius: radii[1] || 0,
        rectangleBottomRightCornerRadius: radii[2] || 0,
        rectangleBottomLeftCornerRadius: radii[3] || 0,
        rectangleCornerRadiiIndependent: !(radii[0] === radii[1] && radii[1] === radii[2] && radii[2] === radii[3])
      };
      if (hasAL) {
        frame.stackMode = spec.layoutMode;
        frame.stackWrap = spec.layoutWrap === 'WRAP' ? 'WRAP' : 'NO_WRAP';
        frame.stackSpacing = Math.max(0, spec.itemSpacing || 0);
        if (spec.counterAxisSpacing) frame.stackCounterSpacing = Math.max(0, spec.counterAxisSpacing);
        frame.stackVerticalPadding = Math.max(0, spec.paddingTop || 0);
        frame.stackHorizontalPadding = Math.max(0, spec.paddingLeft || 0);
        frame.stackPaddingRight = Math.max(0, spec.paddingRight || 0);
        frame.stackPaddingBottom = Math.max(0, spec.paddingBottom || 0);
        frame.stackPrimaryAlignItems = spec.primaryAxisAlignItems || 'MIN';
        frame.stackCounterAlignItems = spec.counterAxisAlignItems === 'BASELINE' ? 'MIN' : (spec.counterAxisAlignItems || 'MIN');
        frame.stackPrimarySizing = (spec.layoutMode === 'VERTICAL' && spec.sizingV === 'HUG')
          ? 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE'
          : 'FIXED';
        frame.stackCounterSizing = 'FIXED';
      }
      convertStrokes(spec.strokes, frame);
      const effects = convertEffects(spec.effects);
      if (effects.length) frame.effects = effects;
      // Split multi-row WRAP frames into synthetic HORIZONTAL 'Row' frames inside a VERTICAL stack
      // (avoids Figma paste-importer wrap reflow glitches)
      const kids = spec.children || [];
      const flowKids = kids.filter(k => k.layoutPositioning !== 'ABSOLUTE');
      if (hasAL && spec.layoutWrap === 'WRAP' && spec.layoutMode === 'HORIZONTAL' && flowKids.length >= 2) {
        const sorted = [...flowKids].sort((a, b) => (a.y - b.y) || (a.x - b.x));
        const rows = [];
        for (const k of sorted) {
          const hit = rows.find(rw => {
            const ov = Math.min(rw.y1, k.y + k.h) - Math.max(rw.y0, k.y);
            return ov > 0.5 * Math.min(rw.y1 - rw.y0, k.h);
          });
          if (hit) {
            hit.items.push(k);
            hit.y0 = Math.min(hit.y0, k.y);
            hit.y1 = Math.max(hit.y1, k.y + k.h);
          } else {
            rows.push({ y0: k.y, y1: k.y + k.h, items: [k] });
          }
        }
        if (rows.length >= 2) {
          frame.stackMode = 'VERTICAL';
          frame.stackWrap = 'NO_WRAP';
          frame.stackSpacing = Math.max(0, spec.counterAxisSpacing || spec.itemSpacing || 0);
          nodeChanges.push(frame);
          for (let ri = 0; ri < rows.length; ri++) {
            const rowItems = rows[ri].items.sort((a, b) => a.x - b.x);
            const rowFrame = {
              type: 'FRAME', name: `Row ${ri + 1}`,
              x: Math.min(...rowItems.map(x => x.x)), y: rows[ri].y0,
              w: Math.max(...rowItems.map(x => x.x + x.w)) - Math.min(...rowItems.map(x => x.x)),
              h: rows[ri].y1 - rows[ri].y0,
              layoutMode: 'HORIZONTAL', layoutWrap: 'NO_WRAP',
              itemSpacing: Math.max(0, spec.itemSpacing || 0),
              paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
              primaryAxisAlignItems: spec.primaryAxisAlignItems || 'MIN',
              counterAxisAlignItems: spec.counterAxisAlignItems || 'MIN',
              clipsContent: false, fills: [], children: rowItems
            };
            await emit(rowFrame, guid, ri, true);
          }
          const absKids = kids.filter(k => k.layoutPositioning === 'ABSOLUTE');
          for (let ai = 0; ai < absKids.length; ai++) await emit(absKids[ai], guid, rows.length + ai, true);
          return guid;
        }
      }
      nodeChanges.push(frame);
      for (let i = 0; i < kids.length; i++) {
        await emit(kids[i], guid, i, hasAL);
      }
      return guid;
    }

    let cursorX = 0;
    for (let i = 0; i < payloads.length; i++) {
      const p = payloads[i];
      if (!p || !p.root) continue;
      const cloned = JSON.parse(JSON.stringify(p.root));
      tidyTree(cloned);
      cloned.x = cursorX;
      cloned.y = 0;
      const g = await emit(cloned, pageGuid, i, false);
      if (g) rootEmittedGuids.push(g);
      cursorX += Math.max(1, Number(p.width) || Number(cloned.w) || 800) + gap;
    }

    const contentNodes = nodeChanges.filter(n => n.type === 'TEXT' || n.type === 'VECTOR' || n.type === 'ROUNDED_RECTANGLE').length;
    if (nodeChanges.length <= 4 && contentNodes === 0) {
      throw new Error('empty payload');
    }

    const pasteID = 1 + Math.floor(Math.random() * 2e9);
    const message = {
      type: 'NODE_CHANGES',
      sessionID: 0,
      ackID: 0,
      pasteID,
      pasteFileKey: 'pixellens00000000000000',
      pasteIsPartiallyOutsideEnclosingFrame: false,
      pastePageId: pageGuid,
      isCut: false,
      pasteEditorType: 'DESIGN',
      publishedAssetGuids: [],
      clipboardSelectionRegions: rootEmittedGuids.length ? [{ parent: pageGuid, nodes: rootEmittedGuids }] : [],
      nodeChanges,
      blobs
    };

    const msgBytes = encodeMessage(schema, 'Message', message);
    const msgDeflated = await deflateRaw(msgBytes);

    const total = 16 + schemaDeflated.length + 4 + msgDeflated.length;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    out.set(MAGIC, 0);
    dv.setUint32(8, userSchemaInfo.version >>> 0, true);
    dv.setUint32(12, schemaDeflated.length >>> 0, true);
    out.set(schemaDeflated, 16);
    dv.setUint32(16 + schemaDeflated.length, msgDeflated.length >>> 0, true);
    out.set(msgDeflated, 20 + schemaDeflated.length);

    const meta = {
      fileKey: 'pixellens00000000000000',
      pasteID,
      dataType: 'scene',
      editorType: 'design',
      environment: 'www.figma.com',
      selectedNodeData: '',
      imageHashes: {}
    };
    const metaB64 = bytesToB64(new TextEncoder().encode(JSON.stringify(meta)));
    const figB64 = bytesToB64(out);
    const html = `<meta charset="utf-8"><span data-metadata="<!--(figmeta)${metaB64}(/figmeta)-->"></span><span data-buffer="<!--(figma)${figB64}(/figma)-->"></span>`;
    return { html, nodes: nodeChanges.length - 3, bytes: out.length };
  }

  async function encodeLayoutToClipboardHtml(layoutPayload, userSchemaInfo) {
    return encodeLayoutsToClipboardHtml([layoutPayload], userSchemaInfo, 0);
  }

  async function composeNative(payloads, userSchemaInfo, gap = 120) {
    return encodeLayoutsToClipboardHtml(payloads, userSchemaInfo, gap);
  }

  window.PLKiwi = {
    ByteWriter, ByteReader, decodeSchema, encodeMessage,
    deflateRaw, inflateRaw, extractSchemaFromClipboardHtml,
    encodeLayoutToClipboardHtml, composeNative,
    packVectorNetwork, parseSvgPathToNetwork, svgToVectorSpecs, tidyTree,
    version: 2
  };
})();
