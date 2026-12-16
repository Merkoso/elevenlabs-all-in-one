// Leave room for form fields and multipart framing within the 64 MiB server-action limit.
export const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;

export function isMediaUpload(file: unknown): file is Blob {
  return file instanceof Blob && file.size > 0 && file.size <= MAX_UPLOAD_BYTES &&
    (file.type.startsWith('audio/') || file.type.startsWith('video/'));
}
