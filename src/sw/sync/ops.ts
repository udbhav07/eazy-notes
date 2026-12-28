import {
  DOC_ALMOST_FULL_RATIO,
  DOC_DEFAULT_CONTENT_WIDTH_PT,
  DOC_SIZE_LIMIT,
  ERROR_LOG_MAX,
  NOTICES_MAX,
} from '../../shared/constants.ts';
import { getNote, getNotebook } from '../../shared/db.ts';
import { setNotebookDoc, type NoteSyncChanges, type OpTarget } from '../../shared/db.write.ts';
import { AppError } from '../../shared/errors.ts';
import { sha256Hex } from '../../shared/hash.ts';
import { sanitize } from '../../shared/sanitize.ts';
import { local, type Notice } from '../../shared/storage.ts';
import type { Note, Notebook, QueueOp, QueueOpKind } from '../../shared/types.ts';
import { ulid } from '../../shared/ulid.ts';
import { buildAppend, type DocEndState } from '../google/buildAppend.ts';
import { batchUpdate, getEndState, getNamedRanges, getRevisionId } from '../google/docs.ts';
import { ensureDoc, ensureFolder, isTrashed } from '../google/drive.ts';
import { classify, type SyncStep } from './classify.ts';

/** State shared by the ops of one runner run. */
export interface RunContext {
  /** Docs already checked for the trash in this run (§6.4 Discovery). */
  checkedDocs: Set<string>;
  /** The call an op is making when it fails, for the classifier. The op sets it just before such a call. */
  step?: SyncStep;
  /** `seq` of the op in flight, so the runner can release it if the runner itself fails. */
  running?: number;
}

/** What a finished op changes on its note (and what it queues next). */
export interface OpResult {
  note: NoteSyncChanges;
  follow?: OpTarget[];
}

/** Records one sync error: class and code only, never messages, ids or content (§14). */
export async function logSyncError(
  opKind: QueueOpKind,
  errorClass: string,
  code: string,
): Promise<void> {
  const entry = { at: Date.now(), opKind, errorClass, code };
  await local.errorLog.set([...((await local.errorLog.get()) ?? []), entry].slice(-ERROR_LOG_MAX));
}

/** Whether Google says the file is gone for us (404, or the "denied" replies of §10.2). */
const isGone = (error: unknown): boolean =>
  classify({ error, op: { attempts: 0, kills: 0 }, now: Date.now(), step: 'other' }).kind ===
  'recreate';

async function addNotice(kind: Notice['kind'], notebookId: string): Promise<void> {
  const now = Date.now();
  const notices = (await local.notices.get()) ?? [];
  if (
    kind === 'docAlmostFull' &&
    notices.some((n) => n.kind === kind && n.notebookId === notebookId)
  )
    return;
  await local.notices.set(
    [...notices, { id: ulid(now), kind, notebookId, at: now }].slice(-NOTICES_MAX),
  );
}

async function dropDocCache(notebookId: string): Promise<void> {
  const cache = (await local.docCache.get()) ?? {};
  if (!(notebookId in cache)) return;
  await local.docCache.set(
    Object.fromEntries(Object.entries(cache).filter(([id]) => id !== notebookId)),
  );
}

/** The notebook's Doc was trashed or deleted in Drive: forget it so the next write makes a new one (M-46). */
export async function forgetDoc(notebookId: string): Promise<void> {
  await setNotebookDoc({ notebookId, docId: undefined });
  await dropDocCache(notebookId);
  await addNotice('docRecreated', notebookId);
}

async function isTrashedOrGone(fileId: string): Promise<boolean> {
  try {
    return await isTrashed(fileId);
  } catch (error) {
    if (isGone(error)) return true;
    throw error;
  }
}

/** The `eazy-notes` folder: the stored one unless it is trashed or gone, else found or created. */
async function resolveFolder(): Promise<string> {
  const google = await local.google.get();
  if (!google) throw new AppError('google-not-connected');
  if (google.folderId && !(await isTrashedOrGone(google.folderId))) return google.folderId;
  const folderId = await ensureFolder();
  await local.google.set({ ...google, folderId, screenshotsFolderId: undefined });
  return folderId;
}

