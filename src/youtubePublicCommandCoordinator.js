import { createHash, randomUUID } from 'node:crypto';
import {
  PUBLIC_COMMAND_LIMITS,
  parsePublicCommand,
  toolsForPublicMode,
  validatePublicToolCall,
} from './youtubePublicCommandPolicy.js';
import { isGevFunctionEnabled } from './gevFunctionToggles.js';
import {
  HOST_FOLLOWUP_SECONDS,
  atHandle,
  createHostSession,
  formatHostAsk,
  formatHostFollowupAsk,
  hostViewerIdentity,
  isViewChoiceComment,
} from './youtubePublicHostSession.js';

const bounded = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

function failureReason(value, fallback = 'Interpreter failed') {
  if (value == null) return fallback;
  if (typeof value === 'string') return bounded(value, 160) || fallback;
  if (typeof value !== 'object') return bounded(value, 160) || fallback;
  for (const key of ['message', 'reason', 'error', 'detail']) {
    if (value[key] != null) return failureReason(value[key], fallback);
  }
  try { return bounded(JSON.stringify(value), 160) || fallback; }
  catch { return fallback; }
}

function conversationIdFor(record) {
  const identity = bounded(record?.authorChannelId || record?.authorHandle || record?.viewer || 'viewer', 160).toLowerCase();
  return `gev-youtube-${createHash('sha256').update(identity).digest('hex').slice(0, 20)}`;
}

function addressingLabel(record) {
  return bounded(record?.authorHandle || record?.viewer || 'Viewer', PUBLIC_COMMAND_LIMITS.viewerName) || 'Viewer';
}

function addressedReply(value, record, max = 1000) {
  const text = bounded(value, max);
  const label = addressingLabel(record);
  if (!text || text.toLocaleLowerCase().includes(label.toLocaleLowerCase())) return text;
  return bounded(`${label}, ${text}`, max);
}

function replyWithFollowupWindow(value, record, max = 1000) {
  const reply = addressedReply(value, record, max);
  if (!reply || new RegExp(`\\b${HOST_FOLLOWUP_SECONDS}\\s+seconds?\\b`, 'i').test(reply)) return reply;
  return bounded(
    `${reply} You have ${HOST_FOLLOWUP_SECONDS} seconds to reply and continue this conversation.`,
    max,
  );
}

function inferNavigateTool(comment) {
  const text = bounded(comment, PUBLIC_COMMAND_LIMITS.commentText);
  const match = text.match(/\b(?:navigate to|take me to|go to|fly to|zoom to|focus on|look at|show me|show|see|view|find|locate)\s+(?:me\s+)?(.{2,160})$/i);
  if (!match) return null;
  const query = bounded(match[1], 160).replace(/[.?!]+$/, '').trim();
  if (!query || /^(?:it|this|that|there|something|anything)$/i.test(query)) return null;
  if (isViewChoiceComment(text)) return null;
  return { name: 'fly_to_location', arguments: { query, viewMode: 'overview' } };
}


/**
 * Model-first coordinator. It persists validated calls for a separate trusted
 * capture executor; it never imports or directly invokes the browser runner.
 */
