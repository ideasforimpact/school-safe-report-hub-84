// User Story #974: Aadhaar, PAN, Passport and Voter ID numbers are stored encrypted
// and must only ever be shown as the last 4 characters. Driving Licence is unchanged.

const NUMBER_ONLY_GOV_ID_TYPES = new Set(['aadhar', 'aadhaar', 'pan', 'passport', 'voter_id', 'voterid']);

export const isNumberOnlyGovIdType = (typeName?: string | null): boolean =>
  !!typeName && NUMBER_ONLY_GOV_ID_TYPES.has(typeName.toLowerCase());

/** True for values already masked ("XXXX1234"). Real Aadhaar/PAN never start with XXXX. */
export const isMaskedDocumentNumber = (value?: string | null): boolean => !!value && /^X{4,}/.test(value);

/** "XXXX" + last 4. Encrypted values ("enc:v1:...") are fully masked. */
export const maskDocumentNumber = (value?: string | number | null): string => {
  if (value === null || value === undefined || value === '') return '';
  const str = String(value);
  // Encrypted format: enc:v1:<iv>:<ciphertext>:<last 4>
  if (str.startsWith('enc:')) {
    const last4 = str.split(':')[4];
    return last4 ? `XXXX${last4}` : 'XXXXXXXX';
  }
  if (isMaskedDocumentNumber(str)) return str;
  const clean = str.replace(/\s+/g, '');
  if (clean.length <= 4) return clean;
  return `XXXX${clean.slice(-4)}`;
};

/**
 * Masks only when the document type is covered by #974 (or the value is encrypted).
 * Driving Licence and other types are returned as-is.
 */
export const maskDocumentNumberForType = (
  value: string | number | null | undefined,
  typeName?: string | null
): string => {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.startsWith('enc:') || isNumberOnlyGovIdType(typeName)) return maskDocumentNumber(str);
  return str;
};

const ID_KEYS = new Set([
  'aadhaar_number', 'aadhar_number', 'aadhaar_no', 'aadhar_no', 'id_number', 'pan_number', 'pan',
  'epic_no', 'epic_number', 'passport_number', 'file_number', 'document_number', 'documentNumber', 'fileNumber',
]);

/** Deep copy with every known government ID field masked (for older stored provider responses). */
export const maskIdFieldsDeep = <T,>(input: T): T => {
  if (Array.isArray(input)) return input.map(item => maskIdFieldsDeep(item)) as unknown as T;
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = ID_KEYS.has(k) && (typeof v === 'string' || typeof v === 'number')
        ? maskDocumentNumber(v)
        : maskIdFieldsDeep(v);
    }
    return out as T;
  }
  return input;
};
