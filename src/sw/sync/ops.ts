import {
  DOC_ALMOST_FULL_RATIO,
  DOC_DEFAULT_CONTENT_WIDTH_PT,
  DOC_SIZE_LIMIT,
  ERROR_LOG_MAX,
  IMAGE_UPLOAD_MAX_PIXELS,
  IMAGE_UPLOAD_MAX_WIDTH_PX,
  NOTICES_MAX,
} from '../../shared/constants.ts';
import { getImage, getNote, getNotebook } from '../../shared/db.ts';
import {
  addPendingDriveFile,
  removePendingDriveFile,
  setNotebookDoc,
  type NoteSyncChanges,
  type OpTarget,
} from '../../shared/db.write.ts';
import { AppError } from '../../shared/errors.ts';
import { sha256Hex } from '../../shared/hash.ts';
import { sanitize } from '../../shared/sanitize.ts';
import { local, type Notice } from '../../shared/storage.ts';
import type { Note, Notebook, QueueOp, QueueOpKind } from '../../shared/types.ts';
import { ulid } from '../../shared/ulid.ts';
import { buildRemove, type BodyParagraph, type NoteRange } from '../google/buildRemove.ts';
import { buildAppend, type AppendContent, type DocEndState } from '../google/buildAppend.ts';
import {
  batchUpdate,
  getEndState,
  getNamedRanges,
  getRemoveState,
  getRevisionId,
} from '../google/docs.ts';
import {
  deleteFile,
  ensureDoc,
  ensureFolder,
  ensureScreenshotsFolder,
  generateId,
  isTrashed,
  renameFile,
  shareAnyone,
  uploadFile,
} from '../google/drive.ts';
import { classify, type SyncStep } from './classify.ts';

const PNG_HEADER_BYTES = 24;
const PNG_WIDTH_OFFSET = 16;
const PNG_IHDR_OFFSET = 12;
const PNG_IHDR_TYPE = 0x49484452;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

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

/** Adds a banner; the one-time kinds are added once per notebook. */
export async function addNotice(kind: Notice['kind'], notebookId: string): Promise<void> {
  const now = Date.now();
  const notices = (await local.notices.get()) ?? [];
  if (
    kind !== 'docRecreated' &&
    notices.some((n) => n.kind === kind && n.notebookId === notebookId)
  )
    return;
  await local.notices.set(
    [...notices, { id: ulid(now), kind, notebookId, at: now }].slice(-NOTICES_MAX),
  );
}

