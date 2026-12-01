'use client';
/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  createElement,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import type { ConnectionsPort } from './connections';
import type { DownloadsPort } from './downloads';
import type { FileEntry, FilesError, FilesPort, PublicFilesPort } from './model';
import type { NavigationPort } from './navigation';
import type { FileDocumentProps } from './pdf-contract';
import type { ArchivesPort } from './archives';
import type { TransfersPort } from './transfers';
import type { ReaderPersistence, ReaderDraftHandle } from './reader-persistence';
import type { ReaderDraftStatus } from './reader-draft-autosave';
export { loadFileAnnotationMessages, loadPublicFileMessages } from './messages';
export type {
  ReaderPersistence,
  ReaderBookmark,
  ReaderDraft,
  ReaderDraftHandle,
} from './reader-persistence';
export { useReaderDraftAutosave } from './reader-draft-autosave';
export type { ReaderDraftStatus } from './reader-draft-autosave';

export type ImageCopyDestination = Readonly<{ id: string; path: string }>;
export type ImageCopyDestinationProps = Readonly<{
  initialParentId: string;
  onSelect: (destination: ImageCopyDestination) => void;
  onClose: () => void;
}>;
export type ImageEditingAccess = Readonly<{
  entry: FileEntry;
  openOnMount?: boolean;
  draft?: ReaderDraftHandle;
  workspace?: Readonly<{
    visible: boolean;
    minimize: () => void;
    close: () => void;
    interceptClose: (request: () => void) => () => void;
    onDraftState: (status: ReaderDraftStatus) => void;
  }>;
  destinationPicker: ComponentType<ImageCopyDestinationProps>;
  onVersionPublished: (entry: FileEntry, signal: AbortSignal) => Promise<void>;
}>;

export type VideoPlaybackHandoff = Readonly<{
  position: number;
  volume: number;
  muted: boolean;
  playing: boolean;
  subtitle?: string;
  quality?: number;
}>;

export type FileMediaProps = Readonly<{
  entry: Pick<FileEntry, 'id' | 'name' | 'mediaType' | 'sizeBytes' | 'contentRevision'>;
  mode: 'preview' | 'thumbnail' | 'inline';
  alt?: string;
  maxBytes: number;
  version?: number;
  presentation?: 'quick';
  resumeVideo?: VideoPlaybackHandoff;
  registerVideoHandoff?: (capture: (() => VideoPlaybackHandoff | undefined) | undefined) => void;
  onReady?: () => void;
  onFailure?: (error: FilesError) => void;
  /** 仅在当前本人文件通过视频应用打开 M3U8 时提供。 */
  videoPlaylist?: Readonly<{ download: () => void }>;
  playback?: Readonly<{
    presentation: 'reader' | 'mini' | 'parked';
    position?: number;
    onPosition?: (seconds: number) => void;
  }>;
  /** 只由本人当前文件预览提供。 */
  imageEditing?: ImageEditingAccess;
  labels?: Readonly<{ loading: string; unsupported: string; tooLarge: string; retry: string }>;
}>;
const DocumentContext = createContext<ComponentType<FileDocumentProps> | null>(null);
const AccountToolsContext = createContext<ComponentType | null>(null);
const MediaContext = createContext<ComponentType<FileMediaProps> | null>(null);
type FileMusic = Readonly<{
  play: (entry: FileEntry, maxBytes: number) => void;
  restore: (entry: FileEntry, maxBytes: number, position: number) => void;
  active?: { fileId: string; position: number };
  render: (props: FileMusicDockProps) => ReactNode;
}>;
export type FileMediaDockProps = Readonly<{
  label: string;
  expandLabel: string;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  backCard?: ReactNode;
  children: (collapse: () => void) => ReactNode;
}>;
const MediaDockContext = createContext<ComponentType<FileMediaDockProps> | null>(null);
export type FileMusicDockProps = Readonly<{
  open: boolean;
  activate: () => void;
  collapse: () => void;
}>;
const MusicContext = createContext<FileMusic | undefined>(undefined);
const ReaderPersistenceContext = createContext<ReaderPersistence | undefined>(undefined);
type MarkdownImageUpload = (
  parentId: string,
  signal: AbortSignal,
) => Promise<FileEntry | undefined>;
const MarkdownImageContext = createContext<MarkdownImageUpload | undefined>(undefined);
const DrawioEndpointContext = createContext('');

