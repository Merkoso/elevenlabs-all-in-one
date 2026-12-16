import JSZip from 'jszip';

const MiB = 1024 ** 2;
const manifest = 'workspace-metadata.json';
const maxArchive = 512 * MiB;
const maxManifest = 32 * MiB;
export const maxClips = 10000;
const decoder = new TextDecoder('utf-8', { fatal: true });

function requireValid(condition: boolean) {
  if (!condition) throw new Error('Invalid ZIP. Choose an original, uncompressed Workbench backup.');
}

// Both ZIP versions use JSZip STORE with contiguous local records. Validate the
// bounded directory before asking JSZip to check CRCs. Never inflate user data.
// Reject duplicate/aliased paths, ZIP64, descriptors, overlapping files and extra data.
function validateDirectory(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  const u16 = (i: number) => view.getUint16(i, true);
  const u32 = (i: number) => view.getUint32(i, true);
  const end = bytes.byteLength - 22;
  requireValid(end >= 0 && u32(end) === 0x06054b50 && !u32(end + 4) && !u16(end + 20));
  const count = u16(end + 10);
  let index = u32(end + 16);
  requireValid(count <= maxClips + 2 && count === u16(end + 8) && index + u32(end + 12) === end);
  const files = new Set<string>();
  let nextLocal = 0;
  for (let i = 0; i < count; i++) {
    requireValid(index + 46 <= end && u32(index) === 0x02014b50 && !u16(index + 10));
    const size = u32(index + 24);
    const length = u16(index + 28);
    const local = u32(index + 42);
    requireValid(size === u32(index + 20) && length <= 320 && !u16(index + 30) && !u16(index + 32));
    requireValid(local === nextLocal && u32(local) === 0x04034b50 && !u16(local + 8) && !u16(local + 28));
    requireValid(size === u32(local + 18) && size === u32(local + 22) && length === u16(local + 26));
    const name = decoder.decode(new Uint8Array(bytes, index + 46, length));
    requireValid(name === decoder.decode(new Uint8Array(bytes, local + 30, length)) && !files.has(name));
    requireValid(name === manifest || name === 'audio/' || /^audio\/[\w-]{1,256}\.[\w-]{1,40}$/.test(name));
    if (name === manifest) requireValid(size <= maxManifest);
    files.add(name);
    nextLocal = local + 30 + length + size;
    index += 46 + length;
  }
  requireValid(index === end && nextLocal === u32(end + 16) && files.has(manifest));
  return files;
}

export async function openBackup(file: File) {
  if (/\.json$/i.test(file.name)) {
    if (file.size > 64 * MiB) throw new Error('Legacy JSON exceeds 64 MiB.');
    return { text: decoder.decode(await file.arrayBuffer()), zip: null, files: new Set<string>() };
  }
  if (!/\.zip$/i.test(file.name) || file.size > maxArchive) throw new Error('Choose a Workbench ZIP up to 512 MiB.');
  const bytes = await file.arrayBuffer();
  const files = validateDirectory(bytes);
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const text = decoder.decode(await zip.file(manifest)!.async('uint8array'));
  files.delete(manifest);
  files.delete('audio/');
  return { text, zip, files };
}

export async function makeBackup(text: string, recordings: { path: string; blob: Blob }[]) {
  const metadata = new Blob([text]);
  if (metadata.size > maxManifest) throw new Error('Metadata exceeds 32 MiB. Export a smaller project.');
  const total = recordings.reduce((sum, item) => sum + item.blob.size + 768, metadata.size + 256);
  if (total > maxArchive) throw new Error('ZIP exceeds 512 MiB. Export a smaller project.');
  const zip = new JSZip();
  zip.file(manifest, metadata);
  for (const { path, blob } of recordings) zip.file(path, blob);
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}
