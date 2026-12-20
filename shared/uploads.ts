export const MAX_FILE_BYTES = 4 * 1024 * 1024;

// O selector de ficheiros do telemóvel pode omitir ou trocar o tipo MIME.
export function fileType(bytes: Uint8Array) {
  const starts = (...prefix: number[]) => prefix.every((n, i) => bytes[i] === n);
  const tag = (start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') return 'image/webp';
  if (tag(0, 5) === '%PDF-') return 'application/pdf';
  return null;
}
