import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleFake, type GoogleFake } from '../../../fakes/googleFake.ts';
import { DOC_DEFAULT_CONTENT_WIDTH_PT } from '../../../../src/shared/constants.ts';
import { GoogleError } from '../../../../src/sw/google/client.ts';
import { buildAppend } from '../../../../src/sw/google/buildAppend.ts';
import { buildRemove } from '../../../../src/sw/google/buildRemove.ts';
import { createDoc, ensureFolder } from '../../../../src/sw/google/drive.ts';
import {
  batchUpdate,
  getEndState,
  getNamedRanges,
  getRemoveState,
  getRevisionId,
} from '../../../../src/sw/google/docs.ts';

vi.mock('../../../../src/sw/google/rateLimit.ts', () => ({
  acquire: vi.fn(() => Promise.resolve()),
  holdAll: vi.fn(),
}));

let fake: GoogleFake;
let docId: string;

beforeEach(async () => {
  fake = createGoogleFake();
  vi.stubGlobal('fetch', fake.fetch);
  vi.stubGlobal('chrome', { identity: fake.identity });
  docId = await createDoc('d', await ensureFolder());
});

afterEach(() => vi.unstubAllGlobals());

const caught = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );

async function append(text: string, rangeName: string): Promise<string> {
  const state = await getEndState(docId);
  const plan = buildAppend(state, { kind: 'text', text }, rangeName);
  return batchUpdate(docId, plan.requests, state.revisionId);
}

describe('getRevisionId', () => {
  it('matches the fake and changes after a write', async () => {
    const before = await getRevisionId(docId);
    expect(before).toBe(fake.revisionId(docId));
    const after = await append('one', 'en_a_1');
    expect(after).not.toBe(before);
    expect(await getRevisionId(docId)).toBe(after);
  });
});

describe('getEndState', () => {
  it('reads an empty Doc: end index 2, ends empty, content width from page minus margins', async () => {
    expect(await getEndState(docId)).toEqual({
      revisionId: fake.revisionId(docId),
      endIndex: 2,
      endsEmpty: true,
      contentWidthPt: 468,
    });
  });

  it('follows appended notes and sees the user typing after them', async () => {
    await append('one', 'en_a_1');
    expect(await getEndState(docId)).toMatchObject({ endIndex: 6, endsEmpty: true });
    fake.userEdit(docId, 'mine');
    expect(await getEndState(docId)).toMatchObject({ endIndex: 10, endsEmpty: false });
  });

  it('does not treat an image-only last paragraph as empty', async () => {
    fake.userEdit(docId, '\uFFFC');
    expect(await getEndState(docId)).toMatchObject({ endsEmpty: false });
  });

  describe('with a stubbed reply', () => {
    const stubDoc = (doc: object): void => {
      vi.stubGlobal('fetch', () =>
        Promise.resolve(new Response(JSON.stringify({ revisionId: 'r', ...doc }), { status: 200 })),
      );
    };
    const body = {
      content: [
        { startIndex: 1, endIndex: 2, paragraph: { elements: [{ textRun: { content: '\n' } }] } },
      ],
    };

    it('throws a GoogleError when the reply has no body paragraphs', async () => {
      stubDoc({ body: { content: [{ endIndex: 1, sectionBreak: {} }] } });
      const error = await caught(getEndState(docId));
      expect(error).toBeInstanceOf(GoogleError);
      expect((error as GoogleError).message).toBe('Doc has no body paragraphs');
    });

    it('defaults missing margins to 72 pt, so width 612 gives the default content width', async () => {
      stubDoc({ body, documentStyle: { pageSize: { width: { magnitude: 612 } } } });
      expect((await getEndState(docId)).contentWidthPt).toBe(DOC_DEFAULT_CONTENT_WIDTH_PT);
      stubDoc({
        body,
        documentStyle: { pageSize: { width: { magnitude: 700 } }, marginLeft: { magnitude: 50 } },
      });
      expect((await getEndState(docId)).contentWidthPt).toBe(700 - 50 - 72);
    });

    it('uses the default content width when the page size is missing', async () => {
      stubDoc({ body, documentStyle: {} });
      expect((await getEndState(docId)).contentWidthPt).toBe(DOC_DEFAULT_CONTENT_WIDTH_PT);
      stubDoc({ body });
      expect((await getEndState(docId)).contentWidthPt).toBe(DOC_DEFAULT_CONTENT_WIDTH_PT);
    });
  });

  it('asks Google for the masks of Architecture §7.4', async () => {
    await getEndState(docId);
    expect(fake.calls.at(-1)?.query.get('fields')).toBe(
      'revisionId,documentStyle,body.content(startIndex,endIndex,paragraph(elements(startIndex,endIndex,textRun(content))))',
    );
  });
});

