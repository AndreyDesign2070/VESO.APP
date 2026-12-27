import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  inMemoryPersistence,
  setPersistence,
  createUserWithEmailAndPassword,
  signOut,
  type Auth,
} from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const BOOTSTRAPPED_SUPERADMIN_EMAIL = 'alfredmoreira90@gmail.com';
export const SYNTHETIC_EMAIL_DOMAIN = 'usuarios.vesointegral.app';

export const firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(firebaseApp);

// Always bind explicitly to the provisioned Firestore database ID
export const firestoreDb = firebaseConfig.firestoreDatabaseId
  ? getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)
  : getFirestore(firebaseApp);

const SECONDARY_APP_NAME = 'veso-admin-auth';
let secondaryAuthInstance: Auth | null = null;

async function getSecondaryAuth(): Promise<Auth> {
  if (!secondaryAuthInstance) {
    const existing = getApps().find((a) => a.name === SECONDARY_APP_NAME);
    const secondaryApp = existing || initializeApp(firebaseConfig, SECONDARY_APP_NAME);
    secondaryAuthInstance = getAuth(secondaryApp);
  }
  await setPersistence(secondaryAuthInstance, inMemoryPersistence);
  return secondaryAuthInstance;
}

/**
 * Crea una cuenta real en Firebase Auth usando una instancia secundaria en memoria
 * para NO cerrar ni alterar la sesión actual del administrador/gerente.
 */
export async function createAuthAccountWithoutSignOut(
  email: string,
  password: string
): Promise<{ uid: string; email: string }> {
  const secAuth = await getSecondaryAuth();
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, email, password);
    return { uid: cred.user.uid, email: cred.user.email || email };
  } finally {
    await signOut(secAuth).catch(() => undefined);
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: firebaseAuth.currentUser?.uid,
      email: firebaseAuth.currentUser?.email,
      emailVerified: firebaseAuth.currentUser?.emailVerified,
      isAnonymous: firebaseAuth.currentUser?.isAnonymous,
      tenantId: firebaseAuth.currentUser?.tenantId,
      providerInfo:
        firebaseAuth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(firestoreDb, 'config', 'site'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
