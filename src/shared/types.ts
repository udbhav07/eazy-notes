import type { ErrorCode } from './errors.ts';

/** Why a note is ⚠ (per-note permanent failures, Architecture §10.2). */
export type SyncReason = Extract<
  ErrorCode,
  'google-doc-too-big' | 'google-bad-image' | 'google-sharing-blocked' | 'google-retry-limit'
>;

export type SyncStatus = 'pending' | 'synced' | 'failed';

/** IndexedDB `notebooks` row (Architecture §5.2). */
export type Notebook = {
  id: string;
  name: string;
  nameKey: string;
  docId?: string;
  createdAt: number;
  lastUsedAt: number;
};

/** IndexedDB `notes` row (Architecture §5.2). */
export type Note = {
  id: string;
  notebookId: string;
  type: 'text' | 'image';
  plain: string;
  markdown?: string;
  title: string;
  url: string;
  createdAt: number;
  imageWidthCss?: number;
  sync: SyncStatus;
  syncReason?: SyncReason;
  docId?: string;
  rangeName?: string;
  contentHash?: string;
  deletedAt?: number;
  deletedOp?: QueueOp;
};

export type QueueOpKind = 'append' | 'move' | 'rename';
export type QueueOpStatus = 'ready' | 'running' | 'waiting' | 'failed';

type QueueOpTarget =
  { kind: 'append' | 'move'; noteId: string } | { kind: 'rename'; notebookId: string };

/** IndexedDB `queue` row (Architecture §5.2). `seq` is the auto-increment key. */
export type QueueOp = QueueOpTarget & {
  seq: number;
  status: QueueOpStatus;
  attempts: number;
  kills: number;
  firstTriedAt?: number;
  nextAt: number;
  lastReason?: string;
};

/** IndexedDB `pendingDriveFiles` row (Architecture §5.2). */
export type PendingDriveFile = { fileId: string; createdAt: number };
