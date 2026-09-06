/**
 * Durable, owner-authorized Hermes turn mirroring through YouTube's official
 * Live Streaming API. The browser can request mirroring but can never provide
 * a broadcast, chat, generation, or OAuth identity.
 */
import fs from 'node:fs';
import path from 'node:path';

const VERSION = 1;
const MAX_RECORDS = 500;

function clean(value, max = 2000) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function load(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    const records = Array.isArray(value?.records) ? value.records : [];
    // A process may have died after YouTube accepted an insert. Such work is
    // deliberately uncertain and is never automatically retried.
    for (const row of records) {
      if (row.state === 'sending') {
        row.state = 'uncertain';
        row.error = 'Delivery outcome is unknown after restart; not retried.';
      }
    }
    return { version: VERSION, records: records.slice(-MAX_RECORDS) };
  } catch {
    return { version: VERSION, records: [] };
  }
}

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function isAmbiguous(error) {
  const status = Number(error?.status || error?.code);
  return !status || status === 408 || status === 429 || status >= 500
    || /timeout|timed out|network|socket|fetch|connection/i.test(String(error?.message || ''));
}

export function createHermesYoutubeMirror({
  discovery,
  poster,
  ledgerPath = path.join(process.cwd(), '.hermes', 'youtube-mirror-ledger.json'),
  now = Date.now,
  maxRecords = MAX_RECORDS,
} = {}) {
  const ledger = load(ledgerPath);
  const confirmedIds = new Set(ledger.records
    .filter((row) => row.state === 'acknowledged' && row.messageId)
    .map((row) => row.messageId));
  let running = false;
  let lastStatus = { state: 'off', message: 'Mirror to YouTube is off.' };
  atomicWrite(ledgerPath, ledger);

  const save = () => {
    ledger.records = ledger.records.slice(-Math.max(2, maxRecords));
    atomicWrite(ledgerPath, ledger);
  };

  const setStatus = (state, message, extra = {}) => {
    lastStatus = { state, message: clean(message, 240), at: new Date(now()).toISOString(), ...extra };
  };

  async function current({ fresh = false } = {}) {
    if (!discovery?.get) return { active: false, status: 'unauthenticated', generation: 0 };
    if (fresh) discovery.invalidate?.();
    return discovery.get();
  }

  function sameBinding(row, identity) {
    return identity?.active === true
      && identity.status === 'live'
      && row.videoId === String(identity.videoId || '')
      && row.liveChatId === String(identity.liveChatId || '')
      && row.generation === Math.max(0, Number(identity.generation) || 0);
  }

  async function drain() {
    if (running) return;
    running = true;
    try {
      for (const row of ledger.records) {
        if (row.state !== 'pending' || row.attemptComplete) continue;
        const identity = await current({ fresh: true });
        if (!sameBinding(row, identity)) {
          row.state = 'uncertain';
          row.error = 'Canceled because the active YouTube broadcast changed.';
          row.updatedAt = new Date(now()).toISOString();
          save();
          setStatus('stale', row.error);
          continue;
        }
        row.state = 'sending';
        row.updatedAt = new Date(now()).toISOString();
        save();
        try {
          const result = await poster.post({
            commandId: row.key,
            videoId: row.videoId,
            expectedVideoId: identity.videoId,
            liveChatId: row.liveChatId,
            text: row.text,
          });
          if (result?.ok && result.messageId) {
            row.state = 'acknowledged';
            row.messageId = clean(result.messageId, 160);
            confirmedIds.add(row.messageId);
            setStatus('acknowledged', `Posted ${row.role} message to YouTube.`, { messageId: row.messageId });
          } else if (result?.ok) {
            row.state = 'uncertain';
            row.error = 'YouTube accepted the request without returning a message ID; not retried.';
            setStatus('uncertain', row.error);
          } else {
            row.state = result?.status === 'stale' || result?.ambiguous ? 'uncertain' : 'pending';
            row.attemptComplete = true;
            row.error = clean(result?.reason || 'YouTube mirror failed.', 240);
            setStatus(row.state === 'uncertain' ? 'uncertain' : (result?.status || 'failed'), row.error);
          }
        } catch (error) {
          row.state = isAmbiguous(error) ? 'uncertain' : 'pending';
          row.attemptComplete = true;
          row.error = clean(error?.message || 'YouTube mirror failed.', 240);
          setStatus(row.state === 'uncertain' ? 'uncertain' : 'failed', row.error);
        }
        row.updatedAt = new Date(now()).toISOString();
        save();
      }
    } finally {
      running = false;
    }
  }

  async function enqueueTurn({ conversationId, turnId, userText, assistantText } = {}) {
    const conversation = clean(conversationId, 120);
    const turn = clean(turnId, 160);
    if (!conversation || !turn) {
      setStatus('invalid', 'A stable conversationId and turnId are required.');
      return lastStatus;
    }
    let identity;
    try {
      identity = await current({ fresh: true });
    } catch (error) {
      setStatus('unavailable', error?.message || 'Unable to discover the active YouTube broadcast.');
      return lastStatus;
    }
    if (!identity?.active || identity.status !== 'live' || !identity.videoId || !identity.liveChatId) {
      setStatus(identity?.status || 'offline', 'No active owner YouTube live chat was found.');
      return lastStatus;
    }
    const binding = `${identity.videoId}/${Math.max(0, Number(identity.generation) || 0)}`;
    const messages = [
      ['user', `Operator: ${clean(userText, 180)}`],
      ['assistant', `Cloudy: ${clean(assistantText, 182)}`],
    ].filter(([, value]) => value.split(': ')[1]);
    for (const [role, message] of messages.slice(0, 2)) {
      const key = `${conversation}:${turn}:${role}:${binding}`;
      // Generation is deliberately part of the binding/key so a queued item
      // cannot cross a rebind. It is only process-local, however; following a
      // restart it can change while the exact same live chat remains active.
      // In that case a durable prior record is the stronger idempotency proof.
      if (ledger.records.some((row) => row.key === key || (
        row.conversationId === conversation
        && row.turnId === turn
        && row.role === role
        && row.videoId === String(identity.videoId)
        && row.liveChatId === String(identity.liveChatId)
      ))) continue;
      ledger.records.push({
        key,
        conversationId: conversation,
        turnId: turn,
        role,
        videoId: String(identity.videoId),
        liveChatId: String(identity.liveChatId),
        generation: Math.max(0, Number(identity.generation) || 0),
        text: message,
        state: 'pending',
        createdAt: new Date(now()).toISOString(),
      });
    }
    save();
    setStatus('pending', 'YouTube delivery queued.');
    void drain().catch((error) => setStatus('failed', error?.message || 'YouTube mirror failed.'));
    return lastStatus;
  }

  return {
    enqueueTurn,
    drain,
    status: () => ({ ...lastStatus }),
    isConfirmedMessageId: (id) => confirmedIds.has(String(id || '')),
    records: () => ledger.records.map((row) => ({ ...row })),
  };
}