/** The notebook's Doc id: checked for the trash once per run, else found by name or created. */
async function resolveDoc(notebook: Notebook, ctx: RunContext): Promise<string> {
  let docId = notebook.docId;
  if (docId && !ctx.checkedDocs.has(docId)) {
    if (await isTrashedOrGone(docId)) {
      await logSyncError('append', 'DocGone', 'trashed');
      await forgetDoc(notebook.id);
      docId = undefined;
    } else ctx.checkedDocs.add(docId);
  }
  if (docId) return docId;
  docId = await ensureDoc(notebook.name, await resolveFolder());
  await setNotebookDoc({ notebookId: notebook.id, docId });
  ctx.checkedDocs.add(docId);
  return docId;
}

/** Cached end state if the Doc's revision still matches (one cheap read), else a full read. */
async function loadEndState(
  notebookId: string,
  docId: string,
): Promise<{ revisionId: string } & DocEndState> {
  const cached = ((await local.docCache.get()) ?? {})[notebookId];
  if (cached?.docId === docId && cached.revisionId === (await getRevisionId(docId))) {
    // Only images need the content width, and they read the Doc in full.
    return { ...cached, contentWidthPt: DOC_DEFAULT_CONTENT_WIDTH_PT };
  }
  return getEndState(docId);
}

/** Appends a text note to its notebook's Doc (M-39, §6.4). */
async function appendText(op: QueueOp, note: Note, ctx: RunContext): Promise<OpResult> {
  const notebook = await getNotebook(note.notebookId);
  if (!notebook) throw new AppError('notebook-not-found');
  const text = sanitize(note.plain);
  const contentHash = await sha256Hex(text);
  const rangeName = `en_${note.id}_${op.seq}`;
  const docId = await resolveDoc(notebook, ctx);
  const synced: NoteSyncChanges = {
    sync: 'synced',
    syncReason: undefined,
    docId,
    rangeName,
    contentHash,
  };

  // A reply lost after the write leaves the note in the Doc, so look before writing again (P-14).
  const triedBefore = op.attempts > 0 || op.kills > 0 || op.lastReason !== undefined;
  if (triedBefore && (await getNamedRanges(docId)).some((r) => r.name === rangeName)) {
    await dropDocCache(notebook.id);
    return { note: synced };
  }

  let state = await loadEndState(notebook.id, docId);
  let plan = buildAppend(state, { kind: 'text', text }, rangeName);
  let revisionId: string;
  for (let rebuilds = 0; ; rebuilds++) {
    ctx.step = 'docInsert';
    try {
      revisionId = await batchUpdate(docId, plan.requests, state.revisionId);
      ctx.step = undefined;
      break;
    } catch (error) {
      // Rebuild on a stale revision; any other error, or the 4th conflict, goes to the runner (with `ctx.step` still set).
      if (
        classify({ error, op, now: Date.now(), step: 'docInsert', rebuilds }).kind !==
        'revisionConflict'
      )
        throw error;
      ctx.step = undefined;
      state = await getEndState(docId);
      plan = buildAppend(state, { kind: 'text', text }, rangeName);
    }
  }

  await local.docCache.set({
    ...((await local.docCache.get()) ?? {}),
    [notebook.id]: { docId, revisionId, endIndex: plan.endIndex, endsEmpty: true },
  });
  // Only the append that crosses 80% warns; Docs already past it were warned before.
  if (plan.nearFull && state.endIndex <= DOC_ALMOST_FULL_RATIO * DOC_SIZE_LIMIT)
    await addNotice('docAlmostFull', notebook.id);

  // Moved while the write was in flight: the move op that would have been queued was skipped (live append).
  const now = await getNote(note.id);
  const moved = now !== undefined && now.notebookId !== notebook.id;
  return { note: synced, follow: moved ? [{ kind: 'move', noteId: note.id }] : undefined };
}

/** Runs one queue op against Google. Throws `GoogleError`/`NetworkError`/`AppError` for the classifier. */
export function runOp(op: QueueOp, note: Note | undefined, ctx: RunContext): Promise<OpResult> {
  // Image appends, moves and renames arrive with T-7.7 and T-7.8.
  if (op.kind === 'append' && note?.type === 'text') return appendText(op, note, ctx);
  return Promise.reject(new AppError('internal'));
}
