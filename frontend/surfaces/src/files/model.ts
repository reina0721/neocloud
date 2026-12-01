import type { HistoryPreferences } from './history-preferences';
import type { FileTextSource } from './text-editor';
import type { FileAccessPort } from './access';
import { pdfReaderLimitsSchema } from './pdf-contract';
import { z } from 'zod';
import { annotationLimitsSchema, annotationSummarySchema } from './annotation-values';
import type { AnnotationsPort } from './annotations';
import type { FileClipboardPort } from './clipboard';
import type { FileFilters } from './search';
import type {
  FileShare,
  ShareCreate,
  ShareExpiryPolicy,
  ShareListing,
  ShareQuery,
  ShareUpdate,
} from './sharing';
import type { VersionsPort } from './versions';
import type { transferReplacementVersionChanged } from './transfers';
import type { FilePreferenceSnapshot } from './preferences';
import type { FileSidebarPreferences } from './sidebar-preferences';
import type { BackgroundTaskListing, BackgroundTaskQuery } from './background-tasks';
import type { TrashPurgePreview, TrashPurgeSelection } from './trash-purge';
import type { TrashRetention } from './trash-retention';
import type { DirectLinkDelivery, DirectLinkPage, DirectLinkResult } from './direct-links';
import type { InventoryItem, InventoryPage, InventoryQuery } from './inventory';
import type {
  AdminShareItem,
  AdminSharePage,
  AdminShareQuery,
  AdminShareTarget,
} from './admin-shares';
import type {
  AdminTask,
  AdminTaskCleanup,
  AdminTaskList,
  AdminTaskPage,
  AdminTaskPreviewQuery,
  AdminTaskQuery,
  AdminTaskSummary,
  AdminTaskSummaryQuery,
  AdminTaskTarget,
} from './admin-tasks';
import type { WorkerNodeCatalog, WorkerNodeCheck } from './worker-nodes';
import type {
  StorageNameRuleCheck,
  StorageNameRuleInput,
  StorageNameRules,
  StorageNameRulesView,
  StoragePolicy,
  StoragePolicyInput,
  StorageUsage,
} from './storage-policy';
import type { BlobCandidatePage, BlobDetail, BlobPage, BlobQuery } from './blobs';
import type { FilesystemSettings, FilesystemSettingsInput } from './filesystem-settings';
import type { FileIconRule, FileIconRuleSet, FileIconRulesView } from './icon-rules';
import type {
  FileApplicationPolicy,
  FileApplicationSettings,
  FileApplicationView,
  WebFileApplicationItem,
  WebFilePreview,
  WebPreviewReadiness,
  WOPIDiscovery,
} from './file-applications';
import type { EpubBook, EpubEntry, EpubReadingPort } from './epub-contract';
import type { PropertyDefinitionSet, PropertyDefinitionsView } from './property-definitions';
export * from './sharing';
export type { FileViewPreferences } from './view-options';

export type FilesErrorCode =
  | 'write-locked'
  | 'filename-restricted'
  | 'archive-password'
  | 'archive-checksum'
  | 'archive-worker'
  | 'timeout'
  | 'metadata-limited'
  | 'history-full'
  | typeof transferReplacementVersionChanged
  | 'clipboard-unavailable'
  | 'unavailable'
  | 'unauthenticated'
  | 'forbidden'
  | 'missing'
  | 'conflict'
  | 'quota'
  | 'large'
  | 'busy'
  | 'unsupported'
  | 'invalid'
  | 'locked'
  | 'checksum'
  | 'expired'
  | 'canceled';
export class FilesError extends Error {
  constructor(
    public readonly code: FilesErrorCode,
    options?: ErrorOptions,
  ) {
    super(`Files: ${code}`, options);
  }
}

export const fileKindSchema = z.enum(['file', 'folder', 'shortcut']);
export const fileEntrySchema = z.object({
  id: z.string(),
  parentId: z.string(),
  kind: fileKindSchema,
  name: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  mediaType: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  trashedAt: z.string().nullable(),
  trashExpiresAt: z.string().optional(),
  contentRevision: z.number().int().positive(),
});
export type FileEntry = z.infer<typeof fileEntrySchema>;