const Context = createContext<FilesPort | null>(null);
const ArchivesContext = createContext<ArchivesPort | null>(null);
const TransfersContext = createContext<TransfersPort | null>(null);
const DownloadsContext = createContext<DownloadsPort | null>(null);
const ConnectionsContext = createContext<ConnectionsPort | null>(null);
const NavigationContext = createContext<NavigationPort | null>(null);
export function FilesProvider({
  port,
  archives,
  children,
  media: Media,
  pdfReader: Document,
  accountTools: AccountTools,
  music,
  mediaDock: MediaDock,
  readerPersistence,
  uploadMarkdownImage,
  drawioEndpoint,
  transfers,
  downloads,
  connections,
  navigation,
}: Readonly<{
  port: FilesPort;
  archives: ArchivesPort;
  transfers: TransfersPort;
  downloads: DownloadsPort;
  connections: ConnectionsPort;
  navigation: NavigationPort;
  children: ReactNode;
  media: ComponentType<FileMediaProps>;
  pdfReader: ComponentType<FileDocumentProps>;
  accountTools: ComponentType;
  music?: FileMusic;
  mediaDock?: ComponentType<FileMediaDockProps>;
  readerPersistence?: ReaderPersistence;
  uploadMarkdownImage?: MarkdownImageUpload;
  drawioEndpoint: string;
}>) {
  return (
    <Context value={port}>
      <TransfersContext value={transfers}>
        <ConnectionsContext value={connections}>
          <NavigationContext value={navigation}>
            <DownloadsContext value={downloads}>
              <MediaContext value={Media}>
                <AccountToolsContext value={AccountTools}>
                  <ArchivesContext value={archives}>
                    <DocumentContext value={Document}>
                      <MusicContext value={music}>
                        <MarkdownImageContext value={uploadMarkdownImage}>
                          <DrawioEndpointContext value={drawioEndpoint}>
                            <ReaderPersistenceContext value={readerPersistence}>
                              <MediaDockContext value={MediaDock ?? null}>
                                {children}
                              </MediaDockContext>
                            </ReaderPersistenceContext>
                          </DrawioEndpointContext>
                        </MarkdownImageContext>
                      </MusicContext>
                    </DocumentContext>
                  </ArchivesContext>
                </AccountToolsContext>
              </MediaContext>
            </DownloadsContext>
          </NavigationContext>
        </ConnectionsContext>
      </TransfersContext>
    </Context>
  );
}

export function useFileNavigation() {
  const port = useContext(NavigationContext);
  if (!port) throw new Error('File navigation runtime is required');
  return port;
}

export function useArchives() {
  const port = useContext(ArchivesContext);
  if (!port) throw new Error('File archive runtime is required');
  return port;
}

export function useConnections() {
  const port = useContext(ConnectionsContext);
  if (!port) throw new Error('File connections runtime is required');
  return port;
}

export function useDownloads() {
  const port = useContext(DownloadsContext);
  if (!port) throw new Error('Offline downloads runtime is required');
  return port;
}

export function useTransfers() {
  const port = useContext(TransfersContext);
  if (!port) throw new Error('Transfer runtime is required');
  return port;
}
export function useTransferSnapshot() {
  const port = useTransfers();
  return useSyncExternalStore(port.subscribe, port.getSnapshot, port.getSnapshot);
}
/** FileMedia 通过稳定组件入口使用Host注入的renderer，避免调用方在render期间创建组件。 */
export function FileMedia(props: FileMediaProps) {
  const renderer = useContext(MediaContext);
  if (!renderer) throw new Error('File media renderer is required');
  return createElement(renderer, props);
}
export function useFiles(): FilesPort {
  const port = useContext(Context);
  if (!port) throw new Error('Files runtime is required');
  return port;
}

export function useDrawioEndpoint() {
  return useContext(DrawioEndpointContext);
}

const PublicContext = createContext<PublicFilesPort | null>(null);
export function PublicFilesProvider({
  port,
  children,
  media: Media,
  switchAccount,
}: Readonly<{
  port: PublicFilesPort;
  children: ReactNode;
  media: ComponentType<FileMediaProps>;
  switchAccount?: PublicFilesPort['switchAccount'];
}>) {
  const value = useMemo(
    () => (switchAccount ? { ...port, switchAccount } : port),
    [port, switchAccount],
  );
  return (
    <PublicContext value={value}>
      <MediaContext value={Media}>{children}</MediaContext>
    </PublicContext>
  );
}
export function usePublicFiles(): PublicFilesPort {
  const port = useContext(PublicContext);
  if (!port) throw new Error('Public files runtime is required');
  return port;
}

export function FileAccountTools() {
  const renderer = useContext(AccountToolsContext);
  if (!renderer) throw new Error('File account tools renderer is required');
  return createElement(renderer);
}

export function usePlayFileAudio() {
  return useContext(MusicContext)?.play;
}

export function useFileMusic() {
  return useContext(MusicContext);
}

export function FileMediaDock(props: FileMediaDockProps) {
  const renderer = useContext(MediaDockContext);
  return renderer ? createElement(renderer, props) : null;
}

export function useReaderPersistence() {
  return useContext(ReaderPersistenceContext);
}

export function useMarkdownImageUpload() {
  return useContext(MarkdownImageContext);
}

/** FileDocument 使用Host显式注入的文档renderer。 */
export function FileDocument(props: FileDocumentProps) {
  const renderer = useContext(DocumentContext);
  if (!renderer) throw new Error('File PDF renderer is required');
  return createElement(renderer, props);
}
