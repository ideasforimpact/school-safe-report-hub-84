/**
 * User Story #974: Government ID numbers (Aadhaar, PAN, Passport, Voter ID) are
 * stored encrypted at rest and only ever exposed as the last 4 characters.
 *
 * - Encryption: AES-256-GCM, key derived (SHA-256) from DOC_NUMBER_ENCRYPTION_KEY.
 * - Stored format: "enc:v1:<base64 iv>:<base64 ciphertext>:<last 4>". The last 4
 *   characters are kept in clear (they are allowed to be shown) so any reader,
 *   including direct table reads in the frontend, can mask without the key.
 * - Values without the "enc:" prefix are legacy plaintext rows and are passed
 *   through unchanged by decryptDocNumber, so existing data keeps working.
 * - Driving Licence is intentionally NOT protected (out of scope for #974).
 */

const ENC_PREFIX = 'enc:v1:';

let cachedKey: CryptoKey | null = null;

async function getKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;
  const secret = Deno.env.get('DOC_NUMBER_ENCRYPTION_KEY');
  if (!secret) {
    throw new Error('DOC_NUMBER_ENCRYPTION_KEY is not configured');
  }
  const keyHash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  cachedKey = await crypto.subtle.importKey(
    'raw',
    keyHash,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return cachedKey;
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}

export function isEncryptedDocNumber(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

/** Document types covered by #974. Driving Licence is excluded on purpose. */
export function isProtectedDocType(typeName?: string | null): boolean {
  if (!typeName) return false;
  const normalized = typeName.toLowerCase().replace(/[^a-z]/g, '');
  return (
    normalized === 'aadhar' ||
    normalized === 'aadhaar' ||
    normalized === 'pan' ||
    normalized === 'passport' ||
    normalized === 'voterid'
  );
}

export async function encryptDocNumber(plain: string | null | undefined): Promise<string | null> {
  if (plain === null || plain === undefined || plain === '') return plain ?? null;
  if (isEncryptedDocNumber(plain)) return plain;
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plain)
  );
  const last4 = plain.replace(/\s+/g, '').slice(-4);
  return `${ENC_PREFIX}${toBase64(iv)}:${toBase64(new Uint8Array(encrypted))}:${last4}`;
}

/** Returns the plain number. Legacy plaintext values are returned unchanged. */
export async function decryptDocNumber(stored: string | null | undefined): Promise<string | null> {
  if (!stored) return stored ?? null;
  if (!isEncryptedDocNumber(stored)) return stored;
  const [ivPart, dataPart] = stored.slice(ENC_PREFIX.length).split(':');
  const key = await getKey();
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(ivPart) },
    key,
    fromBase64(dataPart)
  );
  return new TextDecoder().decode(decrypted);
}

/** True for values already masked by maskDocNumber ("XXXX1234"). */
export function isMaskedDocNumber(value: unknown): boolean {
  return typeof value === 'string' && /^X{4,}/.test(value);
}

/** "XXXX" + last 4 characters. Encrypted values are masked without decrypting. */
export function maskDocNumber(value: string | null | undefined): string | null {
  if (!value) return value ?? null;
  if (isEncryptedDocNumber(value)) {
    const last4 = value.slice(ENC_PREFIX.length).split(':')[2];
    return last4 ? `XXXX${last4}` : 'XXXXXXXX';
  }
  if (isMaskedDocNumber(value)) return value;
  const clean = String(value).replace(/\s+/g, '');
  if (clean.length <= 4) return clean;
  return `XXXX${clean.slice(-4)}`;
}

/** Keys that hold a full government ID number inside provider responses / audit payloads. */
const ID_KEYS = new Set([
  'aadhaar_number',
  'aadhar_number',
  'aadhaar_no',
  'aadhar_no',
  'id_number',
  'pan_number',
  'pan',
  'epic_no',
  'epic_number',
  'passport_number',
  'file_number',
  'document_number',
  'documentNumber',
  'fileNumber',
]);

/**
 * Returns a deep copy with every known ID field masked. Used only for what we
 * persist or log; verification logic keeps working on the original object.
 */
export function maskIdFieldsDeep<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map(item => maskIdFieldsDeep(item)) as unknown as T;
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (ID_KEYS.has(k) && (typeof v === 'string' || typeof v === 'number')) {
        out[k] = maskDocNumber(String(v));
      } else {
        out[k] = maskIdFieldsDeep(v);
      }
    }
    return out as T;
  }
  return input;
}
