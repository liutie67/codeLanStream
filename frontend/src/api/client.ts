import type {
  BrowseResponse,
  DirectoryListResponse,
  FeedResponse,
  ImportJobProgress,
  ImportMediaRequest,
  ImportTargetInfo,
  MediaItem,
  RandomResponse,
  ExportTag,
  AvailabilityFilter,
  AvailabilityJob,
  PurgeResponse,
} from './types'

const API_BASE = '/api/media'

export async function mediaRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (init.signal?.aborted) abort()
  init.signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, 10_000)
  try {
    const response = await fetch(`${API_BASE}${path}`, { ...init, signal: controller.signal })
    const data = await response.json()
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : data.detail?.message || `请求失败: ${response.status}`)
    return data as T
  } catch (error) {
    if (controller.signal.aborted && !init.signal?.aborted) throw new Error('读取超时，请检查硬盘或网络后重试')
    throw error
  } finally {
    clearTimeout(timer)
    init.signal?.removeEventListener('abort', abort)
  }
}

export async function fetchFeed(params: {
  page?: number
  page_size?: number
  media_type?: string
  folder?: string
  folder_exact?: boolean
  folder_after?: string
  folder_from?: string
  folder_before?: string
  after_path?: string
  after_id?: string
  sort?: 'created_desc' | 'file_path_asc' | 'size_desc'
  is_favorited?: boolean
  is_deleted?: boolean
  is_damaged?: boolean
  availability?: AvailabilityFilter
  filename?: string
}, signal?: AbortSignal): Promise<FeedResponse> {
  const search = new URLSearchParams()
  if (params.page) search.set('page', String(params.page))
  if (params.page_size) search.set('page_size', String(params.page_size))
  if (params.media_type) search.set('media_type', params.media_type)
  if (params.folder) search.set('folder', params.folder)
  if (params.folder_exact !== undefined) search.set('folder_exact', String(params.folder_exact))
  if (params.folder_after) search.set('folder_after', params.folder_after)
  if (params.folder_from !== undefined) search.set('folder_from', params.folder_from)
  if (params.folder_before !== undefined) search.set('folder_before', params.folder_before)
  if (params.after_path !== undefined) search.set('after_path', params.after_path)
  if (params.after_id !== undefined) search.set('after_id', params.after_id)
  if (params.sort) search.set('sort', params.sort)
  if (params.is_favorited !== undefined) search.set('is_favorited', String(params.is_favorited))
  if (params.is_deleted !== undefined) search.set('is_deleted', String(params.is_deleted))
  if (params.is_damaged !== undefined) search.set('is_damaged', String(params.is_damaged))
  if (params.availability) search.set('availability', params.availability)
  if (params.filename) search.set('filename', params.filename)

  return mediaRequest(`/feed?${search}`, { signal })
}

export async function fetchRandom(
  count: number = 50,
  excludeIds: string[] = [],
  mediaType?: string | null,
  isFavorited?: boolean | null,
  isDeleted?: boolean | null,
  isDamaged?: boolean | null,
  folder?: string,
): Promise<RandomResponse> {
  return mediaRequest('/random', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      count,
      exclude_ids: excludeIds,
      ...(mediaType && { media_type: mediaType }),
      ...(isFavorited !== undefined && isFavorited !== null && { is_favorited: isFavorited }),
      ...(isDeleted !== undefined && isDeleted !== null && { is_deleted: isDeleted }),
      ...(isDamaged !== undefined && isDamaged !== null && { is_damaged: isDamaged }),
      ...(folder !== undefined && { folder }),
    }),
  })
}

export async function fetchBrowse(rootDir?: string, subdir?: string, mediaType?: string | null, signal?: AbortSignal, page: number = 1, afterPath?: string): Promise<BrowseResponse> {
  const search = new URLSearchParams()
  if (rootDir) search.set('root_dir', rootDir)
  if (subdir) search.set('subdir', subdir)
  if (mediaType) search.set('media_type', mediaType)
  search.set('page', String(page))
  search.set('page_size', '60')
  if (afterPath) search.set('after_path', afterPath)
  return mediaRequest(`/browse?${search}`, { signal })
}

export function getStreamUrl(mediaId: string): string {
  return `${API_BASE}/stream/${mediaId}`
}

export function getThumbnailUrl(mediaId: string): string {
  return `${API_BASE}/thumbnail/${mediaId}`
}

export function getPreviewUrl(mediaId: string): string {
  return `${API_BASE}/preview/${mediaId}`
}

