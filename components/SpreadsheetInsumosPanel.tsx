import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileSearch,
  FileSpreadsheet,
  FileUp,
  Filter,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteSpreadsheetInsumo,
  filterSheetRows,
  INSUMO_CATEGORY_LABELS,
  loadSpreadsheetInsumos,
  parseSpreadsheetFile,
  saveSpreadsheetInsumo,
  updateSpreadsheetInsumoCategory,
  type InsumoSpreadsheetCategory,
  type SpreadsheetInsumoRecord,
} from '../utils/spreadsheetInsumosStorage';
import { ConfirmDialog } from './ConfirmDialog';

interface SpreadsheetInsumosPanelProps {
  onSendToAnalyzer?: (file: File) => void;
}

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatDateShort = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-CO', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const SpreadsheetInsumosPanel: React.FC<SpreadsheetInsumosPanelProps> = ({
  onSendToAnalyzer,
}) => {
  const [insumos, setInsumos] = useState<SpreadsheetInsumoRecord[]>([]);
  const [isHydrating, setIsHydrating] = useState(true);
  const [isParsing, setIsParsing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  const [selectedInsumoId, setSelectedInsumoId] = useState<string | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  // Filter & table state
  const [searchQuery, setSearchQuery] = useState('');
  const [columnFilters, setColumnFilters] = useState<Record<number, string>>({});
  const [pageSize, setPageSize] = useState<number>(25);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [inspectedRow, setInspectedRow] = useState<{
    originalRowIndex: number;
    cells: string[];
  } | null>(null);
  const [copiedCellKey, setCopiedCellKey] = useState<string | null>(null);

  // Confirm delete dialog
  const [pendingDelete, setPendingDelete] =
    useState<SpreadsheetInsumoRecord | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    loadSpreadsheetInsumos()
      .then((loaded) => {
        if (!active) return;
        setInsumos(loaded);
        if (loaded.length > 0) {
          setSelectedInsumoId(loaded[0].id);
        }
      })
      .finally(() => {
        if (active) setIsHydrating(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeInsumo = useMemo(
    () => insumos.find((item) => item.id === selectedInsumoId) || insumos[0] || null,
    [insumos, selectedInsumoId]
  );

  const activeSheet = useMemo(() => {
    if (!activeInsumo || activeInsumo.sheets.length === 0) return null;
    return activeInsumo.sheets[activeSheetIdx] || activeInsumo.sheets[0];
  }, [activeInsumo, activeSheetIdx]);

  const resetTableControls = () => {
    setSearchQuery('');
    setColumnFilters({});
    setCurrentPage(1);
    setInspectedRow(null);
  };

  const handleSelectInsumo = (id: string) => {
    setSelectedInsumoId(id);
    setActiveSheetIdx(0);
    resetTableControls();
  };

  const handleSelectSheet = (idx: number) => {
    setActiveSheetIdx(idx);
    resetTableControls();
  };

  const handleProcessFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setUploadError(null);
    setUploadNotice(null);
    setIsParsing(true);

    const parsedRecords: SpreadsheetInsumoRecord[] = [];
    const errors: string[] = [];

    for (const file of files) {
      try {
        const record = await parseSpreadsheetFile(file);
        await saveSpreadsheetInsumo(record);
        parsedRecords.push(record);
      } catch (err: any) {
        errors.push(err?.message || `No se pudo leer "${file.name}".`);
      }
    }

    if (parsedRecords.length > 0) {
      setInsumos((prev) => {
        // Replace if exact same filename was already loaded, otherwise prepend
        const incomingNames = new Set(
          parsedRecords.map((r) => r.fileName.toLowerCase())
        );
        const kept = prev.filter(
          (item) => !incomingNames.has(item.fileName.toLowerCase())
        );
        return [...parsedRecords, ...kept];
      });
      setSelectedInsumoId(parsedRecords[0].id);
      setActiveSheetIdx(0);
      resetTableControls();
      setUploadNotice(
        parsedRecords.length === 1
          ? `Se cargó "${parsedRecords[0].fileName}" (${parsedRecords[0].sheets.length} hoja${parsedRecords[0].sheets.length === 1 ? '' : 's'}, ${parsedRecords[0].totalRows.toLocaleString('es-CO')} filas) y quedó guardado en tu navegador.`
          : `Se cargaron ${parsedRecords.length} hojas de cálculo y quedaron guardadas localmente en tu navegador para consulta inmediata.`
      );
    }

    if (errors.length > 0) {
      setUploadError(errors.join(' '));
    }

    setIsParsing(false);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleProcessFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleProcessFiles(e.dataTransfer.files);
    }
  };

  const handleCategoryChange = async (
    id: string,
    newCategory: InsumoSpreadsheetCategory
  ) => {
    setInsumos((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, category: newCategory } : item
      )
    );
    await updateSpreadsheetInsumoCategory(id, newCategory);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const targetId = pendingDelete.id;
    setPendingDelete(null);
    await deleteSpreadsheetInsumo(targetId);
    setInsumos((prev) => {
      const next = prev.filter((item) => item.id !== targetId);
      if (selectedInsumoId === targetId) {
        setSelectedInsumoId(next[0]?.id || null);
        setActiveSheetIdx(0);
        resetTableControls();
      }
      return next;
    });
  };

  const handleSendActiveToAnalyzer = () => {
    if (!activeInsumo || !onSendToAnalyzer) return;
    if (activeInsumo.rawFileBlob) {
      const mime =
        activeInsumo.extension === '.xls'
          ? 'application/vnd.ms-excel'
          : activeInsumo.extension === '.csv'
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const reconstructedFile = new File(
        [activeInsumo.rawFileBlob],
        activeInsumo.fileName,
        { type: mime }
      );
      onSendToAnalyzer(reconstructedFile);
    }
  };

  const filteredRows = useMemo(() => {
    if (!activeSheet) return [];
    return filterSheetRows(activeSheet, searchQuery, columnFilters);
  }, [activeSheet, searchQuery, columnFilters]);

  const activeFilterCount = useMemo(() => {
    const colCount = Object.values(columnFilters).filter(Boolean).length;
    return colCount + (searchQuery.trim() ? 1 : 0);
  }, [columnFilters, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  const visibleRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  // Dynamic status breakdown over filtered rows if statusSummary exists
  const filteredStatusCounts = useMemo(() => {
    if (!activeSheet?.statusSummary) return null;
    const colIdx = activeSheet.headers.indexOf(activeSheet.statusSummary.columnName);
    if (colIdx === -1) return null;

    const counts = new Map<string, number>();
    for (const r of filteredRows) {
      const val = (r.cells[colIdx] || '').trim();
      if (!val) continue;
      counts.set(val, (counts.get(val) || 0) + 1);
    }

    const sorted = Array.from(counts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    return {
      columnName: activeSheet.statusSummary.columnName,
      items: sorted,
    };
  }, [activeSheet, filteredRows]);

  const numericColSet = useMemo(
    () => new Set(activeSheet?.numericColumnIndices || []),
    [activeSheet]
  );

  const handleCopyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedCellKey(key);
      window.setTimeout(() => {
        setCopiedCellKey((curr) => (curr === key ? null : curr));
      }, 1600);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <section
      className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-5"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragging(false);
        }
      }}
      onDrop={handleDrop}
    >
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#1B3447]">
        <div>
          <p className="text-xs font-mono text-[#2D8600] dark:text-[#39A900]">
            Insumos de Consulta Visual · Excel clásico (.xls), moderno (.xlsx) y .csv · Guardado local automático
          </p>
          <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <FileSpreadsheet size={17} className="text-[#39A900]" />
            Insumos en Hoja de Cálculo (.xls / .xlsx) para el Evaluador
          </h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
            Carga simultáneamente tus archivos de Matrices de Necesidades / Perfiles 2027 y la Base Consolidada de Validación HV o Preselección. Se procesan localmente en tu navegador para consulta rápida con filtros y resumen sin alterar tus actas.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start md:self-auto">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            accept=".xls,.xlsx,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={handleInputChange}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isParsing}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isParsing ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <FileUp size={15} />
            )}
            {insumos.length > 0 ? 'Cargar más .xls / .xlsx' : 'Cargar archivos .xls / .xlsx'}
          </button>
        </div>
      </div>

      {/* Feedback banners */}
      {uploadError && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle size={15} className="shrink-0 mt-0.5" />
            <span>{uploadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            aria-label="Cerrar alerta"
            className="text-red-500 hover:text-red-700 cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {uploadNotice && (
        <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-[#07131B] border border-emerald-200 dark:border-[#39A900]/40 text-xs text-slate-800 dark:text-slate-200 flex items-center justify-between gap-3">
          <span>{uploadNotice}</span>
          <button
            type="button"
            onClick={() => setUploadNotice(null)}
            aria-label="Cerrar aviso"
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Initial Hydration Skeleton */}
      {isHydrating && (
        <div className="space-y-3 py-2">
          <div className="h-9 w-2/3 bg-slate-100 dark:bg-[#07131B] rounded-lg animate-pulse" />
          <div className="h-36 w-full bg-slate-100 dark:bg-[#07131B] rounded-lg animate-pulse" />
        </div>
      )}

      {/* Empty State */}
      {!isHydrating && insumos.length === 0 && !isParsing && (
        <div
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex flex-col items-center justify-center py-10 px-6 border-2 border-dashed rounded-xl cursor-pointer transition-colors text-center ${
            isDragging
              ? 'border-[#39A900] bg-[#39A900]/10'
              : 'border-slate-300 dark:border-[#24435A] hover:border-[#39A900] hover:bg-[#39A900]/5'
          }`}
        >
          <FileSpreadsheet
            size={32}
            className="text-[#00324D] dark:text-[#39A900] mb-3"
          />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Arrastra aquí tus 3 archivos .xls (o pulsa para seleccionarlos juntos)
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-xl leading-relaxed">
            Compatible con Excel 97–2003 (.xls), Excel moderno (.xlsx) y .csv. Al cargarlos podrás alternar entre cada libro y sus pestañas, ver el resumen de registros y filtrar por código de necesidad, cédula, nombre, estado o nivel formativo.
          </p>
        </div>
      )}

      {/* Parsing Skeleton */}
      {isParsing && (
        <div className="py-8 flex flex-col items-center justify-center text-center space-y-2.5 border border-slate-200 dark:border-[#1B3447] rounded-xl bg-slate-50 dark:bg-[#07131B]">
          <Loader2 className="w-6 h-6 text-[#39A900] animate-spin" />
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Leyendo hojas, encabezados y columnas filtrables en tu navegador...
          </p>
        </div>
      )}

      {/* Populated Workbook Viewer */}
      {!isHydrating && !isParsing && activeInsumo && activeSheet && (
        <div className="space-y-5">
          {/* Drag hint overlay notice when dragging over populated view */}
          {isDragging && (
            <div className="p-3 rounded-lg border-2 border-dashed border-[#39A900] bg-[#39A900]/10 text-center text-xs font-semibold text-[#2D8600] dark:text-[#39A900]">
              Suelta los archivos .xls / .xlsx para agregarlos a tus insumos de consulta
            </div>
          )}

          {/* Loaded Files Selector Strip */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Insumos cargados ({insumos.length}) · Selecciona un archivo para inspeccionar
              </span>
              <span className="font-mono tabular-nums">
                Total combinado:{' '}
                {insumos
                  .reduce((acc, item) => acc + item.totalRows, 0)
                  .toLocaleString('es-CO')}{' '}
                filas
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {insumos.map((item) => {
                const isSelected = item.id === activeInsumo.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border transition-colors p-3.5 flex flex-col justify-between gap-2.5 ${
                      isSelected
                        ? 'bg-[#39A900]/5 dark:bg-[#39A900]/10 border-[#39A900]'
                        : 'bg-slate-50 dark:bg-[#07131B] border-slate-200 dark:border-[#1B3447] hover:border-slate-300 dark:hover:border-[#2B4E68]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectInsumo(item.id)}
                      className="text-left space-y-1 cursor-pointer focus:outline-none"
                    >
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.fileName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {item.extension.toUpperCase()} · {formatBytes(item.fileSize)} ·{' '}
                        {item.sheets.length} hoja{item.sheets.length === 1 ? '' : 's'} ·{' '}
                        {item.totalRows.toLocaleString('es-CO')} filas
                      </p>
                    </button>

                    <div className="pt-2 border-t border-slate-200/80 dark:border-[#1B3447] flex items-center justify-between gap-2">
                      <select
                        aria-label={`Categoría de ${item.fileName}`}
                        value={item.category}
                        onChange={(e) =>
                          void handleCategoryChange(
                            item.id,
                            e.target.value as InsumoSpreadsheetCategory
                          )
                        }
                        className="min-w-0 flex-1 text-[11px] bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-md px-2 py-1 text-slate-700 dark:text-slate-300 focus:outline-none focus:border-[#39A900]"
                      >
                        {Object.entries(INSUMO_CATEGORY_LABELS).map(([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => setPendingDelete(item)}
                        aria-label={`Eliminar ${item.fileName}`}
                        title="Eliminar insumo"
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Active Workbook Toolbar: Sheet Tabs + Secondary Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-[#1B3447]">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
              {activeInsumo.sheets.map((sheet, idx) => {
                const isSheetActive = idx === activeSheetIdx;
                return (
                  <button
                    key={`${sheet.name}-${idx}`}
                    type="button"
                    onClick={() => handleSelectSheet(idx)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isSheetActive
                        ? 'bg-[#00324D] dark:bg-[#39A900] text-white'
                        : 'bg-slate-100 dark:bg-[#07131B] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-[#1B3447]'
                    }`}
                  >
                    {sheet.name}{' '}
                    <span className="font-mono tabular-nums opacity-80">
                      ({sheet.rows.length.toLocaleString('es-CO')})
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 shrink-0">
              <span className="font-mono tabular-nums whitespace-nowrap">
                Cargado: {formatDateShort(activeInsumo.uploadedAt)}
              </span>
              {onSendToAnalyzer && activeInsumo.rawFileBlob && (
                <button
                  type="button"
                  onClick={handleSendActiveToAnalyzer}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#1B3447] bg-slate-50 dark:bg-[#07131B] text-[#00324D] dark:text-[#7DD3FC] hover:border-[#39A900] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileSearch size={13} />
                  Consultar en Analizador IA
                </button>
              )}
            </div>
          </div>

          {/* Executive Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447]">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Filas en hoja activa
              </p>
              <p className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {activeSheet.rows.length.toLocaleString('es-CO')}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447]">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Coincidencias visibles
              </p>
              <p className="mt-1 text-base font-bold font-mono tabular-nums text-[#2D8600] dark:text-[#39A900]">
                {filteredRows.length.toLocaleString('es-CO')}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447]">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Columnas detectadas
              </p>
              <p className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {activeSheet.headers.length}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447]">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Tipo de insumo
              </p>
              <p className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {INSUMO_CATEGORY_LABELS[activeInsumo.category]}
              </p>
            </div>
          </div>

          {/* Automatic Breakdown by Primary Status / Category Column */}
          {filteredStatusCounts && filteredStatusCounts.items.length > 0 && (
            <div className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Resumen por «{filteredStatusCounts.columnName}»:
              </span>
              {filteredStatusCounts.items.map((entry, idx) => (
                <span
                  key={`${entry.label}-${idx}`}
                  className="text-slate-600 dark:text-slate-300"
                >
                  {entry.label}:{' '}
                  <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {entry.count.toLocaleString('es-CO')}
                  </strong>
                </span>
              ))}
            </div>
          )}

          {/* Search & Dynamic Column Filters */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
            <div className="lg:col-span-5 relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Buscar por cédula, nombre, código de necesidad, perfil o estado..."
                className="w-full pl-9 pr-8 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCurrentPage(1);
                  }}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="lg:col-span-7 flex flex-wrap items-center gap-2">
              {activeSheet.filterableColumns.length > 0 && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  <Filter size={13} />
                  Filtros:
                </span>
              )}

              {activeSheet.filterableColumns.map((col) => (
                <select
                  key={col.columnIndex}
                  aria-label={`Filtrar por ${col.columnName}`}
                  value={columnFilters[col.columnIndex] || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setColumnFilters((prev) => ({
                      ...prev,
                      [col.columnIndex]: val,
                    }));
                    setCurrentPage(1);
                  }}
                  className="max-w-[200px] px-2.5 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#39A900]"
                >
                  <option value="">{col.columnName}: Todos</option>
                  {col.distinctValues.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              ))}

              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={resetTableControls}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw size={13} />
                  Limpiar ({activeFilterCount})
                </button>
              )}
            </div>
          </div>

          {/* Data Grid */}
          {activeSheet.headers.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-[#1B3447] rounded-xl bg-slate-50 dark:bg-[#07131B]">
              Esta hoja no contiene filas con datos visibles. Selecciona otra pestaña del archivo.
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-3 border border-slate-200 dark:border-[#1B3447] rounded-xl bg-slate-50 dark:bg-[#07131B]">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Ninguna fila coincide con la búsqueda o filtros activos en «{activeSheet.name}».
              </p>
              <button
                type="button"
                onClick={resetTableControls}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#00324D] dark:bg-[#39A900] text-white cursor-pointer"
              >
                <RotateCcw size={13} />
                Restablecer filtros
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden">
                <div className="max-h-[440px] overflow-auto custom-scrollbar">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447]">
                      <tr>
                        <th className="py-2.5 px-3 font-mono font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap w-12">
                          #
                        </th>
                        {activeSheet.headers.map((header, hIdx) => (
                          <th
                            key={`${header}-${hIdx}`}
                            className={`py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap max-w-[260px] truncate ${
                              numericColSet.has(hIdx) ? 'text-right' : 'text-left'
                            }`}
                            title={header}
                          >
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                      {visibleRows.map((row) => {
                        const isInspected =
                          inspectedRow?.originalRowIndex === row.originalRowIndex;
                        return (
                          <tr
                            key={row.originalRowIndex}
                            onClick={() =>
                              setInspectedRow(isInspected ? null : row)
                            }
                            className={`cursor-pointer transition-colors ${
                              isInspected
                                ? 'bg-[#39A900]/10 dark:bg-[#39A900]/15'
                                : 'hover:bg-slate-50 dark:hover:bg-[#102636]'
                            }`}
                          >
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                              {row.originalRowIndex + 1}
                            </td>
                            {activeSheet.headers.map((_, cIdx) => {
                              const cellVal = row.cells[cIdx] || '';
                              const isNumeric = numericColSet.has(cIdx);
                              return (
                                <td
                                  key={cIdx}
                                  className={`py-2 px-3 max-w-[280px] truncate text-slate-800 dark:text-slate-200 ${
                                    isNumeric
                                      ? 'text-right font-mono tabular-nums'
                                      : 'text-left'
                                  }`}
                                  title={cellVal}
                                >
                                  {cellVal || (
                                    <span className="text-slate-300 dark:text-slate-600">
                                      —
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Pagination Footer */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums">
                    Mostrando {(safePage - 1) * pageSize + 1}–
                    {Math.min(safePage * pageSize, filteredRows.length)} de{' '}
                    {filteredRows.length.toLocaleString('es-CO')} filas
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Pulsa cualquier fila para ver el detalle completo</span>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <select
                    aria-label="Filas por página"
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="px-2 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] text-slate-700 dark:text-slate-300"
                  >
                    <option value={25}>25 / pág.</option>
                    <option value={50}>50 / pág.</option>
                    <option value={100}>100 / pág.</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={safePage <= 1}
                    aria-label="Página anterior"
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-[#1B3447] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                  </button>

                  <span className="font-mono tabular-nums px-1.5 text-slate-700 dark:text-slate-200">
                    {safePage} / {totalPages}
                  </span>

                  <button
                    type="button"
                    onClick={() =>
                      setCurrentPage((p) => Math.min(totalPages, p + 1))
                    }
                    disabled={safePage >= totalPages}
                    aria-label="Página siguiente"
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-[#1B3447] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Selected Row Full Inspector */}
          {inspectedRow && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-[#1B3447]">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Detalle completo · Fila #{inspectedRow.originalRowIndex + 1} · Hoja «
                  {activeSheet.name}»
                </p>
                <button
                  type="button"
                  onClick={() => setInspectedRow(null)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X size={14} />
                  Cerrar
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {activeSheet.headers.map((header, idx) => {
                  const val = inspectedRow.cells[idx] || '';
                  if (!val) return null;
                  const cellKey = `${inspectedRow.originalRowIndex}-${idx}`;
                  const isCopied = copiedCellKey === cellKey;
                  return (
                    <div
                      key={cellKey}
                      className="p-2.5 rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-200/80 dark:border-[#1B3447] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                          {header}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyValue(cellKey, val)}
                          title="Copiar valor"
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-400 hover:text-[#2D8600] dark:hover:text-[#39A900] cursor-pointer shrink-0"
                        >
                          {isCopied ? <Check size={11} /> : <Copy size={11} />}
                          {isCopied ? 'Copiado' : 'Copiar'}
                        </button>
                      </div>
                      <p className="text-xs text-slate-900 dark:text-slate-100 whitespace-pre-wrap break-words leading-relaxed">
                        {val}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(pendingDelete)}
        title="Eliminar insumo en hoja de cálculo"
        description={
          pendingDelete
            ? `¿Deseas eliminar "${pendingDelete.fileName}" de tu visor local del Centro Normativo? Podrás volver a cargarlo en cualquier momento desde tu equipo.`
            : ''
        }
        confirmLabel="Eliminar insumo"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
};
