import {
  DB_CHANNEL,
  DRIVE_FULL_RECHECK_MS,
  ALARM_MIN_DELAY_MS,
  REVISION_CONFLICT_MAX_REBUILDS,
  SYNC_MAX_KILLS,
} from '../../shared/constants.ts';
import {
  countBySync,
  getNote,
  getNotebook,
  getQueueHead,
  listPendingDriveFiles,
  openDb,
} from '../../shared/db.ts';
import {
  parkOp,
  removePendingDriveFile,
  requeueNote,
  settleOp,
  updateOp,
} from '../../shared/db.write.ts';
import { AppError } from '../../shared/errors.ts';
import { local } from '../../shared/storage.ts';
import type { QueueOp, QueueOpKind, SyncReason } from '../../shared/types.ts';
import { alertDriveFull, alertSyncFailed, clearDriveFullAlert } from '../alerts.ts';
import { GoogleError, NetworkError } from '../google/client.ts';
import { checkAccount } from '../google/auth.ts';
import { deleteFile } from '../google/drive.ts';
import { classify, type Verdict } from './classify.ts';
import {
  addNotice,
  forgetDoc,
  logSyncError,
  runOp,
  type OpResult,
  type RunContext,
} from './ops.ts';

/** Re-adds a ⚠ note's op with a new `seq`, so it goes to the end of the Doc (M-42). */
export async function retryNote(noteId: string): Promise<void> {
  await requeueNote(noteId);
  announce([noteId]);
  kick();
}

/** Clears pause and backoff, then kicks the runner. */
export async function retryNow(): Promise<void> {
  const google = await local.google.get();
  if (google?.pausedReason !== undefined)
    await local.google.set({ ...google, pausedReason: undefined });
  const now = Date.now();
  for (const op of await (await openDb()).getAll('queue')) {
    if (op.status === 'waiting' && op.nextAt > now) await updateOp(op.seq, { nextAt: now });
  }
  announce('all');
  kick();
}

const SYNC_ALARM = 'sync';

// In-memory only to coordinate callers within this SW run; everything that must survive a kill is in IndexedDB.
let current: Promise<void> | undefined;
let rerun = false;
let wakeTimer: ReturnType<typeof setTimeout> | undefined;

/** Starts the sync runner if it isn't running; a kick during a run makes it run once more. Callers never await sync. */
export function kick(): void {
  if (current) {
    rerun = true;
    return;
  }
  current = run()
    .catch((error: unknown) => console.error('[sync] run failed', error))
    .finally(() => {
      current = undefined;
      if (rerun) {
        rerun = false;
        kick();
      }
    });
}

/** Resolves when no run is in flight, at once if none is. Disconnect waits on it (§8.4). */
export async function whenIdle(): Promise<void> {
  while (current) await current;
}

function announce(changed: readonly string[] | 'all'): void {
  const channel = new BroadcastChannel(DB_CHANNEL);
  channel.postMessage({ changed });
  channel.close();
}

function errorCode(error: unknown): string {
  if (error instanceof GoogleError) return [error.status, error.reason].filter(Boolean).join(':');
  if (error instanceof NetworkError) return error.kind;
  return error instanceof AppError ? error.code : 'unknown';
}

const logError = (opKind: QueueOpKind, error: unknown): Promise<void> =>
  logSyncError(opKind, error instanceof Error ? error.name : 'unknown', errorCode(error));

/** Wakes the runner at `at`: an alarm, plus a timer for waits under the alarm minimum (§6.4). */
async function scheduleWake(at: number): Promise<void> {
  await chrome.alarms.create(SYNC_ALARM, { when: at });
  clearTimeout(wakeTimer);
  const wait = Math.max(0, at - Date.now());
  if (wait < ALARM_MIN_DELAY_MS) wakeTimer = setTimeout(kick, wait);
}

async function clearWake(): Promise<void> {
  clearTimeout(wakeTimer);
  await chrome.alarms.clear(SYNC_ALARM);
}