export async function toggleFavorite(id: string): Promise<MediaItem> {
  return mediaRequest(`/${id}/favorite`, { method: 'POST' })
}

export async function toggleDelete(id: string): Promise<MediaItem> {
  return mediaRequest(`/${id}/delete`, { method: 'POST' })
}

export async function toggleDamaged(id: string): Promise<MediaItem> {
  return mediaRequest(`/${id}/damage`, { method: 'POST' })
}

export async function purgeDeleted(): Promise<PurgeResponse> {
  const res = await fetch(`${API_BASE}/manage/purge`, { method: 'POST' })
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new Error(typeof data?.detail === 'string' ? data.detail : `清理失败: ${res.status}`)
  }
  return res.json()
}

export async function exportFavorites(targetDir: string): Promise<{ exported_count: number }> {
  const res = await fetch(`${API_BASE}/manage/export-favorites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_dir: targetDir }),
  })
  return res.json()
}

export async function exportMedia(targetDir: string, tags: ExportTag[]): Promise<{ exported_count: number }> {
  const res = await fetch(`${API_BASE}/manage/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_dir: targetDir, tags }),
  })
  return res.json()
}

export async function batchUpdate(ids: string[], action: string): Promise<{ updated_count: number }> {
  const res = await fetch(`${API_BASE}/manage/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, action }),
  })
  return res.json()
}

export async function fetchDirectories(path?: string, signal?: AbortSignal): Promise<DirectoryListResponse> {
  const search = new URLSearchParams()
  if (path) search.set('path', path)
  return mediaRequest(`/manage/directories?${search}`, { signal })
}

const postJson = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
export const fetchMediaByIds = (ids: string[], signal?: AbortSignal) => mediaRequest<MediaItem[]>('/by-ids', { ...postJson({ ids }), signal })
export const recheckMedia = (ids: string[]) => mediaRequest<MediaItem[]>('/manage/availability/probe', postJson({ ids }))
export const removeMediaRecords = (ids: string[]) => mediaRequest<{ removed_count: number }>('/manage/availability/remove-records', postJson({ ids }))
export const startAvailabilityCheck = () => mediaRequest<AvailabilityJob>('/manage/availability/check', { method: 'POST' })
export const fetchAvailabilityChecks = (signal?: AbortSignal) => mediaRequest<AvailabilityJob[]>('/manage/availability/check', { signal })
export const fetchAvailabilityCheck = (id: string, signal?: AbortSignal) => mediaRequest<AvailabilityJob>(`/manage/availability/check/${encodeURIComponent(id)}`, { signal })
export const cancelAvailabilityCheck = (id: string) => mediaRequest<AvailabilityJob>(`/manage/availability/check/${encodeURIComponent(id)}/cancel`, { method: 'POST' })

export class ImportHttpError extends Error {
  status: number
  jobId?: string
  constructor(message: string, status: number, jobId?: string) {
    super(message)
    this.status = status
    this.jobId = jobId
  }
}

async function importRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10_000)
  try {
    const res = await fetch(`${API_BASE}/manage/import${path}`, { ...init, signal: controller.signal })
    const data = await res.json()
    if (!res.ok) {
      const detail = data.detail
      throw new ImportHttpError(typeof detail === 'string' ? detail : detail?.message || `请求失败: ${res.status}`, res.status, detail?.job_id)
    }
    return data
  } finally {
    clearTimeout(timer)
  }
}

export function importMediaFolder(body: ImportMediaRequest): Promise<ImportJobProgress> {
  return importRequest('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

export function fetchImportJobs(requestId?: string): Promise<ImportJobProgress[]> {
  return importRequest(requestId ? `?request_id=${encodeURIComponent(requestId)}` : '')
}

export function cancelImport(jobId: string): Promise<ImportJobProgress> {
  return importRequest(`/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' })
}

export async function fetchImportTargetInfo(path: string): Promise<ImportTargetInfo> {
  const search = new URLSearchParams()
  search.set('path', path)
  const res = await fetch(`${API_BASE}/manage/import-target?${search}`)
  if (!res.ok) {
    let message = `导入目标检查失败: ${res.status}`
    try {
      const data = await res.json()
      message = data.detail || message
    } catch {
      message = await res.text() || message
    }
    throw new Error(message)
  }
  return res.json()
}

export function fetchImportProgress(jobId: string): Promise<ImportJobProgress> {
  return importRequest(`/${encodeURIComponent(jobId)}`)
}
