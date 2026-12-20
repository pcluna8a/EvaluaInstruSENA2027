import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Download,
  ExternalLink,
  FileOutput,
  FilePlus2,
  FileSpreadsheet,
  Folder,
  FolderLock,
  FolderOpen,
  FolderPlus,
  Link2,
  Loader2,
  PlusSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  createDriveFolder,
  extractDriveFolderId,
  getDriveFolderMetadata,
  GoogleWorkspaceAuthError,
  listDriveFolders,
  listFilesInAuthorizedFolder,
  loadSavedAuthorizedFolder,
  saveAuthorizedFolder,
  type DriveAuthorizedFileItem,
  type DriveFolderItem,
} from '../services/googleSheetsService';
import {
  appendCandidateTabToExistingSpreadsheet,
  buildCandidateValidationSheetModel,
  createCandidateValidationSpreadsheet,
  exportCandidateValidationExcel,
  formatColombiaDate,
  sanitizeTabTitle,
  type CandidateSheetExportResult,
} from '../services/candidateValidationSheetService';
import { loadSpreadsheetInsumos } from '../utils/spreadsheetInsumosStorage';
import { ConfirmDialog } from './ConfirmDialog';
import type {
  CandidateProfile,
  CorroborationLogEntry,
  EvaluationResult,
  EvaluatorIdentity,
} from '../types';

interface CandidateSheetExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  candidate: CandidateProfile;
  result: EvaluationResult;
  profileText: string;
  evaluatorIdentity: EvaluatorIdentity;
  corroborationLogs: CorroborationLogEntry[];
  accessToken: string | null;
  isConnectingSheets: boolean;
  userEmail?: string | null;
  onConnectGoogleSheets: () => Promise<void>;
  onTokenExpired: () => void;
  onExportPdf: () => Promise<void>;
  isExportingPdf: boolean;
}