/** isHlsPlaylist 判断文件名或标准媒体类型声明的 HLS 播放列表。 */
export function isHlsPlaylist(entry: Pick<FileEntry, 'name' | 'mediaType'>) {
  return (
    /\.m3u8$/i.test(entry.name) ||
    /^(?:application\/(?:vnd\.apple\.mpegurl|x-mpegurl)|audio\/mpegurl)(?:;|$)/i.test(
      entry.mediaType,
    )
  );
}
export const fileListingSchema = z.object({
  pdfReader: pdfReaderLimitsSchema,
  items: z.array(fileEntrySchema),
  breadcrumbs: z.array(fileEntrySchema),
  usedBytes: z.number(),
  quotaBytes: z.number().positive(),
  maxFileBytes: z.number().positive(),
  concurrentUploads: z.number().int().positive(),
  maxTextBytes: z.number().int().positive(),
  maxArchiveBytes: z.number().int().positive(),
  maxBatchEntries: z.number().int().positive(),
  maxMediaBytes: z.number().int().positive(),
  maxThumbnailBytes: z.number().int().positive(),
  maxGalleryEntries: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  page: z.number().int().nonnegative(),
  pageSize: z.number().int().nonnegative(),
  cursorPage: z.object({ previous: z.string().optional(), next: z.string().optional() }).optional(),
  defaultPageSize: z.number().int().positive(),
  maxPageSize: z.number().int().positive(),
  searchTreeEntries: z.number().int().positive(),
  maxKeywords: z.number().int().positive(),
  maxExtensions: z.number().int().positive(),
  annotationSummaries: z.array(annotationSummarySchema),
  annotationLimits: annotationLimitsSchema,
});
export type FileListing = z.infer<typeof fileListingSchema>;
export const fileDetailSchema = z.object({
  entry: fileEntrySchema,
  breadcrumbs: z.array(fileEntrySchema),
  textEditable: z.boolean().optional(),
});
export type FileQuery = Readonly<{
  parent: string;
  search: string;
  category: string;
  trash: boolean;
  sort: string;
  desc: boolean;
  filters?: FileFilters;
  foldersFirst?: boolean;
  page?: number;
  pageSize?: number;
  pagination?: 'auto' | 'numbered';
  cursor?: string;
}>;
export type UploadCandidate = Readonly<{
  id: string;
  name: string;
  sizeBytes: number;
  relativePath?: string;
}>;
export type FileShortcut =
  | 'copySelection'
  | 'cutSelection'
  | 'pasteSelection'
  | 'parentFolder'
  | 'search'
  | 'refresh'
  | 'selectAll'
  | 'clearSelection'
  | 'rename'
  | 'trash'
  | 'newFolder'
  | 'open'
  | 'openFocused'
  | 'next'
  | 'previous'
  | 'first'
  | 'last'
  | 'extendNext'
  | 'extendPrevious'
  | 'extendFirst'
  | 'extendLast';
export type FileBrowseQuery = Readonly<{
  task?: string;
  parent?: string;
  category?: string;
  trash?: string;
  search?: string;
  filter?: string;
  page?: string;
  cursor?: string;
}>;
export type FilesDestination =
  | 'files'
  | 'shares'
  | 'shared'
  | 'transfers'
  | 'downloads'
  | 'tasks'
  | 'connections'
  | 'workspace'
  | 'account';
