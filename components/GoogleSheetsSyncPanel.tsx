import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Download,
  ExternalLink,
  FilePlus2,
  FileSpreadsheet,
  Folder,
  FolderLock,
  FolderOpen,
  FolderPlus,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  createCommitteeSpreadsheet,
  createDriveFolder,
  extractDriveFolderId,
  getDriveFolderMetadata,
  getSpreadsheetMetadata,
  GoogleWorkspaceAuthError,
  listDriveFolders,
  listFilesInAuthorizedFolder,
  loadSavedAuthorizedFolder,
  parseCandidatesFromSheetValues,
  readExcelFileFromDrive,
  readSheetValues,
  saveAuthorizedFolder,
  syncCommitteeToExistingSheet,
  type DriveAuthorizedFileItem,
  type DriveFolderItem,
  type SpreadsheetMetadataResult,
} from '../services/googleSheetsService';
import { ConfirmDialog } from './ConfirmDialog';
import type {
  CommitteeCandidateRecord,
  CorroborationLogEntry,
} from '../types';

interface GoogleSheetsSyncPanelProps {
  accessToken: string | null;
  isConnecting: boolean;
  userEmail?: string | null;
  records: CommitteeCandidateRecord[];
  corroborationLogs: CorroborationLogEntry[];
  onConnectGoogleSheets: () => Promise<void>;
  onTokenExpired: () => void;
  onImportCandidatesFromSheet: (records: CommitteeCandidateRecord[]) => void;
  onClose?: () => void;
}

