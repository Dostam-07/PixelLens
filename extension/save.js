'use strict';

// Offscreen document file saver: receives chunked base64 parts and saves them
// via an extension-origin <a download> without requiring the "downloads" permission.
const pending = new Map();

function decodeBase64(b64) {
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'pixellens-export';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.type !== 'PL_SAVE_PART' || sender.id !== chrome.runtime.id) return false;
  const total = Math.max(1, Math.min(4096, Number(msg.count) || 1));
  const index = Math.max(0, Math.min(total - 1, Number(msg.index) || 0));

  let job = pending.get(msg.id);
  if (!job) {
    job = { parts: new Array(total), received: 0 };
    pending.set(msg.id, job);
    setTimeout(() => pending.delete(msg.id), 5 * 60000);
  }

  try {
    if (!job.parts[index]) {
      job.parts[index] = decodeBase64(String(msg.b64 || ''));
      job.received++;
    }
  } catch (err) {
    pending.delete(msg.id);
    reply({ ok: false, error: String(err && err.message || err) });
    return false;
  }

  if (job.received < total) {
    reply({ ok: true, received: job.received });
    return false;
  }

  pending.delete(msg.id);
  triggerDownload(
    new Blob(job.parts, { type: String(msg.mime || 'application/octet-stream') }),
    String(msg.name || 'download')
  );
  reply({ ok: true, saved: true });
  return false;
});