const GoogleGLogo: React.FC = () => (
  <svg viewBox="0 0 48 48" className="w-4 h-4 shrink-0" aria-hidden="true">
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

export const CandidateSheetExportModal: React.FC<
  CandidateSheetExportModalProps
> = ({
  isOpen,
  onClose,
  candidate,
  result,
  profileText,
  evaluatorIdentity,
  corroborationLogs,
  accessToken,
  isConnectingSheets,
  userEmail,
  onConnectGoogleSheets,
  onTokenExpired,
  onExportPdf,
  isExportingPdf,
}) => {
  const [exportDestination, setExportDestination] = useState<
    'sheets_append' | 'sheets_new'
  >('sheets_append');
  const [tabTitleInput, setTabTitleInput] = useState(() =>
    sanitizeTabTitle(candidate.name, 'Aspirante SENA')
  );
  const [newSpreadsheetTitle, setNewSpreadsheetTitle] = useState(() => {
    const need = candidate.needCode?.trim().toUpperCase() || '2027';
    return `Formato Validación HV - ${need}`;
  });
  const [appendToSummaryTab, setAppendToSummaryTab] = useState(true);

  // Privacy-first Authorized Folder state (shared with GoogleSheetsSyncPanel)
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
    'InstruSENA 2027 - Validación HV'
  );
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);

  // Spreadsheets inside authorized folder ONLY
  const [folderFiles, setFolderFiles] = useState<DriveAuthorizedFileItem[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [selectedSpreadsheetId, setSelectedSpreadsheetId] = useState('');

  // Reference template detection in Centro Normativo IndexedDB
  const [detectedInsumoName, setDetectedInsumoName] = useState<string | null>(
    null
  );

  // Action states
  const [isExportingSheet, setIsExportingSheet] = useState(false);
  const [confirmAppendOpen, setConfirmAppendOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authExpiredNotice, setAuthExpiredNotice] = useState(false);
  const [exportSuccess, setExportSuccess] =
    useState<CandidateSheetExportResult | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTabTitleInput(sanitizeTabTitle(candidate.name, 'Aspirante SENA'));
    const need = candidate.needCode?.trim().toUpperCase() || '2027';
    setNewSpreadsheetTitle(`Formato Validación HV - ${need}`);
    setAuthorizedFolder(loadSavedAuthorizedFolder(userEmail));
    setError(null);
    setExportSuccess(null);

    // Check if the user has loaded Formato Validación HV*.xlsx in Centro Normativo
    void loadSpreadsheetInsumos()
      .then((insumos) => {
        const match = insumos.find((item) =>
          /validaci[oó]n|formato.*hv|hv/i.test(item.fileName)
        );
        setDetectedInsumoName(match ? match.fileName : null);
      })
      .catch(() => {
        setDetectedInsumoName(null);
      });
  }, [isOpen, candidate.name, candidate.needCode, userEmail]);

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

  const fetchAuthorizedFiles = useCallback(async () => {
    if (!accessToken || !authorizedFolder) {
      setFolderFiles([]);
      setSelectedSpreadsheetId('');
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
      setFolderFiles(files);
      const nativeSheets = files.filter((f) => f.isNativeGoogleSheet);
      if (nativeSheets.length > 0) {
        setSelectedSpreadsheetId((prev) =>
          nativeSheets.some((f) => f.id === prev) ? prev : nativeSheets[0].id
        );
      } else {
        setSelectedSpreadsheetId('');
      }
    } catch (err) {
      handleApiError(
        err,
        'No se pudieron consultar las hojas de cálculo de la carpeta autorizada.'
      );
    } finally {
      setIsLoadingFiles(false);
    }
  }, [accessToken, authorizedFolder, handleApiError]);

  useEffect(() => {
    if (isOpen && accessToken && authorizedFolder) {
      void fetchAuthorizedFiles();
    } else {
      setFolderFiles([]);
      setSelectedSpreadsheetId('');
    }
  }, [isOpen, accessToken, authorizedFolder, fetchAuthorizedFiles]);

  const currentParentFolder =
    folderBreadcrumbs[folderBreadcrumbs.length - 1] || {
      id: 'root',
      name: 'Mi Unidad',
    };

  const fetchBrowseFolders = useCallback(async () => {
    if (!isOpen || !accessToken || !isFolderPickerOpen) return;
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
    isOpen,
    accessToken,
    isFolderPickerOpen,
    currentParentFolder.id,
    activeFolderSearch,
    handleApiError,
  ]);

  useEffect(() => {
    void fetchBrowseFolders();
  }, [fetchBrowseFolders]);

  const nativeGoogleSheets = useMemo(
    () => folderFiles.filter((f) => f.isNativeGoogleSheet),
    [folderFiles]
  );

  const excelOnlyFilesCount = useMemo(
    () => folderFiles.filter((f) => !f.isNativeGoogleSheet).length,
    [folderFiles]
  );

  const selectedSheetInfo = useMemo(
    () =>
      nativeGoogleSheets.find((s) => s.id === selectedSpreadsheetId) || null,
    [nativeGoogleSheets, selectedSpreadsheetId]
  );

  const handleAuthorizeFolder = (folder: DriveFolderItem) => {
    setAuthorizedFolder(folder);
    saveAuthorizedFolder(userEmail, folder);
    setIsFolderPickerOpen(false);
    setFolderUrlInput('');
    setError(null);
  };

  const handleAuthorizeByUrlOrId = async () => {
    if (!accessToken || !folderUrlInput.trim()) return;
    const folderId = extractDriveFolderId(folderUrlInput);
    if (!folderId) {
      setError(
        'Enlace o ID de carpeta inválido. Pega la URL de la carpeta de Google Drive.'
      );
      return;
    }
    setIsResolvingFolderUrl(true);
    setError(null);
    try {
      const folder = await getDriveFolderMetadata(accessToken, folderId);
      handleAuthorizeFolder(folder);
    } catch (err) {
      handleApiError(err, 'No se pudo validar el enlace de carpeta.');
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
      handleApiError(err, 'No se pudo crear la carpeta en Google Drive.');
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const buildSheetInput = () => ({
    candidate,
    result,
    profileText,
    evaluatorIdentity,
    corroborationLogs,
    evaluationDate: new Date(),
  });

  const handleConfirmedAppendTab = async () => {
    if (!accessToken || !selectedSpreadsheetId) return;
    setConfirmAppendOpen(false);
    setIsExportingSheet(true);
    setError(null);
    setExportSuccess(null);
    try {
      const exported = await appendCandidateTabToExistingSpreadsheet(
        accessToken,
        selectedSpreadsheetId,
        buildSheetInput(),
        {
          desiredTabTitle: tabTitleInput,
          appendToSummaryTabIfPresent: appendToSummaryTab,
        }
      );
      setExportSuccess(exported);
    } catch (err) {
      handleApiError(
        err,
        'No se pudo agregar la pestaña del aspirante en Google Sheets.'
      );
    } finally {
      setIsExportingSheet(false);
    }
  };

  const handleCreateNewSpreadsheet = async () => {
    if (!accessToken || isExportingSheet) return;
    setIsExportingSheet(true);
    setError(null);
    setExportSuccess(null);
    try {
      const exported = await createCandidateValidationSpreadsheet(
        accessToken,
        newSpreadsheetTitle,
        buildSheetInput(),
        authorizedFolder?.id,
        tabTitleInput
      );
      setExportSuccess(exported);
      if (authorizedFolder) {
        await fetchAuthorizedFiles();
        setSelectedSpreadsheetId(exported.spreadsheetId);
      }
    } catch (err) {
      handleApiError(
        err,
        'No se pudo crear la nueva Hoja de Google Sheets con la ficha del aspirante.'
      );
    } finally {
      setIsExportingSheet(false);
    }
  };

  const handleDownloadLocalExcel = () => {
    exportCandidateValidationExcel(buildSheetInput());
  };

  const previewModel = useMemo(
    () =>
      buildCandidateValidationSheetModel({
        candidate,
        result,
        profileText,
        evaluatorIdentity,
        corroborationLogs,
      }),
    [candidate, result, profileText, evaluatorIdentity, corroborationLogs]
  );

  if (!isOpen) return null;

  const cleanPreviewTab = sanitizeTabTitle(tabTitleInput || candidate.name);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-sheet-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B3447] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="export-sheet-modal-title"
              className="text-base font-bold text-slate-900 dark:text-slate-100"
            >
              Exportar Dictamen de Idoneidad 2027
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Elige si deseas descargar el Acta PDF actual o traspasar todos los
              hallazgos a Google Sheets en una pestaña nueva con el formato
              oficial SENA («VERIFICACIÓN DE REQUISITOS»).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana de exportación"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 custom-scrollbar">
          {/* Quick Alternative Bar: PDF (Current) & Local Excel (.xlsx) */}
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-[#1B3447] bg-slate-50 dark:bg-[#07131B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Exportación local inmediata (PDF actual o Excel .xlsx)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Aspirante: <strong>{candidate.name}</strong> · Concepto:{' '}
                <strong
                  className={
                    result.concept === 'CUMPLE'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-700 dark:text-red-400'
                  }
                >
                  {result.concept}
                </strong>{' '}
                · Fecha: {formatColombiaDate()}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void onExportPdf()}
                disabled={isExportingPdf}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#00324D] hover:bg-[#004569] text-white text-xs font-semibold whitespace-nowrap disabled:opacity-60 cursor-pointer"
              >
                {isExportingPdf ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <FileOutput size={14} />
                )}
                Exportar Acta PDF
              </button>
              <button
                type="button"
                onClick={handleDownloadLocalExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] text-slate-700 dark:text-slate-200 hover:border-[#39A900] text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                <Download size={14} />
                Excel (.xlsx)
              </button>
            </div>
          </div>

          {/* Google Sheets Section */}
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <FileSpreadsheet
                    size={16}
                    className="text-[#2D8600] dark:text-[#39A900] shrink-0"
                  />
                  Traspasar a Google Sheets (Pestaña nueva del aspirante)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Tabula todos los hallazgos siguiendo las secciones exactas de{' '}
                  <strong>Formato Validación HV.xlsx</strong>: 1. Perfil y
                  requisitos · 2. Requisitos académicos (pregrado, formación
                  adicional y tarjeta profesional) · 2.1 Experiencia mínima
                  requerida · 3. Protección constitucional · 4. Experiencia
                  adicional (sin repetir 2.1) · 4.1 Horas cátedra · 5.
                  Experiencia específica (sin repetir 2.1 ni 4) · 6. Experiencia
                  Instructor SENA (sin repetir 2.1) · 7. Grado de satisfacción
                  2024 · Certificaciones de competencia TIC.
                </p>
                {detectedInsumoName && (
                  <p className="text-[11px] text-[#2D8600] dark:text-[#39A900] font-medium">
                    Plantilla detectada en Centro Normativo: {detectedInsumoName}
                  </p>
                )}
              </div>
            </div>

            {!accessToken ? (
              <div className="rounded-lg border border-dashed border-slate-300 dark:border-[#24435A] bg-slate-50 dark:bg-[#07131B] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {authExpiredNotice
                      ? 'Vuelve a autorizar Google Sheets para exportar'
                      : 'Conecta con Google Sheets para crear la pestaña'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    El acceso se mantiene solo en memoria y respeta tu carpeta
                    autorizada de Drive sin mostrar hojas personales.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void onConnectGoogleSheets()}
                  disabled={isConnectingSheets}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
                >
                  {isConnectingSheets ? (
                    <Loader2 size={14} className="animate-spin text-slate-600" />
                  ) : (
                    <GoogleGLogo />
                  )}
                  <span>
                    {isConnectingSheets
                      ? 'Conectando...'
                      : 'Sign in with Google'}
                  </span>
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Authorized Drive Folder Bar */}
                <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-emerald-900 dark:text-emerald-200 font-medium inline-flex items-center gap-1.5 min-w-0">
                    <ShieldCheck
                      size={14}
                      className="text-[#2D8600] dark:text-[#39A900] shrink-0"
                    />
                    <span className="truncate">
                      {authorizedFolder
                        ? `Carpeta autorizada: ${authorizedFolder.name}`
                        : 'Sin carpeta de Drive autorizada (hojas personales ocultas)'}
                    </span>
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setIsFolderPickerOpen((prev) => !prev);
                        setFolderBreadcrumbs([{ id: 'root', name: 'Mi Unidad' }]);
                        setFolderSearchInput('');
                        setActiveFolderSearch('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#00324D] hover:bg-[#00466B] text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <FolderOpen size={12} />
                      {authorizedFolder ? 'Cambiar carpeta' : 'Elegir carpeta'}
                    </button>
                    {authorizedFolder && (
                      <button
                        type="button"
                        onClick={() => void fetchAuthorizedFiles()}
                        disabled={isLoadingFiles}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-900 dark:text-emerald-200 hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw
                          size={12}
                          className={isLoadingFiles ? 'animate-spin' : ''}
                        />
                        Actualizar
                      </button>
                    )}
                  </div>
                </div>

                {/* Privacy-Safe Folder Picker */}
                {isFolderPickerOpen && (
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-[#1B3447] bg-slate-50 dark:bg-[#07131B] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Autorizar carpeta específica de Google Drive
                      </p>
                      <button
                        type="button"
                        onClick={() => setIsFolderPickerOpen(false)}
                        className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        aria-label="Cerrar selector de carpetas"
                      >
                        <X size={14} />
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="flex-1 relative">
                        <Link2
                          size={12}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                        />
                        <input
                          type="text"
                          value={folderUrlInput}
                          onChange={(e) => setFolderUrlInput(e.target.value)}
                          placeholder="Pega enlace de carpeta de Drive o ID..."
                          className="w-full pl-7 pr-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={isResolvingFolderUrl || !folderUrlInput.trim()}
                        onClick={() => void handleAuthorizeByUrlOrId()}
                        className="px-3 py-1.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                      >
                        {isResolvingFolderUrl
                          ? 'Validando...'
                          : 'Autorizar enlace'}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#1B3447]">
                      <div className="flex flex-wrap items-center gap-1 text-xs">
                        {folderBreadcrumbs.map((crumb, idx) => (
                          <React.Fragment key={crumb.id}>
                            {idx > 0 && (
                              <ChevronRight
                                size={12}
                                className="text-slate-400"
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
                              className="hover:underline font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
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
                            className="ml-2 px-2 py-0.5 rounded bg-[#2D8600] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Usar «{currentParentFolder.name}»
                          </button>
                        )}
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          setActiveFolderSearch(folderSearchInput.trim());
                        }}
                        className="flex items-center gap-1"
                      >
                        <div className="relative">
                          <Search
                            size={11}
                            className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                          />
                          <input
                            type="text"
                            value={folderSearchInput}
                            onChange={(e) =>
                              setFolderSearchInput(e.target.value)
                            }
                            placeholder="Buscar carpeta..."
                            className="w-36 pl-6 pr-2 py-1 text-xs rounded bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <button
                          type="submit"
                          className="px-2 py-1 rounded border border-slate-300 dark:border-[#1B3447] text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          Buscar
                        </button>
                      </form>
                    </div>

                    {isLoadingFolders ? (
                      <div className="space-y-1.5 animate-pulse">
                        <div className="h-7 rounded bg-slate-200 dark:bg-[#13293A]" />
                        <div className="h-7 rounded bg-slate-200 dark:bg-[#13293A]" />
                      </div>
                    ) : (
                      <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 dark:divide-[#1B3447] rounded-lg border border-slate-200 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B]">
                        {folderList.length === 0 ? (
                          <p className="text-xs text-slate-500 p-3 text-center">
                            No hay subcarpetas en esta ubicación.
                          </p>
                        ) : (
                          folderList.map((folder) => (
                            <div
                              key={folder.id}
                              className="px-3 py-1.5 flex items-center justify-between gap-2"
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
                                className="flex items-center gap-2 min-w-0 flex-1 text-left text-xs text-slate-800 dark:text-slate-200 hover:text-[#2D8600] cursor-pointer"
                              >
                                <Folder
                                  size={13}
                                  className="text-[#00324D] dark:text-[#7DD3FC] shrink-0"
                                />
                                <span className="truncate">{folder.name}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAuthorizeFolder(folder)}
                                className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-[#07131B] border border-emerald-300 dark:border-[#39A900]/50 text-[#2D8600] dark:text-[#39A900] hover:bg-[#2D8600] hover:text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                              >
                                Autorizar
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-200 dark:border-[#1B3447]">
                      <input
                        type="text"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        placeholder="Crear carpeta dedicada SENA 2027..."
                        className="flex-1 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={isCreatingFolder || !newFolderName.trim()}
                        onClick={() => void handleCreateAndAuthorizeFolder()}
                        className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#39A900] whitespace-nowrap cursor-pointer"
                      >
                        <FolderPlus size={13} />
                        Crear y autorizar
                      </button>
                    </div>
                  </div>
                )}

                {error && (
                  <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-300 flex items-start gap-2">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                {exportSuccess && (
                  <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="font-semibold flex items-center gap-1.5">
                        <CheckCircle2 size={15} className="shrink-0" />
                        Pestaña «{exportSuccess.tabTitle}» creada correctamente
                      </p>
                      <p className="text-[11px] opacity-90">
                        Documento: {exportSuccess.spreadsheetTitle}
                        {exportSuccess.summaryAppended
                          ? ' · Resumen registrado en CRITERIOS OBJETIVOS (RESUMEN).'
                          : '.'}
                      </p>
                    </div>
                    <a
                      href={exportSuccess.tabUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      Abrir pestaña en Google Sheets
                      <ExternalLink size={13} />
                    </a>
                  </div>
                )}

                {/* Segmented Destination Switcher */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 rounded-lg bg-slate-100 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447]">
                  <button
                    type="button"
                    onClick={() => setExportDestination('sheets_append')}
                    className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      exportDestination === 'sheets_append'
                        ? 'bg-white dark:bg-[#0C1E2B] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <PlusSquare size={14} />
                    Agregar pestaña a Sheet existente
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportDestination('sheets_new')}
                    className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      exportDestination === 'sheets_new'
                        ? 'bg-white dark:bg-[#0C1E2B] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <FilePlus2 size={14} />
                    Crear nueva Google Sheet 2027
                  </button>
                </div>

                {/* Candidate Tab Name */}
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Nombre de la pestaña nueva del aspirante
                  </label>
                  <input
                    type="text"
                    value={tabTitleInput}
                    onChange={(e) => setTabTitleInput(e.target.value)}
                    placeholder="Ej. Yenifer andrea Lara Mosquera"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Si ya existe una pestaña con ese nombre, se creará
                    automáticamente como «{cleanPreviewTab} (2)» sin sobrescribir
                    la anterior.
                  </p>
                </div>

                {exportDestination === 'sheets_append' ? (
                  <div className="space-y-3">
                    {!authorizedFolder ? (
                      <div className="p-4 rounded-lg border border-dashed border-slate-300 dark:border-[#24435A] bg-slate-50 dark:bg-[#07131B] flex items-start gap-2.5 text-xs">
                        <FolderLock
                          size={16}
                          className="text-[#2D8600] dark:text-[#39A900] shrink-0 mt-0.5"
                        />
                        <div className="space-y-1">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            Autoriza primero tu carpeta de Google Drive
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            Pulsa <strong>Elegir carpeta</strong> arriba para
                            ver exclusivamente las hojas de Google Sheets que tú
                            autorices, o cambia a{' '}
                            <strong>Crear nueva Google Sheet 2027</strong>.
                          </p>
                        </div>
                      </div>
                    ) : isLoadingFiles ? (
                      <div className="h-10 rounded-lg bg-slate-100 dark:bg-[#07131B] animate-pulse" />
                    ) : nativeGoogleSheets.length === 0 ? (
                      <div className="p-3.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
                        <p className="font-semibold">
                          No hay hojas nativas de Google Sheets en «
                          {authorizedFolder.name}»
                        </p>
                        <p className="text-[11px] leading-relaxed">
                          {excelOnlyFilesCount > 0
                            ? `Se detectaron ${excelOnlyFilesCount} archivo(s) Excel (.xls/.xlsx) en la carpeta. Para agregar pestañas directamente desde Google Sheets, abre tu Excel en Drive y selecciona Archivo → Guardar como Hoja de cálculo de Google, o usa la pestaña "Crear nueva Google Sheet 2027" aquí arriba.`
                            : 'Puedes crear una nueva Google Sheet con la estructura exacta SENA 2027 cambiando a la opción "Crear nueva Google Sheet 2027" (se guardará automáticamente en esta carpeta).'}
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Hoja de Google Sheets destino en «
                            {authorizedFolder.name}» ({nativeGoogleSheets.length}
                            )
                          </label>
                          <select
                            value={selectedSpreadsheetId}
                            onChange={(e) =>
                              setSelectedSpreadsheetId(e.target.value)
                            }
                            className="w-full px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                          >
                            {nativeGoogleSheets.map((sheet) => (
                              <option key={sheet.id} value={sheet.id}>
                                {sheet.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={appendToSummaryTab}
                            onChange={(e) =>
                              setAppendToSummaryTab(e.target.checked)
                            }
                            className="mt-0.5 rounded border-slate-300 text-[#2D8600] focus:ring-[#39A900]"
                          />
                          <span>
                            Anexar también una fila resumen en{' '}
                            <strong>CRITERIOS OBJETIVOS (RESUMEN)</strong> si
                            esa pestaña existe en el documento.
                          </span>
                        </label>

                        <button
                          type="button"
                          disabled={
                            isExportingSheet ||
                            !selectedSpreadsheetId ||
                            !cleanPreviewTab
                          }
                          onClick={() => setConfirmAppendOpen(true)}
                          className="w-full py-2.5 px-4 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                          {isExportingSheet ? (
                            <Loader2 size={15} className="animate-spin" />
                          ) : (
                            <PlusSquare size={15} />
                          )}
                          {isExportingSheet
                            ? 'Creando pestaña formateada en Google Sheets...'
                            : `Agregar pestaña «${cleanPreviewTab}» a Google Sheets`}
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Nombre de la nueva Hoja de Google Sheets
                      </label>
                      <input
                        type="text"
                        value={newSpreadsheetTitle}
                        onChange={(e) => setNewSpreadsheetTitle(e.target.value)}
                        placeholder="Formato Validación HV - 2027"
                        className="w-full px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                      />
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Incluye la pestaña{' '}
                        <strong>CRITERIOS OBJETIVOS (RESUMEN)</strong> y la
                        pestaña formateada{' '}
                        <strong>«{cleanPreviewTab}»</strong>
                        {authorizedFolder
                          ? `, guardada dentro de «${authorizedFolder.name}».`
                          : ' en tu Google Drive.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={isExportingSheet || !cleanPreviewTab}
                      onClick={() => void handleCreateNewSpreadsheet()}
                      className="w-full py-2.5 px-4 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {isExportingSheet ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        <FilePlus2 size={15} />
                      )}
                      {isExportingSheet
                        ? 'Construyendo Hoja de Google Sheets...'
                        : `Crear Google Sheet con pestaña «${cleanPreviewTab}»`}
                    </button>
                  </div>
                )}

                {/* Concise Tabulated Sections Transfer Summary */}
                <div className="pt-3 border-t border-slate-200 dark:border-[#1B3447] space-y-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <p className="font-semibold text-slate-700 dark:text-slate-300">
                    Distribución tabulada sin repetición ({previewModel.values.length} filas en pestaña «{cleanPreviewTab}»):
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      2. Académicos: {result.educationAnalysis?.length || 0}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      2.1 Mínima: {previewModel.allocation.sec21MinimumRequired.length}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      4. Adicional: {previewModel.allocation.sec4AdditionalArea.length}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      4.1 Cátedra: {previewModel.allocation.sec41DocenteHorasCatedra.length}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      5. Específica: {previewModel.allocation.sec5SpecificSkills.length}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      6. SENA adic.: {previewModel.allocation.sec6InstructorSena.length}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Cert. TIC: {previewModel.competencyCertsCount}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mandatory Confirmation Dialog before modifying an existing Google Sheet */}
      <ConfirmDialog
        isOpen={confirmAppendOpen}
        title="Confirmar nueva pestaña en Google Sheets"
        description={`Se agregará una pestaña nueva llamada "${cleanPreviewTab}" con la ficha oficial "VERIFICACIÓN DE REQUISITOS" dentro de la hoja "${selectedSheetInfo?.name || 'seleccionada'}". Las pestañas existentes no se sobrescribirán.${appendToSummaryTab ? ' Además, si existe la pestaña CRITERIOS OBJETIVOS (RESUMEN), se anexará una nueva fila al final.' : ''}`}
        confirmLabel="Sí, agregar pestaña"
        cancelLabel="Cancelar"
        variant="primary"
        onConfirm={() => void handleConfirmedAppendTab()}
        onCancel={() => setConfirmAppendOpen(false)}
      />
    </div>
  );
};