/** Removes one banner (the popup's Dismiss). */
export async function dismissNotice(noticeId: string): Promise<void> {
  const notices = (await local.notices.get()) ?? [];
  await local.notices.set(notices.filter((notice) => notice.id !== noticeId));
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

/** The `screenshots` subfolder: the stored one unless it is trashed or gone, else found or created. */
async function resolveScreenshotsFolder(): Promise<string> {
  const rootId = await resolveFolder();
  const google = await local.google.get();
  if (!google) throw new AppError('google-not-connected');
  const stored = google.screenshotsFolderId;
  if (stored && !(await isTrashedOrGone(stored))) return stored;
  const screenshotsFolderId = await ensureScreenshotsFolder(rootId);
  await local.google.set({ ...google, screenshotsFolderId });
  return screenshotsFolderId;
}

const imageUri = (fileId: string): string =>
  `https://drive.google.com/uc?export=download&id=${fileId}`;

/** Width and height from the PNG header (the stored image is always a PNG). */
async function pngSize(image: Blob): Promise<{ width: number; height: number }> {
  const view = new DataView(await image.slice(0, PNG_HEADER_BYTES).arrayBuffer());
  const isPng =
    view.byteLength === PNG_HEADER_BYTES &&
    PNG_SIGNATURE.every((byte, i) => view.getUint8(i) === byte) &&
    view.getUint32(PNG_IHDR_OFFSET) === PNG_IHDR_TYPE;
  if (!isPng) throw new AppError('google-bad-image');
  return { width: view.getUint32(PNG_WIDTH_OFFSET), height: view.getUint32(PNG_WIDTH_OFFSET + 4) };
}

/** The copy to upload: at most `IMAGE_UPLOAD_MAX_WIDTH_PX` wide and `IMAGE_UPLOAD_MAX_PIXELS` big; the original is untouched. */
async function uploadCopy(image: Blob): Promise<Blob> {
  const { width, height } = await pngSize(image);
  const scale = Math.min(
    1,
    IMAGE_UPLOAD_MAX_WIDTH_PX / width,
    Math.sqrt(IMAGE_UPLOAD_MAX_PIXELS / (width * height)),
  );
  if (scale >= 1) return image;
  const target = {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
  const bitmap = await createImageBitmap(image);
  try {
    const canvas = new OffscreenCanvas(target.width, target.height);
    const context = canvas.getContext('2d');
    if (!context) throw new AppError('internal');
    context.drawImage(bitmap, 0, 0, target.width, target.height);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    bitmap.close();
  }
}

/** Deletes a temporary Drive file. A failure leaves its record, and the runner retries the delete at the start of the next run. */
const discardFile = (fileId: string): Promise<void> =>
  deleteFile(fileId)
    .then(() => removePendingDriveFile(fileId))
    .catch((error: unknown) =>
      logSyncError('append', error instanceof Error ? error.name : 'unknown', 'imageDelete'),
    );

/** Uploads the note's image as a link-shared temporary Drive file; its id is recorded first so a crash can't leave it public (NFR-12). */
async function uploadSharedImage(note: Note, ctx: RunContext): Promise<string> {
  const image = await getImage(note.id);
  if (!image) throw new AppError('google-bad-image');
  const copy = await uploadCopy(image);
  const parentId = await resolveScreenshotsFolder();
  const fileId = await generateId();
  await addPendingDriveFile(fileId, Date.now());
  await uploadFile({
    id: fileId,
    name: `${crypto.randomUUID()}.png`,
    parentId,
    mimeType: 'image/png',
    bytes: copy,
  });
  ctx.step = 'imageShare';
  try {
    await shareAnyone(fileId);
  } catch (error) {
    await discardFile(fileId);
    throw error;
  }
  ctx.step = undefined;
  return fileId;
}

/** Appends a note (text or image) to its notebook's Doc (M-39, M-40, §6.4). */
async function appendNote(op: QueueOp, note: Note, ctx: RunContext): Promise<OpResult> {
  const notebook = await getNotebook(note.notebookId);
  if (!notebook) throw new AppError('notebook-not-found');
  const text = note.type === 'text' ? sanitize(note.plain) : undefined;
  const contentHash = text === undefined ? undefined : await sha256Hex(text);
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

  let fileId: string | undefined;
  try {
    let content: AppendContent;
    if (text !== undefined) content = { kind: 'text', text };
    else {
      if (note.imageWidthCss === undefined) throw new AppError('internal');
      fileId = await uploadSharedImage(note, ctx);
      content = { kind: 'image', uri: imageUri(fileId), widthCss: note.imageWidthCss };
    }
    // Only images need the content width, which the cached end state lacks.
    let state =
      content.kind === 'image' ? await getEndState(docId) : await loadEndState(notebook.id, docId);
    let plan = buildAppend(state, content, rangeName);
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
        plan = buildAppend(state, content, rangeName);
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
  } finally {
    if (fileId) await discardFile(fileId);
  }
}

/** The text a named range covers, from the body paragraphs read with it. */
function textInRange(range: NoteRange, body: BodyParagraph[]): string {
  return body
    .map((p) =>
      p.text.slice(
        Math.max(range.startIndex - p.startIndex, 0),
        Math.max(range.endIndex - p.startIndex, 0),
      ),
    )
    .join('');
}

async function dropDocCacheOf(docId: string): Promise<void> {
  const cache = (await local.docCache.get()) ?? {};
  await Promise.all(
    Object.entries(cache)
      .filter(([, entry]) => entry.docId === docId)
      .map(([notebookId]) => dropDocCache(notebookId)),
  );
}

/**
 * Removes the note from the Doc it was last written to (M-19). The old Doc is left alone when the note
 * is not there, was edited, or the Doc is gone or off limits to us (§10.2 "move source gone"); never forgets that Doc.
 */
async function removeFromSource(op: QueueOp, note: Note): Promise<void> {
  if (!note.docId || !note.rangeName) return;
  const { docId, rangeName } = note;
  for (let rebuilds = 0; ; rebuilds++) {
    try {
      const state = await getRemoveState(docId);
      const range = state.namedRanges.find((r) => r.name === rangeName);
      if (!range) return;
      // Text typed after the note in its paragraph would be deleted with it.
      if (!state.body.some((p) => p.endIndex - 1 === range.endIndex)) return;
      // Images have no hash: the range alone says the note is still there.
      if (
        note.contentHash !== undefined &&
        (await sha256Hex(textInRange(range, state.body))) !== note.contentHash
      )
        return;
      await batchUpdate(docId, buildRemove(range, state.body), state.revisionId);
      await dropDocCacheOf(docId);
      return;
    } catch (error) {
      if (isGone(error)) {
        await logSyncError('move', 'DocGone', 'notFound');
        return;
      }
      const verdict = classify({ error, op, now: Date.now(), step: 'other', rebuilds });
      if (verdict.kind !== 'revisionConflict') throw error;
    }
  }
}

/** Moves a synced note: removes it from its old Doc, then appends it to its notebook's Doc (M-19). */
async function moveNote(op: QueueOp, note: Note, ctx: RunContext): Promise<OpResult> {
  await removeFromSource(op, note);
  return appendNote(op, note, ctx);
}

/** Renames the notebook's Doc to match; a notebook without a Doc has nothing to rename (M-20). */
async function renameDoc(notebookId: string): Promise<OpResult> {
  const notebook = await getNotebook(notebookId);
  if (!notebook?.docId) return { note: {} };
  try {
    await renameFile(notebook.docId, notebook.name);
  } catch (error) {
    if (!isGone(error)) throw error;
    // No Doc is created just to rename it (§10.2): forget the link and drop the op.
    await logSyncError('rename', 'DocGone', 'notFound');
    await setNotebookDoc({ notebookId, docId: undefined });
    await dropDocCache(notebookId);
  }
  return { note: {} };
}

/** Runs one queue op against Google. Throws `GoogleError`/`NetworkError`/`AppError` for the classifier. */
export function runOp(op: QueueOp, note: Note | undefined, ctx: RunContext): Promise<OpResult> {
  if (op.kind === 'append' && note) return appendNote(op, note, ctx);
  if (op.kind === 'move' && note) return moveNote(op, note, ctx);
  if (op.kind === 'rename') return renameDoc(op.notebookId);
  return Promise.reject(new AppError('internal'));
}
