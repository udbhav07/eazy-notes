import {
  DRIVE_APP_PROPERTY_KEY,
  DRIVE_DOC_MIME,
  DRIVE_FOLDER_MIME,
  DRIVE_ROOT_FOLDER_NAME,
  DRIVE_SCREENSHOTS_FOLDER_NAME,
} from '../../shared/constants.ts';
import {
  DRIVE_API,
  DRIVE_UPLOAD_API,
  GoogleError,
  googleRequest,
  type RequestOptions,
} from './client.ts';

export type FolderRole = 'root' | 'screenshots';

/** `\` → `\\`, `'` → `\'` for a value inside a Drive `q` string (§6.4 Discovery). */
export const escapeQuery = (value: string): string => value.replace(/[\\']/g, '\\$&');

interface DriveFile {
  id: string;
}

const get = <T>(path: string, options?: RequestOptions): Promise<T> =>
  googleRequest<T>('GET', `${DRIVE_API}${path}`, options);

/** The oldest match wins, so concurrent creators converge on one file. */
async function find(q: string): Promise<string | undefined> {
  const params = new URLSearchParams({ q, orderBy: 'createdTime', fields: 'files(id)' });
  const { files } = await get<{ files: DriveFile[] }>(`/files?${params}`);
  return files[0]?.id;
}

async function create(metadata: Record<string, unknown>): Promise<string> {
  const { id } = await googleRequest<DriveFile>('POST', `${DRIVE_API}/files?fields=id`, {
    json: metadata,
  });
  return id;
}

/** `GET about`: the account Chrome is signed into. */
export async function getAccount(): Promise<{ emailAddress: string; permissionId: string }> {
  const { user } = await get<{ user: { emailAddress: string; permissionId: string } }>(
    '/about?fields=user(emailAddress,permissionId)',
  );
  return user;
}

/** `GET files?q=` by `appProperties`; searches all of Drive, so a moved folder is still found. */
export const findFolderByRole = (role: FolderRole): Promise<string | undefined> =>
  find(`appProperties has {key='${DRIVE_APP_PROPERTY_KEY}' and value='${role}'} and trashed=false`);

/** `GET files?q=` by name; the fallback when `appProperties` found nothing. */
export const findFolderByName = (name: string, parentId?: string): Promise<string | undefined> =>
  find(
    `name='${escapeQuery(name)}'` +
      (parentId === undefined ? '' : ` and '${escapeQuery(parentId)}' in parents`) +
      ` and mimeType='${DRIVE_FOLDER_MIME}' and trashed=false`,
  );

/** `GET files?q=` for a Doc by name inside a folder. */
export const findDoc = (name: string, folderId: string): Promise<string | undefined> =>
  find(
    `name='${escapeQuery(name)}' and '${escapeQuery(folderId)}' in parents` +
      ` and mimeType='${DRIVE_DOC_MIME}' and trashed=false`,
  );

/** `POST files`: a folder tagged with its role so it can be found again. */
export const createFolder = (role: FolderRole, parentId?: string): Promise<string> =>
  create({
    name: role === 'root' ? DRIVE_ROOT_FOLDER_NAME : DRIVE_SCREENSHOTS_FOLDER_NAME,
    mimeType: DRIVE_FOLDER_MIME,
    appProperties: { [DRIVE_APP_PROPERTY_KEY]: role },
    ...(parentId === undefined ? {} : { parents: [parentId] }),
  });

/** `POST files`: an empty Google Doc in the folder. */
export const createDoc = (name: string, folderId: string): Promise<string> =>
  create({ name, mimeType: DRIVE_DOC_MIME, parents: [folderId] });

/** Finds the `eazy-notes` folder (by property, then by name) or creates it. */
export async function ensureFolder(): Promise<string> {
  return (
    (await findFolderByRole('root')) ??
    (await findFolderByName(DRIVE_ROOT_FOLDER_NAME)) ??
    (await createFolder('root'))
  );
}

/** Finds the `screenshots` subfolder of `rootId` or creates it. */
export async function ensureScreenshotsFolder(rootId: string): Promise<string> {
  return (
    (await findFolderByRole('screenshots')) ??
    (await findFolderByName(DRIVE_SCREENSHOTS_FOLDER_NAME, rootId)) ??
    (await createFolder('screenshots', rootId))
  );
}

/** Finds the Doc named `name` in the folder or creates it. */
export async function ensureDoc(name: string, folderId: string): Promise<string> {
  return (await findDoc(name, folderId)) ?? (await createDoc(name, folderId));
}

/** `GET files/{id}?fields=trashed`. A missing file throws `GoogleError` 404 for the classifier. */
export async function isTrashed(fileId: string): Promise<boolean> {
  const { trashed } = await get<{ trashed: boolean }>(
    `/files/${encodeURIComponent(fileId)}?fields=trashed`,
  );
  return trashed;
}

/** `PATCH files/{id}`. */
export async function renameFile(fileId: string, name: string): Promise<void> {
  await googleRequest('PATCH', `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id`, {
    json: { name },
  });
}

/** `GET files/generateIds`: one id to record in `pendingDriveFiles` before uploading. */
export async function generateId(): Promise<string> {
  const { ids } = await get<{ ids: string[] }>('/files/generateIds?count=1&space=drive');
  const id = ids[0];
  if (!id) throw new GoogleError(200, undefined, 'generateIds returned no id');
  return id;
}

/** `POST upload/files?uploadType=multipart` with a pre-generated id. */
export async function uploadFile(file: {
  id: string;
  name: string;
  parentId: string;
  mimeType: string;
  bytes: Blob;
}): Promise<void> {
  const boundary = `eazy-${crypto.randomUUID()}`;
  const metadata = JSON.stringify({
    id: file.id,
    name: file.name,
    parents: [file.parentId],
    mimeType: file.mimeType,
  });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    `--${boundary}\r\nContent-Type: ${file.mimeType}\r\n\r\n`,
    file.bytes,
    `\r\n--${boundary}--`,
  ]);
  await googleRequest('POST', `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`, {
    body,
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
  });
}

/** `POST files/{id}/permissions`: anyone with the link can read (an org may refuse, as a 403). */
export async function shareAnyone(fileId: string): Promise<void> {
  await googleRequest('POST', `${DRIVE_API}/files/${encodeURIComponent(fileId)}/permissions`, {
    json: { type: 'anyone', role: 'reader' },
  });
}

/** `DELETE files/{id}`. Resolves `false` when the file is already gone (404), so cleanup can move on. */
export async function deleteFile(fileId: string): Promise<boolean> {
  try {
    await googleRequest('DELETE', `${DRIVE_API}/files/${encodeURIComponent(fileId)}`);
    return true;
  } catch (error) {
    if (error instanceof GoogleError && error.status === 404) return false;
    throw error;
  }
}

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** `GET files/{id}/export` as .docx. Google refuses Docs over 10 MB (`exportSizeLimitExceeded`). */
export function exportDocx(fileId: string): Promise<ArrayBuffer> {
  return googleRequest<ArrayBuffer>(
    'GET',
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(DOCX_TYPE)}`,
    { binary: true },
  );
}