describe('getNamedRanges', () => {
  it('lists every note range, empty when none', async () => {
    expect(await getNamedRanges(docId)).toEqual([]);
    await append('one', 'en_a_1');
    await append('two', 'en_b_2');
    expect(await getNamedRanges(docId)).toEqual([
      { name: 'en_a_1', startIndex: 1, endIndex: 4 },
      { name: 'en_b_2', startIndex: 6, endIndex: 9 },
    ]);
  });
});

describe('getRemoveState + batchUpdate', () => {
  it('returns paragraphs with their newline, and a remove built from them works', async () => {
    await append('one', 'en_a_1');
    await append('two', 'en_b_2');
    const state = await getRemoveState(docId);
    expect(state.body).toEqual([
      { startIndex: 1, endIndex: 5, text: 'one\n' },
      { startIndex: 5, endIndex: 6, text: '\n' },
      { startIndex: 6, endIndex: 10, text: 'two\n' },
      { startIndex: 10, endIndex: 11, text: '\n' },
    ]);
    const range = state.namedRanges.find((r) => r.name === 'en_a_1')!;
    await batchUpdate(docId, buildRemove(range, state.body), state.revisionId);
    expect(fake.paragraphs(docId)).toEqual(['two', '']);
    expect(await getNamedRanges(docId)).toEqual([{ name: 'en_b_2', startIndex: 1, endIndex: 4 }]);
  });

  it('batchUpdate returns the revision from the reply', async () => {
    const revision = await append('one', 'en_a_1');
    expect(revision).toBe(fake.revisionId(docId));
  });

  it('batchUpdate falls back to one read when the reply lacks the revision (R-22)', async () => {
    const realFetch = fake.fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      const res = await realFetch(...args);
      if (!(args[0] as string).endsWith(':batchUpdate')) return res;
      const body = (await res.json()) as Record<string, unknown>;
      delete body.writeControl;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const state = await getEndState(docId);
    const plan = buildAppend(state, { kind: 'text', text: 'x' }, 'en_a_1');
    expect(await batchUpdate(docId, plan.requests, state.revisionId)).toBe(fake.revisionId(docId));
  });

  it('a stale revision is a 400 "does not match the latest revision" with no reason', async () => {
    const state = await getEndState(docId);
    fake.userEdit(docId, 'user');
    const plan = buildAppend(state, { kind: 'text', text: 'x' }, 'en_a_1');
    const error = await caught(batchUpdate(docId, plan.requests, state.revisionId));
    expect(error).toMatchObject({ status: 400, reason: undefined, apiStatus: 'INVALID_ARGUMENT' });
    expect((error as Error).message).toContain('does not match the latest revision');
    expect(fake.paragraphs(docId)).toEqual(['user']);
  });

  it('a deleted Doc is a 404, a trashed Doc is still readable (R-24)', async () => {
    fake.trashFile(docId);
    expect(await getRevisionId(docId)).toBe(fake.revisionId(docId));
    fake.files.delete(docId);
    fake.docs.delete(docId);
    expect(await caught(getRevisionId(docId))).toMatchObject({ status: 404 });
  });
});