async function endDriveFullPause(): Promise<void> {
  const google = await local.google.get();
  if (google?.pausedReason === undefined) return;
  await local.google.set({ ...google, pausedReason: undefined });
  await clearDriveFullAlert();
  announce('all');
}

/** Deletes leftover screenshot files (NFR-12); a 404 counts as deleted. */
async function cleanupPendingFiles(): Promise<void> {
  for (const { fileId } of await listPendingDriveFiles()) {
    try {
      await deleteFile(fileId);
      await removePendingDriveFile(fileId);
    } catch (error) {
      await logError('append', error); // Leftover files come from image appends.
      return; // Left in the list for the next run.
    }
  }
}

/** An op the runner will never retry: its note is ⚠ and the queue moves on (§10.3). */
async function failOp(op: QueueOp, reason: SyncReason): Promise<void> {
  await settleOp(op.seq, {
    op: { status: 'failed', lastReason: reason },
    note: { sync: 'failed', syncReason: reason },
  });
  announce('noteId' in op ? [op.noteId] : 'all');
  await alertSyncFailed((await countBySync()).failed);
}

/** A `running` op at the start of a run means the SW died during it: count a kill (§11). */
async function recoverKilledOps(now: number): Promise<void> {
  const killed = (await (await openDb()).getAll('queue')).filter((op) => op.status === 'running');
  for (const op of killed) {
    const kills = op.kills + 1;
    if (kills >= SYNC_MAX_KILLS) {
      await updateOp(op.seq, { kills });
      await logError(op.kind, new AppError('google-retry-limit'));
      await failOp({ ...op, kills }, 'google-retry-limit');
    } else await updateOp(op.seq, { status: 'waiting', kills, nextAt: now, lastReason: 'killed' });
  }
}

/** Sync runs only while Google is connected and the user hasn't paused Drive sync. */
async function mayRun(): Promise<boolean> {
  const [google, driveSync] = await Promise.all([local.google.get(), local.driveSync.get()]);
  return google?.status === 'connected' && driveSync !== false;
}

/** The Drive sync switch: off pauses sync, notes keep saving locally; on starts sync again. */
export async function setDriveSync(on: boolean): Promise<void> {
  await local.driveSync.set(on);
  announce('all');
  if (on) kick();
}

async function run(): Promise<void> {
  if (!(await mayRun())) return;
  await cleanupPendingFiles();
  await checkAccount(); // Pauses by itself (sets `status`) when the account differs or the grant is lost.
  if (!(await mayRun())) return;
  await recoverKilledOps(Date.now());
  const ctx: RunContext = { checkedDocs: new Set() };
  const recreated = new Set<number>();
  try {
    while (await runHead(ctx, recreated)) {
      // One head per iteration.
    }
  } catch (error) {
    await releaseInterrupted(ctx);
    throw error;
  }
}

/** An error in the runner itself (not in Google) must not leave its op `running`, or the next run would count a kill for it. */
async function releaseInterrupted(ctx: RunContext): Promise<void> {
  if (ctx.running === undefined) return;
  try {
    const op = await (await openDb()).get('queue', ctx.running);
    // `lastReason` makes the retry look for the note in the Doc, in case the write went through.
    if (op?.status === 'running') {
      await updateOp(op.seq, { status: 'waiting', nextAt: Date.now(), lastReason: 'interrupted' });
    }
  } catch (error) {
    console.error('[sync] could not release the running op', error);
  }
}

