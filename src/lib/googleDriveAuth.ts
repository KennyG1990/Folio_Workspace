import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Least-privilege Google Drive scope: Folio can ONLY read/write the encrypted database files Folio creates.
export const GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];

// Combined 1P Google Workspace scopes configured for Folio (Drive encrypted snapshots + Calendar events & list)
export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of GOOGLE_WORKSPACE_SCOPES) {
  provider.addScope(scope);
}

// Strict in-memory access token cache (NEVER persisted to localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedGoogleUser: User | null = null;

type WorkspaceAuthSubscriber = (state: {
  user: User | null;
  accessToken: string | null;
  needsAuth: boolean;
}) => void;

const subscribers = new Set<WorkspaceAuthSubscriber>();

function notifySubscribers() {
  const snapshot = {
    user: cachedGoogleUser,
    accessToken: cachedAccessToken,
    needsAuth: !cachedGoogleUser || !cachedAccessToken,
  };
  for (const cb of subscribers) {
    cb(snapshot);
  }
}

onAuthStateChanged(auth, (user) => {
  cachedGoogleUser = user;
  if (!user && !isSigningIn) {
    cachedAccessToken = null;
  } else if (user && !cachedAccessToken && !isSigningIn) {
    cachedAccessToken = null;
  }
  notifySubscribers();
});

export function subscribeGoogleWorkspaceAuth(cb: WorkspaceAuthSubscriber): () => void {
  subscribers.add(cb);
  cb({
    user: cachedGoogleUser,
    accessToken: cachedAccessToken,
    needsAuth: !cachedGoogleUser || !cachedAccessToken,
  });
  return () => {
    subscribers.delete(cb);
  };
}

export function initGoogleDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthCleared?: () => void
) {
  return onAuthStateChanged(auth, (user) => {
    cachedGoogleUser = user;
    if (user && cachedAccessToken) {
      onAuthSuccess?.(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthCleared?.();
    }
    notifySubscribers();
  });
}

export async function signInWithGoogleWorkspace(): Promise<{
  user: User;
  accessToken: string;
} | null> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in completed, but no Workspace access token was returned.');
    }
    cachedGoogleUser = result.user;
    cachedAccessToken = credential.accessToken;
    notifySubscribers();
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export const signInWithGoogleDrive = signInWithGoogleWorkspace;

export function getCachedWorkspaceAccessToken(): string | null {
  return cachedAccessToken;
}

export function getCachedDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function getCachedWorkspaceUser(): User | null {
  return cachedGoogleUser;
}

export function clearCachedWorkspaceAccessToken(): void {
  cachedAccessToken = null;
  notifySubscribers();
}

export async function signOutGoogleWorkspace(): Promise<void> {
  cachedAccessToken = null;
  cachedGoogleUser = null;
  await auth.signOut();
  notifySubscribers();
}

export const signOutGoogleDrive = signOutGoogleWorkspace;

const googleBasicProvider = new GoogleAuthProvider();
googleBasicProvider.setCustomParameters({ prompt: 'select_account' });

export function subscribeGoogleIdentity(
  cb: (user: User | null) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    cachedGoogleUser = user;
    cb(user);
  });
}

export async function signInWithGoogleAccount(): Promise<{
  user: User;
  idToken: string;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, googleBasicProvider);
    cachedGoogleUser = result.user;
    const idToken = await result.user.getIdToken();
    notifySubscribers();
    return { user: result.user, idToken };
  } finally {
    isSigningIn = false;
  }
}

export async function getGoogleAuthIdToken(forceRefresh = false): Promise<string | null> {
  const user = auth.currentUser || cachedGoogleUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
}

/**
 * Lists encrypted Folio database files created by Folio inside the user's Google Drive.
 */
export async function listFolioDriveSnapshots(accessToken: string): Promise<DriveFileMeta[]> {
  const q = encodeURIComponent(
    "name contains 'Folio' and trashed = false and mimeType != 'application/vnd.google-apps.folder'"
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime desc`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Google Drive list failed (HTTP ${res.status}). Try signing in again.`);
  }
  const data = (await res.json()) as { files?: DriveFileMeta[] };
  return data.files || [];
}

/**
 * Uploads or updates Folio's AES-256-GCM encrypted database snapshot in Google Drive.
 * Caller MUST obtain explicit user confirmation before overwriting an existing Drive file.
 */
export async function uploadEncryptedBundleToDrive(
  accessToken: string,
  options: {
    fileName: string;
    existingFileId?: string | null;
    bundleJson: string;
  }
): Promise<DriveFileMeta> {
  const boundary = `folio_db_${Date.now()}`;
  const metadata = JSON.stringify({
    name: options.fileName,
    mimeType: 'application/json',
  });

  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${options.bundleJson}\r\n` +
    `--${boundary}--`;

  const isUpdate = Boolean(options.existingFileId);
  const url = isUpdate
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(options.existingFileId!)}?uploadType=multipart&fields=id,name,modifiedTime,size`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size`;

  const res = await fetch(url, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    throw new Error(`Google Drive upload failed (HTTP ${res.status}).`);
  }
  return (await res.json()) as DriveFileMeta;
}

export async function downloadEncryptedBundleFromDrive(
  accessToken: string,
  fileId: string
): Promise<string> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Google Drive download failed (HTTP ${res.status}).`);
  }
  return res.text();
}

export async function deleteDriveSnapshotFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok && res.status !== 204) {
    throw new Error(`Google Drive delete failed (HTTP ${res.status}).`);
  }
}