export type FilesPort = Readonly<{
  access: FileAccessPort;
  clipboard: FileClipboardPort;
  versions: VersionsPort;
  annotations: AnnotationsPort;
  navigate(
    destination: FilesDestination,
    query?: FileBrowseQuery,
    history?: Readonly<{ fromHref: string; mode?: 'push' | 'replace' }>,
  ): void;
  destinationHref(destination: FilesDestination, query?: FileBrowseQuery): string;
  subscribeHistoryTraversal(listener: () => void): () => void;
  openFolder(parentId: string): void;
  listBackgroundTasks(
    query: BackgroundTaskQuery,
    signal: AbortSignal,
  ): Promise<BackgroundTaskListing>;
  list(query: FileQuery, signal?: AbortSignal): Promise<FileListing>;
  listInventory(query: InventoryQuery, signal: AbortSignal): Promise<InventoryPage>;
  listAdminShares(query: AdminShareQuery, signal: AbortSignal): Promise<AdminSharePage>;
  readAdminShare(id: string, signal: AbortSignal): Promise<AdminShareItem>;
  revokeAdminShares(targets: readonly AdminShareTarget[]): Promise<number>;
  listAdminTasks(query: AdminTaskQuery, signal: AbortSignal): Promise<AdminTaskList>;
  readAdminTaskSummary(
    query: AdminTaskSummaryQuery,
    signal: AbortSignal,
  ): Promise<AdminTaskSummary>;
  readAdminTask(kind: AdminTaskTarget['kind'], id: string, signal: AbortSignal): Promise<AdminTask>;
  previewAdminTaskCleanup(
    query: AdminTaskPreviewQuery,
    signal: AbortSignal,
  ): Promise<AdminTaskPage>;
  cleanAdminTasks(targets: readonly AdminTaskTarget[]): Promise<AdminTaskCleanup>;
  listWorkerNodes(signal: AbortSignal): Promise<WorkerNodeCatalog>;
  checkWorkerNode(id: string, signal: AbortSignal): Promise<WorkerNodeCheck>;
  readStoragePolicy(signal: AbortSignal): Promise<StoragePolicy>;
  saveStoragePolicy(input: StoragePolicyInput): Promise<StoragePolicy>;
  readStorageUsage(signal: AbortSignal): Promise<StorageUsage>;
  readStorageNameRules(signal: AbortSignal): Promise<StorageNameRulesView>;
  saveStorageNameRules(input: StorageNameRuleInput): Promise<StorageNameRulesView>;
  checkStorageNameRules(
    name: string,
    rules: StorageNameRules,
    signal: AbortSignal,
  ): Promise<StorageNameRuleCheck>;
  readInventory(id: string, signal: AbortSignal): Promise<InventoryItem>;
  listBlobs(query: BlobQuery, signal: AbortSignal): Promise<BlobPage>;
  readBlob(id: string, page: number, signal: AbortSignal): Promise<BlobDetail>;
  listBlobCandidates(page: number, signal: AbortSignal): Promise<BlobCandidatePage>;
  reclaimBlob(id: string): Promise<void>;
  readFilesystemSettings(signal: AbortSignal): Promise<FilesystemSettings>;
  readFileIconRules(signal: AbortSignal): Promise<FileIconRulesView>;
  saveFileIconRules(input: FileIconRuleSet): Promise<FileIconRulesView>;
  readActiveFileIcons(signal: AbortSignal): Promise<FileIconRule[]>;
  readFileApplications(signal: AbortSignal): Promise<FileApplicationView>;
  saveFileApplications(input: FileApplicationSettings): Promise<FileApplicationView>;
  readActiveFileApplications(signal: AbortSignal): Promise<FileApplicationPolicy>;
  checkWebFilePreview?(application: string, signal: AbortSignal): Promise<WebPreviewReadiness>;
  launchWebFilePreview(
    entry: FileEntry,
    application: WebFileApplicationItem,
    signal: AbortSignal,
    mode?: 'edit',
  ): Promise<WebFilePreview>;
  discoverWOPI(endpoint: string, signal: AbortSignal): Promise<WOPIDiscovery>;
  saveFilesystemSettings(input: FilesystemSettingsInput): Promise<FilesystemSettings>;
  readPropertyDefinitions(signal: AbortSignal): Promise<PropertyDefinitionsView>;
  savePropertyDefinitions(input: PropertyDefinitionSet): Promise<PropertyDefinitionsView>;
  folder(parentId: string, name: string): Promise<FileEntry>;
  update(
    id: string,
    change: { name?: string; parentId?: string; expectedRevision?: number },
  ): Promise<FileEntry>;
  trash(id: string): Promise<FileEntry>;
  loadTrashRetention(signal: AbortSignal): Promise<TrashRetention>;
  saveTrashRetention(policy: TrashRetention, signal: AbortSignal): Promise<TrashRetention>;
  previewTrashPurge(
    selection: TrashPurgeSelection,
    signal: AbortSignal,
  ): Promise<TrashPurgePreview>;
  purgeTrash(selection: TrashPurgeSelection, snapshot: string): Promise<TrashPurgePreview>;
  restore(id: string, parentId?: string): Promise<FileEntry>;
  copy(id: string, parentId: string, name: string): Promise<FileEntry>;
  createText(parentId: string, name: string, text: string): Promise<FileEntry>;
  textBytes(text: string): number;
  replaceText(id: string, expectedRevision: number, text: string): Promise<FileEntry>;
  openTextSource(entry: FileEntry, signal: AbortSignal): Promise<FileTextSource>;
  archive(ids: readonly string[]): Promise<void>;
  shares(query: ShareQuery, signal?: AbortSignal): Promise<ShareListing>;
  readShare(id: string, signal?: AbortSignal): Promise<FileShare>;
  updateShare(share: FileShare, input: ShareUpdate): Promise<FileShare>;
  setShareEnabled(share: FileShare, enabled: boolean): Promise<FileShare>;
  createShare(input: ShareCreate): Promise<FileShare>;
  readShareExpiryPolicy(signal?: AbortSignal): Promise<ShareExpiryPolicy>;
  revokeShare(id: string): Promise<FileShare>;
  issueDirectLinks(ids: readonly string[], signal: AbortSignal): Promise<DirectLinkResult[]>;
  listDirectLinks(page: number, signal: AbortSignal): Promise<DirectLinkPage>;
  revokeDirectLink(id: string, signal: AbortSignal): Promise<void>;
  directLink(token: string, delivery?: DirectLinkDelivery): string;
  copyDirectLinks(urls: readonly string[]): Promise<void>;
  shareLink(token: string): string;
  copyShareLink(token: string): Promise<void>;
  detail(id: string, signal?: AbortSignal): Promise<z.infer<typeof fileDetailSchema>>;
  chooseFiles(): Promise<readonly UploadCandidate[]>;
  chooseDirectory(): Promise<readonly UploadCandidate[]>;
  subscribeShortcuts(
    listener: (shortcut: FileShortcut) => void,
    accepted?: readonly FileShortcut[],
  ): () => void;
  focusSearch(): void;
  focusFiles(): void;
  focusEntry(id: string): void;
  observeListEnd(element: HTMLElement, onVisible: () => void): () => void;
  subscribeDrop(listener: (candidates: readonly UploadCandidate[]) => void): () => void;
  releaseCandidate(id: string): void;
  download(entry: FileEntry, signal?: AbortSignal): Promise<void>;
  preview(entry: FileEntry, signal?: AbortSignal, source?: 'file-application'): Promise<string>;
  openEpub(entry: EpubEntry, signal: AbortSignal): Promise<EpubBook>;
  epubReading?: EpubReadingPort;
  loadSidebarPreferences(): FileSidebarPreferences;
  saveSidebarPreferences(value: FileSidebarPreferences): void;
  loadPreferences(
    signal?: AbortSignal,
    source?: 'current' | 'server',
  ): Promise<FilePreferenceSnapshot>;
  savePreferences(value: FilePreferenceSnapshot): Promise<FilePreferenceSnapshot>;
  loadHistoryPreferences(signal?: AbortSignal): Promise<HistoryPreferences>;
  saveHistoryPreferences(
    value: HistoryPreferences,
    signal?: AbortSignal,
  ): Promise<HistoryPreferences>;
}>;