/** Runs the head op. Resolves true when the loop should look at the next head. */
async function runHead(ctx: RunContext, recreated: Set<number>): Promise<boolean> {
  // Checked before every op, so a disconnect or a paused Drive sync stops the queue after the op in flight (§8.4).
  if (!(await mayRun())) return false;
  const head = await getQueueHead();
  if (!head) {
    await clearWake();
    await endDriveFullPause();
    return false;
  }
  const note = 'noteId' in head ? await getNote(head.noteId) : undefined;
  if ('noteId' in head) {
    if (!note) {
      await settleOp(head.seq, { op: 'remove' });
      return true;
    }
    if (note.deletedAt !== undefined) {
      await parkOp(head.seq);
      return true;
    }
  }
  const now = Date.now();
  if (head.nextAt > now) {
    await scheduleWake(head.nextAt);
    return false;
  }

  await updateOp(head.seq, { status: 'running' }); // Persisted before any network call.
  ctx.running = head.seq;
  ctx.step = undefined;
  let result: OpResult;
  try {
    result = await runOp({ ...head, status: 'running' }, note, ctx);
  } catch (error) {
    // The op already rebuilt on revision conflicts, so another one means the limit was reached.
    const verdict = classify({
      error,
      op: head,
      now,
      step: ctx.step ?? 'other',
      rebuilds: REVISION_CONFLICT_MAX_REBUILDS,
    });
    const next = await applyVerdict(head, note?.notebookId, error, verdict, recreated);
    ctx.running = undefined;
    return next;
  }
  // Errors from here on are the runner's own, not Google's: they reach `run`, which releases the op.
  await settleOp(head.seq, { op: 'remove', note: result.note, follow: result.follow });
  ctx.running = undefined;
  announce('noteId' in head ? [head.noteId] : 'all');
  await endDriveFullPause();
  return true;
}

async function applyVerdict(
  head: QueueOp,
  notebookId: string | undefined,
  error: unknown,
  verdict: Verdict,
  recreated: Set<number>,
  lastReason?: string,
): Promise<boolean> {
  const now = Date.now();
  switch (verdict.kind) {
    case 'recreate': {
      // Once per op, ever: a second one means the new Doc failed the same way, so back off.
      if (!recreated.has(head.seq) && head.lastReason !== 'recreate') {
        recreated.add(head.seq);
        await logError(head.kind, error);
        // A 404 on the folder (no Doc yet) must not claim a Doc was deleted; the retry replaces the folder.
        if (notebookId && (await getNotebook(notebookId))?.docId !== undefined)
          await forgetDoc(notebookId);
        await updateOp(head.seq, { status: 'ready', lastReason: 'recreate' });
        announce('all');
        return true;
      }
      const backoff = classify({ error: new Error('recreate'), op: head, now, step: 'other' });
      // Keep the guard, or the next run would recreate again.
      return applyVerdict(head, notebookId, error, backoff, recreated, 'recreate');
    }
    case 'permanent':
      await logError(head.kind, error);
      await failOp(head, verdict.reason);
      if (verdict.reason === 'google-sharing-blocked' && notebookId)
        await addNotice('sharingBlocked', notebookId);
      return true;
    case 'pause':
      await logError(head.kind, error);
      await pause(head, verdict);
      return false;
    case 'transient':
      if (verdict.counted) await logError(head.kind, error);
      await updateOp(head.seq, {
        status: 'waiting',
        nextAt: verdict.nextAt,
        lastReason: lastReason ?? (errorCode(error) || 'error'),
        ...(verdict.counted && {
          attempts: head.attempts + 1,
          firstTriedAt: head.firstTriedAt ?? now,
        }),
      });
      announce('noteId' in head ? [head.noteId] : 'all');
      return true;
    case 'revisionConflict':
      // The runner always passes the rebuild limit, so classify never returns this here.
      throw new AppError('internal');
  }
}

/** Global pause: Drive full (rechecked later through the op's `nextAt`) or reconnect needed. */
async function pause(head: QueueOp, verdict: Extract<Verdict, { kind: 'pause' }>): Promise<void> {
  const google = (await local.google.get()) ?? { status: 'connected' as const };
  if (verdict.reason === 'google-drive-full') {
    const nextAt = verdict.nextAt ?? Date.now() + DRIVE_FULL_RECHECK_MS;
    await local.google.set({ ...google, pausedReason: 'driveFull' });
    await updateOp(head.seq, { status: 'waiting', nextAt, lastReason: verdict.reason });
    await scheduleWake(nextAt);
    announce('all');
    if (google.pausedReason !== 'driveFull') await alertDriveFull(); // One alert per pause.
  } else {
    await local.google.set({ ...google, status: 'reconnect' });
    await updateOp(head.seq, { status: 'ready' });
    announce('all');
  }
}