const GoogleGLogo: React.FC = () => (
  <svg
    viewBox="0 0 48 48"
    className="w-4 h-4 shrink-0"
    aria-hidden="true"
  >
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

export const GoogleSheetsSyncPanel: React.FC<GoogleSheetsSyncPanelProps> = ({
  accessToken,
  isConnecting,
  userEmail,
  records,
  corroborationLogs,
  onConnectGoogleSheets,
  onTokenExpired,
  onImportCandidatesFromSheet,
  onClose,
}) => {
  // Privacy-first Authorized Folder State
  const [authorizedFolder, setAuthorizedFolder] =
    useState<DriveFolderItem | null>(() => loadSavedAuthorizedFolder(userEmail));
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState(false);
  const [folderBreadcrumbs, setFolderBreadcrumbs] = useState<
    Array<{ id: string; name: string }>
  >([{ id: 'root', name: 'Mi Unidad' }]);
  const [folderList, setFolderList] = useState<DriveFolderItem[]>([]);
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);
  const [folderSearchInput, setFolderSearchInput] = useState('');
  const [activeFolderSearch, setActiveFolderSearch] = useState('');
  const [folderUrlInput, setFolderUrlInput] = useState('');
  const [isResolvingFolderUrl, setIsResolvingFolderUrl] = useState(false);
  const [newFolderName, setNewFolderName] = useState(
    'InstruSENA 2027 - Preselección'
  );
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);

  // Scoped files inside authorized folder ONLY
  const [spreadsheets, setSpreadsheets] = useState<DriveAuthorizedFileItem[]>(
    []
  );
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [selectedSpreadsheetId, setSelectedSpreadsheetId] = useState('');
  const [metadata, setMetadata] = useState<SpreadsheetMetadataResult | null>(
    null
  );
  const [excelSheetsCache, setExcelSheetsCache] = useState<
    Record<string, string[][]> | null
  >(null);
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [selectedTab, setSelectedTab] = useState('');
  const [previewRows, setPreviewRows] = useState<string[][]>([]);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);

  const [newSheetTitle, setNewSheetTitle] = useState(
    () =>
      `Matriz Preselección SENA 2027 (${new Date().toISOString().slice(0, 10)})`
  );
  const [isCreating, setIsCreating] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  const [confirmOverwriteOpen, setConfirmOverwriteOpen] = useState(false);
  const [confirmImportOpen, setConfirmImportOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [authExpiredNotice, setAuthExpiredNotice] = useState(false);
  const [successNotice, setSuccessNotice] = useState<{
    message: string;
    url?: string;
  } | null>(null);

  // Reload saved authorized folder when user email changes
  useEffect(() => {
    setAuthorizedFolder(loadSavedAuthorizedFolder(userEmail));
  }, [userEmail]);

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof GoogleWorkspaceAuthError) {
        setAuthExpiredNotice(true);
        setError(err.message);
        onTokenExpired();
        return;
      }
      setError(err instanceof Error ? err.message : fallback);
    },
    [onTokenExpired]
  );

  // Strict folder-scoped file listing — NEVER lists Drive globally
  const fetchAuthorizedFolderFiles = useCallback(async () => {
    if (!accessToken || !authorizedFolder) {
      setSpreadsheets([]);
      setSelectedSpreadsheetId('');
      setMetadata(null);
      setExcelSheetsCache(null);
      setSelectedTab('');
      setPreviewRows([]);
      return;
    }

    setIsLoadingFiles(true);
    setError(null);
    setAuthExpiredNotice(false);
    try {
      const files = await listFilesInAuthorizedFolder(
        accessToken,
        authorizedFolder.id
      );
      setSpreadsheets(files);
      if (files.length > 0) {
        setSelectedSpreadsheetId((prev) =>
          files.some((f) => f.id === prev) ? prev : files[0].id
        );
      } else {
        setSelectedSpreadsheetId('');
        setMetadata(null);
        setExcelSheetsCache(null);
        setSelectedTab('');
        setPreviewRows([]);
      }
    } catch (err) {
      handleApiError(
        err,
        'No se pudieron listar los archivos dentro de la carpeta autorizada.'
      );
    } finally {
      setIsLoadingFiles(false);
    }
  }, [accessToken, authorizedFolder, handleApiError]);

  useEffect(() => {
    if (accessToken && authorizedFolder) {
      void fetchAuthorizedFolderFiles();
    } else {
      setSpreadsheets([]);
      setSelectedSpreadsheetId('');
      setMetadata(null);
      setExcelSheetsCache(null);
      setSelectedTab('');
      setPreviewRows([]);
    }
  }, [accessToken, authorizedFolder, fetchAuthorizedFolderFiles]);

  // Folder-only browser query (lists folders ONLY, never personal files)
  const currentParentFolder =
    folderBreadcrumbs[folderBreadcrumbs.length - 1] || {
      id: 'root',
      name: 'Mi Unidad',
    };

  const fetchBrowseFolders = useCallback(async () => {
    if (!accessToken || !isFolderPickerOpen) return;
    setIsLoadingFolders(true);
    setError(null);
    try {
      const folders = await listDriveFolders(
        accessToken,
        currentParentFolder.id,
        activeFolderSearch
      );
      setFolderList(folders);
    } catch (err) {
      handleApiError(
        err,
        'No se pudieron consultar las carpetas de Google Drive.'
      );
    } finally {
      setIsLoadingFolders(false);
    }
  }, [
    accessToken,
    isFolderPickerOpen,
    currentParentFolder.id,
    activeFolderSearch,
    handleApiError,
  ]);

  useEffect(() => {
    void fetchBrowseFolders();
  }, [fetchBrowseFolders]);

  const handleAuthorizeFolder = (folder: DriveFolderItem) => {
    setAuthorizedFolder(folder);
    saveAuthorizedFolder(userEmail, folder);
    setIsFolderPickerOpen(false);
    setFolderUrlInput('');
    setSuccessNotice({
      message: `Carpeta "${folder.name}" autorizada. Solo se mostrarán hojas de cálculo ubicadas dentro de esta carpeta.`,
      url: folder.webViewLink,
    });
  };

  const handleRevokeFolder = () => {
    setAuthorizedFolder(null);
    saveAuthorizedFolder(userEmail, null);
    setSpreadsheets([]);
    setSelectedSpreadsheetId('');
    setMetadata(null);
    setExcelSheetsCache(null);
    setSelectedTab('');
    setPreviewRows([]);
    setSuccessNotice({
      message:
        'Carpeta desautorizada. Ningún archivo de tu Drive se muestra en este módulo hasta que elijas una nueva carpeta.',
    });
  };

  const handleAuthorizeByUrlOrId = async () => {
    if (!accessToken || !folderUrlInput.trim()) return;
    const folderId = extractDriveFolderId(folderUrlInput);
    if (!folderId) {
      setError(
        'Enlace o ID de carpeta inválido. Pega la URL completa de la carpeta de Google Drive (ej. https://drive.google.com/drive/folders/...).'
      );
      return;
    }
    setIsResolvingFolderUrl(true);
    setError(null);
    try {
      const folder = await getDriveFolderMetadata(accessToken, folderId);
      handleAuthorizeFolder(folder);
    } catch (err) {
      handleApiError(
        err,
        'No se pudo validar la carpeta con el enlace proporcionado.'
      );
    } finally {
      setIsResolvingFolderUrl(false);
    }
  };

  const handleCreateAndAuthorizeFolder = async () => {
    if (!accessToken || isCreatingFolder) return;
    setIsCreatingFolder(true);
    setError(null);
    try {
      const created = await createDriveFolder(
        accessToken,
        newFolderName,
        currentParentFolder.id
      );
      handleAuthorizeFolder(created);
    } catch (err) {
      handleApiError(
        err,
        'No se pudo crear la carpeta dedicada en Google Drive.'
      );
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const selectedSheetInfo = useMemo(
    () => spreadsheets.find((s) => s.id === selectedSpreadsheetId) || null,
    [spreadsheets, selectedSpreadsheetId]
  );

  // Load metadata (native Google Sheet via Sheets API, or .xls/.xlsx via Drive binary download)
  useEffect(() => {
    if (!accessToken || !selectedSpreadsheetId || !selectedSheetInfo) {
      setMetadata(null);
      setExcelSheetsCache(null);
      setSelectedTab('');
      setPreviewRows([]);
      return;
    }
    let cancelled = false;
    const loadMeta = async () => {
      setIsLoadingMeta(true);
      setError(null);
      setExcelSheetsCache(null);
      try {
        if (selectedSheetInfo.isNativeGoogleSheet) {
          const meta = await getSpreadsheetMetadata(
            accessToken,
            selectedSpreadsheetId
          );
          if (cancelled) return;
          setMetadata(meta);
          setSelectedTab(meta.sheets[0]?.title || '');
        } else {
          const parsedExcel = await readExcelFileFromDrive(
            accessToken,
            selectedSheetInfo.id,
            selectedSheetInfo.name,
            selectedSheetInfo.webViewLink
          );
          if (cancelled) return;
          setMetadata(parsedExcel.metadata);
          setExcelSheetsCache(parsedExcel.sheetsData);
          setSelectedTab(parsedExcel.metadata.sheets[0]?.title || '');
        }
      } catch (err) {
        if (!cancelled) {
          handleApiError(
            err,
            'No se pudieron consultar las pestañas del archivo seleccionado.'
          );
        }
      } finally {
        if (!cancelled) setIsLoadingMeta(false);
      }
    };
    void loadMeta();
    return () => {
      cancelled = true;
    };
  }, [accessToken, selectedSpreadsheetId, selectedSheetInfo, handleApiError]);

  const loadPreview = useCallback(async () => {
    if (!accessToken || !selectedSpreadsheetId || !selectedTab || !selectedSheetInfo) {
      setPreviewRows([]);
      return;
    }
    if (!selectedSheetInfo.isNativeGoogleSheet) {
      setPreviewRows(excelSheetsCache?.[selectedTab] || []);
      return;
    }

    setIsLoadingPreview(true);
    setError(null);
    try {
      const result = await readSheetValues(
        accessToken,
        selectedSpreadsheetId,
        selectedTab
      );
      setPreviewRows(result.values);
    } catch (err) {
      handleApiError(
        err,
        'No se pudo leer el contenido de la pestaña seleccionada.'
      );
    } finally {
      setIsLoadingPreview(false);
    }
  }, [
    accessToken,
    selectedSpreadsheetId,
    selectedTab,
    selectedSheetInfo,
    excelSheetsCache,
    handleApiError,
  ]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const parsedImportCandidates = useMemo(
    () => parseCandidatesFromSheetValues(previewRows),
    [previewRows]
  );

  const handleCreateNewMatrix = async () => {
    if (!accessToken || isCreating) return;
    setIsCreating(true);
    setError(null);
    setSuccessNotice(null);
    try {
      const created = await createCommitteeSpreadsheet(
        accessToken,
        newSheetTitle,
        records,
        corroborationLogs,
        authorizedFolder?.id
      );
      setSuccessNotice({
        message: authorizedFolder
          ? `Hoja "${created.title}" creada dentro de la carpeta autorizada "${authorizedFolder.name}" con ${records.length} aspirante(s) y ${corroborationLogs.length} registro(s) de bitácora.`
          : `Hoja "${created.title}" creada en tu Google Drive con ${records.length} aspirante(s) y ${corroborationLogs.length} registro(s) de bitácora.`,
        url: created.spreadsheetUrl,
      });
      if (authorizedFolder) {
        await fetchAuthorizedFolderFiles();
        setSelectedSpreadsheetId(created.spreadsheetId);
      }
    } catch (err) {
      handleApiError(
        err,
        'No se pudo crear la nueva hoja de cálculo en Google Sheets.'
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleConfirmedOverwriteSync = async () => {
    if (
      !accessToken ||
      !selectedSpreadsheetId ||
      !selectedTab ||
      !selectedSheetInfo?.isNativeGoogleSheet
    ) {
      return;
    }
    setConfirmOverwriteOpen(false);
    setIsSyncing(true);
    setError(null);
    setSuccessNotice(null);
    try {
      const res = await syncCommitteeToExistingSheet(
        accessToken,
        selectedSpreadsheetId,
        selectedTab,
        records
      );
      setSuccessNotice({
        message: `Se sincronizaron ${res.updatedRows} filas (${records.length} aspirantes + encabezados) en la pestaña "${selectedTab}" de "${metadata?.title || selectedSheetInfo?.name}".`,
        url: metadata?.spreadsheetUrl || selectedSheetInfo?.webViewLink,
      });
      await loadPreview();
    } catch (err) {
      handleApiError(
        err,
        'No se pudo actualizar la pestaña seleccionada en Google Sheets.'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleConfirmedImport = () => {
    setConfirmImportOpen(false);
    if (parsedImportCandidates.length === 0) return;
    onImportCandidatesFromSheet(parsedImportCandidates);
    setSuccessNotice({
      message: `Se importaron ${parsedImportCandidates.length} aspirante(s) desde "${metadata?.title || selectedSheetInfo?.name}" (${selectedTab}) al Tablero de Preselección.`,
    });
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <FileSpreadsheet
            size={20}
            className="text-[#2D8600] dark:text-[#39A900] mt-0.5 shrink-0"
          />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Conexión directa con Google Sheets y Google Drive (Acceso por Carpeta Autorizada)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
              Por privacidad, esta aplicación nunca muestra hojas personales de tu Drive. Elige una carpeta específica para ver exclusivamente los archivos que tú autorices.
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de Google Sheets"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {!accessToken ? (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-[#24435A] bg-slate-50 dark:bg-[#07131B] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {authExpiredNotice
                ? 'Vuelve a autorizar Google Sheets para continuar'
                : 'Autoriza el acceso a Google Sheets y elige tu carpeta de trabajo'}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
              Al iniciar sesión con Google concederás permiso temporal en memoria (sin almacenar tokens en el navegador). Ningún archivo de tu Drive se listará hasta que selecciones explícitamente una carpeta autorizada.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onConnectGoogleSheets()}
            disabled={isConnecting}
            className="inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 shadow-xs text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {isConnecting ? (
              <Loader2 size={15} className="animate-spin text-slate-600" />
            ) : (
              <GoogleGLogo />
            )}
            <span>
              {isConnecting ? 'Conectando...' : 'Sign in with Google'}
            </span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Active Session Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/60">
            <span className="text-emerald-900 dark:text-emerald-200 font-medium inline-flex items-center gap-1.5">
              <CheckCircle2
                size={14}
                className="text-[#2D8600] dark:text-[#39A900]"
              />
              Conectado a Google Sheets{userEmail ? ` (${userEmail})` : ''}
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-[11px]">
                <ShieldCheck size={13} />
                {authorizedFolder
                  ? `Carpeta autorizada: ${authorizedFolder.name}`
                  : 'Sin carpeta autorizada (archivos ocultos)'}
              </span>
            </span>
            {authorizedFolder && (
              <button
                type="button"
                onClick={() => void fetchAuthorizedFolderFiles()}
                disabled={isLoadingFiles}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-900 dark:text-emerald-200 hover:underline disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  size={12}
                  className={isLoadingFiles ? 'animate-spin' : ''}
                />
                Actualizar carpeta
              </button>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <AlertTriangle size={14} className="shrink-0" />
                {error}
              </span>
              <button
                type="button"
                onClick={() => void onConnectGoogleSheets()}
                className="text-[11px] font-semibold underline cursor-pointer"
              >
                Reintentar conexión
              </button>
            </div>
          )}

          {successNotice && (
            <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 size={14} className="shrink-0" />
                {successNotice.message}
              </span>
              {successNotice.url && (
                <a
                  href={successNotice.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold underline whitespace-nowrap"
                >
                  Abrir en Drive
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          )}

          {/* 1. Create New Matrix Row */}
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                1. Exportar tablero actual a una nueva hoja en Google Sheets
              </p>
              {authorizedFolder && (
                <span className="text-[11px] text-[#2D8600] dark:text-[#39A900]">
                  Se guardará en «{authorizedFolder.name}»
                </span>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newSheetTitle}
                onChange={(e) => setNewSheetTitle(e.target.value)}
                placeholder="Nombre de la nueva hoja de cálculo..."
                className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
              />
              <button
                type="button"
                disabled={isCreating}
                onClick={() => void handleCreateNewMatrix()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isCreating ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <FilePlus2 size={14} />
                )}
                Crear en Google Sheets ({records.length})
              </button>
            </div>
          </div>

          {/* 2. Privacy-Scoped Folder Selector & Authorized Files Browser */}
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                2. Leer, importar o sincronizar desde tu carpeta autorizada de Drive
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsFolderPickerOpen((prev) => !prev);
                    setFolderBreadcrumbs([{ id: 'root', name: 'Mi Unidad' }]);
                    setFolderSearchInput('');
                    setActiveFolderSearch('');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00324D] hover:bg-[#00466B] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  <FolderOpen size={13} />
                  {authorizedFolder
                    ? 'Cambiar carpeta autorizada'
                    : 'Elegir carpeta de mi Drive'}
                </button>
                {authorizedFolder && (
                  <button
                    type="button"
                    onClick={handleRevokeFolder}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:border-red-300 text-xs font-medium whitespace-nowrap cursor-pointer"
                  >
                    <X size={13} />
                    Quitar carpeta
                  </button>
                )}
              </div>
            </div>

            {/* Inline Privacy-Safe Folder Picker (shows ONLY folders, never personal files) */}
            {isFolderPickerOpen && (
              <div className="p-3.5 rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-[#1B3447]">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Seleccionar carpeta autorizada de Google Drive
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Aquí solo se listan nombres de carpetas para que elijas cuál autorizar. Ningún archivo personal es visible.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsFolderPickerOpen(false)}
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    aria-label="Cerrar selector de carpetas"
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* Option A: Paste Drive Folder URL or ID */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="flex-1 relative">
                    <Link2
                      size={13}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={folderUrlInput}
                      onChange={(e) => setFolderUrlInput(e.target.value)}
                      placeholder="Pega enlace de carpeta de Drive (https://drive.google.com/drive/folders/...) o ID"
                      className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={isResolvingFolderUrl || !folderUrlInput.trim()}
                    onClick={() => void handleAuthorizeByUrlOrId()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isResolvingFolderUrl ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <ShieldCheck size={13} />
                    )}
                    Autorizar por enlace
                  </button>
                </div>

                {/* Option B: Browse Drive Folders + Search */}
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#1B3447]">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    {/* Breadcrumbs */}
                    <div className="flex flex-wrap items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
                      {folderBreadcrumbs.map((crumb, idx) => (
                        <React.Fragment key={crumb.id}>
                          {idx > 0 && (
                            <ChevronRight
                              size={12}
                              className="text-slate-400 shrink-0"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setFolderBreadcrumbs((prev) =>
                                prev.slice(0, idx + 1)
                              );
                              setActiveFolderSearch('');
                              setFolderSearchInput('');
                            }}
                            className={`hover:underline cursor-pointer ${
                              idx === folderBreadcrumbs.length - 1
                                ? 'font-semibold text-slate-900 dark:text-slate-100'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {crumb.name}
                          </button>
                        </React.Fragment>
                      ))}
                      {currentParentFolder.id !== 'root' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleAuthorizeFolder({
                              id: currentParentFolder.id,
                              name: currentParentFolder.name,
                              webViewLink: `https://drive.google.com/drive/folders/${currentParentFolder.id}`,
                            })
                          }
                          className="ml-2 px-2.5 py-0.5 rounded-md bg-[#2D8600] hover:bg-[#39A900] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Autorizar «{currentParentFolder.name}»
                        </button>
                      )}
                    </div>

                    {/* Search folders by name */}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        setActiveFolderSearch(folderSearchInput.trim());
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <div className="relative">
                        <Search
                          size={12}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                        />
                        <input
                          type="text"
                          value={folderSearchInput}
                          onChange={(e) => setFolderSearchInput(e.target.value)}
                          placeholder="Buscar carpeta..."
                          className="w-44 pl-7 pr-2 py-1 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                        />
                      </div>
                      <button
                        type="submit"
                        className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-[#1B3447] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#39A900] cursor-pointer"
                      >
                        Buscar
                      </button>
                      {activeFolderSearch && (
                        <button
                          type="button"
                          onClick={() => {
                            setFolderSearchInput('');
                            setActiveFolderSearch('');
                          }}
                          className="text-[11px] text-slate-500 hover:underline cursor-pointer"
                        >
                          Limpiar
                        </button>
                      )}
                    </form>
                  </div>

                  {/* Folder List */}
                  {isLoadingFolders ? (
                    <div className="space-y-1.5 py-2 animate-pulse">
                      <div className="h-8 rounded-lg bg-slate-100 dark:bg-[#07131B]" />
                      <div className="h-8 rounded-lg bg-slate-100 dark:bg-[#07131B]" />
                      <div className="h-8 rounded-lg bg-slate-100 dark:bg-[#07131B]" />
                    </div>
                  ) : folderList.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
                      {activeFolderSearch
                        ? `No se encontraron carpetas que coincidan con "${activeFolderSearch}".`
                        : 'Esta ubicación no contiene subcarpetas. Puedes autorizar la carpeta actual o crear una carpeta dedicada abajo.'}
                    </p>
                  ) : (
                    <div className="max-h-52 overflow-y-auto divide-y divide-slate-200 dark:divide-[#1B3447] rounded-lg border border-slate-200 dark:border-[#1B3447]">
                      {folderList.map((folder) => (
                        <div
                          key={folder.id}
                          className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-[#102636]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setFolderBreadcrumbs((prev) => [
                                ...prev,
                                { id: folder.id, name: folder.name },
                              ]);
                              setActiveFolderSearch('');
                              setFolderSearchInput('');
                            }}
                            className="flex items-center gap-2 min-w-0 flex-1 text-left text-xs text-slate-800 dark:text-slate-200 hover:text-[#2D8600] dark:hover:text-[#39A900] cursor-pointer"
                            title="Abrir subcarpetas"
                          >
                            <Folder
                              size={14}
                              className="text-[#00324D] dark:text-[#7DD3FC] shrink-0"
                            />
                            <span className="truncate font-medium">
                              {folder.name}
                            </span>
                            <ChevronRight
                              size={12}
                              className="text-slate-400 shrink-0"
                            />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleAuthorizeFolder(folder)}
                            className="px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-[#07131B] border border-emerald-300 dark:border-[#39A900]/50 text-[#2D8600] dark:text-[#39A900] hover:bg-[#2D8600] hover:text-white text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                          >
                            Autorizar esta carpeta
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Option C: Create Dedicated Folder Inside Current Location */}
                  <div className="pt-2 border-t border-slate-200 dark:border-[#1B3447] flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="Nombre para nueva carpeta dedicada SENA 2027..."
                      className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                    />
                    <button
                      type="button"
                      disabled={isCreatingFolder || !newFolderName.trim()}
                      onClick={() => void handleCreateAndAuthorizeFolder()}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#1B3447] bg-slate-50 dark:bg-[#07131B] text-slate-700 dark:text-slate-200 hover:border-[#39A900] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isCreatingFolder ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <FolderPlus size={13} />
                      )}
                      Crear y autorizar en «{currentParentFolder.name}»
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Privacy Gate when NO folder is authorized yet */}
            {!authorizedFolder ? (
              <div className="p-4 rounded-lg border border-dashed border-slate-300 dark:border-[#24435A] bg-white dark:bg-[#0C1E2B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <FolderLock
                    size={18}
                    className="text-[#2D8600] dark:text-[#39A900] shrink-0 mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Privacidad protegida: tus hojas personales de Drive están ocultas
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      Pulsa <strong>Elegir carpeta de mi Drive</strong> arriba (o pega el enlace de una carpeta específica) para autorizar exclusivamente la carpeta del proceso SENA 2027. Solo se listarán los archivos de cálculo ubicados dentro de esa carpeta.
                    </p>
                  </div>
                </div>
              </div>
            ) : isLoadingFiles ? (
              <div className="space-y-2 animate-pulse">
                <div className="h-9 rounded-lg bg-slate-200 dark:bg-[#13293A]" />
                <div className="h-20 rounded-lg bg-slate-200 dark:bg-[#13293A]" />
              </div>
            ) : spreadsheets.length === 0 ? (
              <div className="p-4 rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                <p className="font-semibold text-slate-800 dark:text-slate-200">
                  La carpeta autorizada «{authorizedFolder.name}» no contiene hojas de cálculo todavía.
                </p>
                <p className="text-[11px] leading-relaxed">
                  Mueve tus archivos autorizados (Google Sheets, .xls o .xlsx) a esa carpeta en Drive y pulsa <strong>Actualizar carpeta</strong>, o crea una nueva Matriz 2027 en el paso 1 (se guardará automáticamente dentro de «{authorizedFolder.name}»).
                </p>
                {authorizedFolder.webViewLink && (
                  <a
                    href={authorizedFolder.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#00324D] dark:text-[#7DD3FC] hover:underline pt-1"
                  >
                    Abrir carpeta «{authorizedFolder.name}» en Google Drive
                    <ExternalLink size={11} />
                  </a>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-7 min-w-0">
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Archivo autorizado en «{authorizedFolder.name}» ({spreadsheets.length})
                    </label>
                    <select
                      value={selectedSpreadsheetId}
                      onChange={(e) => setSelectedSpreadsheetId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                    >
                      {spreadsheets.map((sheet) => (
                        <option key={sheet.id} value={sheet.id}>
                          {sheet.name}
                          {sheet.isNativeGoogleSheet ? '' : ' [Excel .xls/.xlsx]'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-5 min-w-0">
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Pestaña del documento
                    </label>
                    <select
                      value={selectedTab}
                      disabled={isLoadingMeta || !metadata?.sheets.length}
                      onChange={(e) => setSelectedTab(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900] disabled:opacity-60"
                    >
                      {metadata?.sheets.map((tab) => (
                        <option key={tab.sheetId} value={tab.title}>
                          {tab.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Actions on Selected File */}
                <div className="flex flex-wrap items-center gap-2">
                  {selectedSheetInfo?.isNativeGoogleSheet ? (
                    <button
                      type="button"
                      disabled={isSyncing || !selectedTab}
                      onClick={() => setConfirmOverwriteOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00324D] hover:bg-[#00466B] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {isSyncing ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Upload size={13} />
                      )}
                      Sincronizar Matriz a esta pestaña ({records.length})
                    </button>
                  ) : (
                    <span className="text-[11px] text-amber-700 dark:text-amber-300">
                      Archivo Excel (.xls/.xlsx) en modo solo lectura/importación (para escritura directa usa una hoja de Google Sheets)
                    </span>
                  )}

                  <button
                    type="button"
                    disabled={
                      isLoadingPreview || parsedImportCandidates.length === 0
                    }
                    onClick={() => setConfirmImportOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] text-slate-700 dark:text-slate-200 hover:border-[#39A900] disabled:opacity-50 text-xs font-semibold cursor-pointer"
                  >
                    <Download size={13} />
                    Importar filas al Tablero ({parsedImportCandidates.length})
                  </button>

                  {(metadata?.spreadsheetUrl ||
                    selectedSheetInfo?.webViewLink) && (
                    <a
                      href={
                        metadata?.spreadsheetUrl ||
                        selectedSheetInfo?.webViewLink
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#00324D] dark:text-[#7DD3FC] hover:underline"
                    >
                      Abrir en Drive
                      <ExternalLink size={12} />
                    </a>
                  )}
                </div>

                {/* Live Preview Table of Real Rows */}
                {isLoadingMeta || isLoadingPreview ? (
                  <div className="h-24 rounded-lg bg-slate-200 dark:bg-[#13293A] animate-pulse" />
                ) : previewRows.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    La pestaña "{selectedTab}" está actualmente vacía.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B]">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-100 dark:bg-[#07131B] text-slate-600 dark:text-slate-300">
                        <tr>
                          {previewRows[0].slice(0, 7).map((header, idx) => (
                            <th
                              key={idx}
                              className="px-2.5 py-1.5 font-semibold whitespace-nowrap"
                            >
                              {header || `Col ${idx + 1}`}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447] text-slate-700 dark:text-slate-200">
                        {previewRows.slice(1, 6).map((row, rIdx) => (
                          <tr key={rIdx}>
                            {previewRows[0].slice(0, 7).map((_, cIdx) => (
                              <td
                                key={cIdx}
                                className="px-2.5 py-1.5 max-w-[180px] truncate"
                              >
                                {row[cIdx] || '—'}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="px-2.5 py-1.5 text-[10px] text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-[#1B3447]">
                      Mostrando hasta 5 filas de vista previa · Total leído en "{selectedTab}":{' '}
                      <span className="font-mono tabular-nums">
                        {Math.max(0, previewRows.length - 1)}
                      </span>{' '}
                      fila(s) de datos.
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Dialog before Overwriting an Existing Google Sheet */}
      <ConfirmDialog
        isOpen={confirmOverwriteOpen}
        title={`¿Actualizar "${selectedTab}" en Google Sheets?`}
        description={`Se reemplazarán los datos del rango A1:U500 en la pestaña "${selectedTab}" del archivo "${metadata?.title || selectedSheetInfo?.name || 'seleccionado'}" con ${records.length + 1} fila(s) (encabezados y ${records.length} aspirantes ordenados por Circular 216). ¿Deseas continuar?`}
        confirmLabel="Confirmar y sincronizar"
        cancelLabel="Cancelar"
        variant="primary"
        onConfirm={() => void handleConfirmedOverwriteSync()}
        onCancel={() => setConfirmOverwriteOpen(false)}
      />

      {/* Explicit Confirmation Dialog before Importing Rows into Committee Board */}
      <ConfirmDialog
        isOpen={confirmImportOpen}
        title={`¿Importar ${parsedImportCandidates.length} aspirante(s) desde "${metadata?.title || selectedSheetInfo?.name || 'Drive'}"?`}
        description={`Se combinarán ${parsedImportCandidates.length} fila(s) detectadas en la pestaña "${selectedTab}" dentro del Tablero de Preselección sin borrar los registros actuales.`}
        confirmLabel="Confirmar importación"
        cancelLabel="Cancelar"
        variant="primary"
        onConfirm={handleConfirmedImport}
        onCancel={() => setConfirmImportOpen(false)}
      />
    </div>
  );
};
