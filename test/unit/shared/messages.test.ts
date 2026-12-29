import { describe, expect, it } from 'vitest';
import { isMessage } from '../../../src/shared/messages.ts';

describe('isMessage', () => {
  it.each([
    { type: 'setActive', notebookId: 'inbox' },
    { type: 'createNotebook', name: 'React' },
    { type: 'createNotebook', name: '', makeActive: true },
    { type: 'renameNotebook', notebookId: 'nb1', name: 'Vue' },
    { type: 'deleteNotebook', notebookId: 'nb1' },
    { type: 'moveNote', noteId: 'n1', notebookId: 'nb1' },
    { type: 'moveNote', noteId: 'n1', newNotebookName: 'React' },
    { type: 'deleteNote', noteId: 'n1' },
    { type: 'undoDelete', noteId: 'n1' },
    { type: 'retryNote', noteId: 'n1' },
    { type: 'retryNow' },
    { type: 'dismissNotice', noticeId: 'x1' },
    { type: 'sweep' },
    { type: 'connectGoogle' },
    { type: 'disconnectGoogle' },
    { type: 'export', notebookId: 'all' },
    { type: 'export', notebookId: 'nb1' },
    { type: 'getDebugInfo' },
  ])('accepts $type %#', (message) => {
    expect(isMessage(message)).toBe(true);
  });

  it.each([
    ['null', null],
    ['a string', 'getDebugInfo'],
    ['no type', {}],
    ['an unknown type', { type: 'dropDatabase' }],
    ['an inherited property name as type', { type: 'toString' }],
    ['setActive without an ID', { type: 'setActive' }],
    ['setActive with an empty ID', { type: 'setActive', notebookId: '' }],
    ['setActive with a numeric ID', { type: 'setActive', notebookId: 1 }],
    ['createNotebook without a name', { type: 'createNotebook' }],
    [
      'createNotebook with a non-boolean makeActive',
      { type: 'createNotebook', name: 'a', makeActive: 'yes' },
    ],
    ['renameNotebook without a name', { type: 'renameNotebook', notebookId: 'nb1' }],
    ['renameNotebook without an ID', { type: 'renameNotebook', name: 'a' }],
    ['deleteNotebook without an ID', { type: 'deleteNotebook' }],
    ['moveNote with no target', { type: 'moveNote', noteId: 'n1' }],
    [
      'moveNote with both targets',
      { type: 'moveNote', noteId: 'n1', notebookId: 'nb1', newNotebookName: 'React' },
    ],
    ['moveNote with an empty notebook ID', { type: 'moveNote', noteId: 'n1', notebookId: '' }],
    ['moveNote with a numeric new name', { type: 'moveNote', noteId: 'n1', newNotebookName: 5 }],
    ['moveNote without a note ID', { type: 'moveNote', notebookId: 'nb1' }],
    ['deleteNote without an ID', { type: 'deleteNote' }],
    ['undoDelete without an ID', { type: 'undoDelete' }],
    ['retryNote without an ID', { type: 'retryNote' }],
    ['dismissNotice without an ID', { type: 'dismissNotice' }],
    ['export without a target', { type: 'export' }],
  ])('rejects %s', (_name, message) => {
    expect(isMessage(message)).toBe(false);
  });
});
