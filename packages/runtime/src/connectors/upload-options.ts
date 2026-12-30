/**
 * What a write may say about the files it sends (`write.upload`), handed to a
 * connector's `create` / `update` after the values.
 *
 * @module @pwfabric/runtime/connectors/upload-options
 */
export interface UploadOptions {
  /** Told how much of the write's files has been sent, 0 to 1 over all of them. */
  readonly onProgress?: (fraction: number) => void
  /** Aborted while the files are being sent: the upload stops and the record is not written. */
  readonly signal?: AbortSignal
}

/** The detail of a write that was stopped while its files were being sent. */
export const WRITE_CANCELLED = 'UPLOAD_CANCELLED: the write was stopped before the record was written.'

/** Whether a failed write is one the page stopped (`cancelWrite`). */
export function writeWasCancelled(error: { readonly message: string }): boolean {
  return error.message === WRITE_CANCELLED
}