export function createYoutubePublicCommandCoordinator({ ledger, interpret, now = Date.now, id = randomUUID } = {}) {
  if (!ledger || typeof interpret !== 'function') throw new TypeError('ledger and interpret are required');
  const host = createHostSession({ now });

  async function register(comment, binding) {
    const parsed = parsePublicCommand(comment?.text);
    const overrideMode = bounded(comment?.agentMode, 32);
    const recognized = parsed.recognized || Boolean(overrideMode);
    const valid = parsed.recognized
      ? parsed.valid
      : Boolean(overrideMode && toolsForPublicMode(overrideMode).length);
    if (!recognized) return { recognized: false };
    const identity = hostViewerIdentity(comment);
    const active = host.current();
    const followup = valid && host.isOwner(identity);
    const hold = valid && host.shouldHold(identity);
    const record = {
      id: id(), videoId: bounded(binding?.videoId, 80), commentId: bounded(comment?.commentId, 160),
      generation: Number(binding?.generation), captureExecutorId: bounded(binding?.captureExecutorId, 160),
      viewer: bounded(comment?.author?.displayName, PUBLIC_COMMAND_LIMITS.viewerName),
      authorHandle: identity.handle,
      authorChannelId: bounded(
        comment?.authorChannelId || comment?.channelId || comment?.author?.channelId || identity.channelId,
        120,
      ),
      verifiedOwner: comment?.isChatOwner === true,
      comment: bounded(comment?.text, PUBLIC_COMMAND_LIMITS.commentText),
      command: parsed.command || 'viewer-request',
      mode: parsed.mode || overrideMode,
      followup,
      state: valid ? 'received' : 'rejected',
      reason: valid ? (hold
          ? `Queued until ${active.isHandle ? atHandle(active.handle) : active.handle} replies (${HOST_FOLLOWUP_SECONDS}s window)`
          : comment?.deferAgent === true && comment?.deferReason
            ? bounded(comment.deferReason, 160)
          : '')
        : (parsed.reason || 'Unknown public command mode'),
      holdUntil: hold ? active.expiresAt : 0,
      expiresAt: now() + PUBLIC_COMMAND_LIMITS.totalMs,
      remainingTurns: PUBLIC_COMMAND_LIMITS.modelTurns,
      remainingTools: PUBLIC_COMMAND_LIMITS.toolCalls,
    };
    const inserted = await ledger.insert(record);
    if (!inserted.inserted || !valid) return { recognized: true, duplicate: !inserted.inserted, record: inserted.record };
    if (comment?.deferAgent === true || hold) {
      return { recognized: true, queued: Boolean(hold), record: await ledger.get(record.id) };
    }
    if (followup) host.touch();
    else host.open(identity, active?.place || identity.label, record.id);
    await ledger.compareAndSet(record.id, 'received', { state: 'interpreting' });
    return advance(record.id, binding);
  }

  async function advance(commandId, binding, continuation = null, viewContext = {}) {
    let record = await ledger.get(commandId);
    if (!record || record.generation !== Number(binding?.generation) || record.videoId !== bounded(binding?.videoId, 80)) {
      if (record && !['succeeded', 'rejected', 'failed', 'cancelled'].includes(record.state)) await ledger.compareAndSet(record.id, record.state, { state: 'cancelled', reason: 'Live generation changed' });
      return { ok: false, reason: 'stale' };
    }
    if (record.state === 'received') {
      await ledger.compareAndSet(record.id, 'received', {
        state: 'interpreting',
        expiresAt: now() + PUBLIC_COMMAND_LIMITS.totalMs,
        remainingTurns: Math.max(Number(record.remainingTurns) || 0, PUBLIC_COMMAND_LIMITS.modelTurns),
        remainingTools: Math.max(Number(record.remainingTools) || 0, PUBLIC_COMMAND_LIMITS.toolCalls),
      });
      record = await ledger.get(record.id);
    }
    if ((record.remainingTurns || 0) <= 0 || (record.remainingTools || 0) <= 0) {
      await ledger.compareAndSet(record.id, record.state, {
        remainingTurns: Math.max(Number(record.remainingTurns) || 0, PUBLIC_COMMAND_LIMITS.modelTurns),
        remainingTools: Math.max(Number(record.remainingTools) || 0, PUBLIC_COMMAND_LIMITS.toolCalls),
      });
      record = await ledger.get(record.id);
    }
    const identity = hostViewerIdentity({}, record);
    if (host.shouldHold(identity)) {
      return { ok: false, queued: true, reason: 'viewer-window', record };
    }
    if (host.isOwner(identity)) host.touch();
    else host.open(identity, host.current()?.place || identity.label, record.id);
    if (continuation) {
      if (record.state !== 'awaiting-model' || continuation.responseId !== record.modelResponseId || continuation.callId !== record.functionCallId) return { ok: false, reason: 'continuation-mismatch' };
      await ledger.compareAndSet(record.id, 'awaiting-model', { state: 'interpreting' });
      record = await ledger.get(record.id);
    }
    if (!continuation
      && record.verifiedOwner === true
      && /\b(?:do\s+(?:you|u)\s+know\s+who\s+i\s+am|who\s+am\s+i)\b/i.test(record.comment)) {
      await ledger.compareAndSet(record.id, 'interpreting', {
        state: 'succeeded',
        answer: replyWithFollowupWindow(
          "You're Marcus, using the verified @cloudcomputerai ADMIN account.",
          record,
        ),
        remainingTurns: Math.max(0, (record.remainingTurns || 1) - 1),
      });
      if (host.isOwner(identity)) host.touch();
      return { ok: true, record: await ledger.get(record.id) };
    }
    let output;
    try {
      output = await interpret({
        mode: record.mode, comment: record.comment, viewer: record.viewer,
        authorHandle: record.authorHandle,
        authorChannelId: record.authorChannelId,
        addressingLabel: addressingLabel(record),
        videoId: record.videoId, generation: record.generation, startedAt: now(),
        remainingTurns: record.remainingTurns,
        hostSession: host.current(),
        conversationId: conversationIdFor(record),
        followup: record.followup === true,
        ...(continuation ? {
          previousResponseId: continuation.responseId, callId: continuation.callId,
          toolResult: continuation.result,
          priorCall: record.validatedTool,
        } : {}),
        viewContext: viewContext && typeof viewContext === 'object' ? viewContext : {},
      });
    } catch (error) {
      if (error?.kind === 'rate-limited') {
        await ledger.compareAndSet(record.id, 'interpreting', {
          state: 'rejected', reason: 'OpenRouter rate limit',
        });
        return { ok: false, reason: 'rate-limited' };
      }
      await ledger.compareAndSet(record.id, 'interpreting', {
        state: 'failed',
        reason: failureReason(error),
      });
      return { ok: false, reason: 'interpreter' };
    }
    const turns = record.remainingTurns - 1;
    if (!output?.ok) {
      await ledger.compareAndSet(record.id, 'interpreting', {
        state: 'rejected',
        reason: failureReason(output, 'Interpreter rejected the comment'),
        remainingTurns: turns,
      });
    } else if (output.kind === 'complete') {
      const answer = record.command === '/help'
        ? bounded(output.text, 1000)
        : replyWithFollowupWindow(output.text, record);
      await ledger.compareAndSet(record.id, 'interpreting', {
        state: 'succeeded',
        answer,
        remainingTurns: turns,
      });
      if (host.isOwner(identity)) host.touch();
    } else {
      const checked = validatePublicToolCall(record.mode, output.call?.name, output.call?.arguments);
      if (checked.ok && !isGevFunctionEnabled(checked.name)) {
        await ledger.compareAndSet(record.id, 'interpreting', { state: 'rejected', reason: `${checked.name} is disabled in ADMIN`, remainingTurns: turns });
      } else if (!checked.ok) {
        await ledger.compareAndSet(record.id, 'interpreting', { state: 'rejected', reason: checked.reason || 'Invalid tool call', remainingTurns: turns });
      } else {
        await ledger.compareAndSet(record.id, 'interpreting', {
          state: 'awaiting-execution', nonce: id(), modelResponseId: output.call.responseId,
          functionCallId: output.call.callId, validatedTool: checked,
          remainingTurns: Math.max(1, turns), remainingTools: Math.max(0, record.remainingTools - 1),
        });
      }
    }
    return { ok: true, record: await ledger.get(record.id) };
  }

  async function acceptToolResult(commandId, binding, result) {
    const record = await ledger.get(commandId);
    if (!record || record.state !== 'executing') return { ok: false, reason: 'state' };
    const checked = validatePublicToolCall(record.mode, record.validatedTool?.name, record.validatedTool?.arguments);
    const current = binding?.commandsEnabled === true
      && record.generation === Number(binding?.generation)
      && record.videoId === bounded(binding?.videoId, 80)
      && record.captureExecutorId === bounded(binding?.captureExecutorId, 160)
      && record.captureEpoch === bounded(binding?.captureEpoch, 160);
    if (!checked.ok || !current) {
      await ledger.compareAndSet(record.id, 'executing', {
        state: 'cancelled',
        reason: checked.ok ? 'Verified live binding changed' : 'Stored tool failed revalidation',
      });
      return { ok: false, reason: 'stale-or-invalid' };
    }
    if (!record.modelResponseId || !record.functionCallId) {
      await ledger.compareAndSet(record.id, 'executing', {
        state: result?.ok === false ? 'failed' : 'succeeded',
        reason: result?.ok === false ? bounded(result?.error || result?.reason || 'Execution failed', 160) : '',
        nonce: null,
        executionResult: structuredClone(result),
      });
      return { ok: result?.ok !== false, record: await ledger.get(record.id) };
    }
    await ledger.compareAndSet(record.id, 'executing', { state: 'awaiting-model', nonce: null, executionResult: structuredClone(result) });
    return advance(record.id, binding, { responseId: record.modelResponseId, callId: record.functionCallId, result });
  }

  async function acceptViewerToolResult(commandId, binding, nonce, result, viewContext = {}) {
    const record = await ledger.get(commandId);
    if (!record || record.state !== 'executing') return { ok: false, reason: 'state' };
    if (bounded(nonce, PUBLIC_COMMAND_LIMITS.id) !== bounded(record.nonce, PUBLIC_COMMAND_LIMITS.id)) {
      return { ok: false, reason: 'nonce' };
    }
    const checked = validatePublicToolCall(record.mode, record.validatedTool?.name, record.validatedTool?.arguments);
    const current = binding?.commandsEnabled === true
      && record.generation === Number(binding?.generation)
      && record.videoId === bounded(binding?.videoId, 80)
      && record.captureExecutorId === bounded(binding?.captureExecutorId, 160);
    if (!checked.ok || !current) {
      await ledger.compareAndSet(record.id, 'executing', {
        state: 'cancelled',
        reason: checked.ok ? 'Verified live binding changed' : 'Stored tool failed revalidation',
      });
      return { ok: false, reason: 'stale-or-invalid' };
    }
    if (!record.modelResponseId || !record.functionCallId) {
      await ledger.compareAndSet(record.id, 'executing', {
        state: result?.ok === false ? 'failed' : 'succeeded',
        reason: result?.ok === false ? bounded(result?.error || result?.reason || 'Execution failed', 160) : '',
        nonce: null,
        executionResult: structuredClone(result),
      });
      return { ok: result?.ok !== false, record: await ledger.get(record.id) };
    }
    await ledger.compareAndSet(record.id, 'executing', {
      state: 'awaiting-model',
      nonce: null,
      executionResult: structuredClone(result),
    });
    return advance(record.id, binding, {
      responseId: record.modelResponseId,
      callId: record.functionCallId,
      result,
    }, viewContext);
  }

  return {
    register,
    advance,
    acceptToolResult,
    acceptViewerToolResult,
    tick: () => host.current(),
    hostSession: () => host.current(),
    mayAdvance: (record) => !host.shouldHold(hostViewerIdentity({}, record)),
    cancelAfterRestart: ledger.cancelNonterminal,
  };
}