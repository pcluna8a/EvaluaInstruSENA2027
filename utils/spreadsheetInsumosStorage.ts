import * as XLSX from 'xlsx';

export type InsumoSpreadsheetCategory =
  | 'matriz_necesidades'
  | 'base_validacion_hv'
  | 'otro_insumo';

export const INSUMO_CATEGORY_LABELS: Record<InsumoSpreadsheetCategory, string> = {
  matriz_necesidades: 'Matriz de Necesidades / Perfiles',
  base_validacion_hv: 'Base Consolidada HV / Preselección',
  otro_insumo: 'Insumo de Referencia',
};

export interface FilterableColumnMeta {
  columnIndex: number;
  columnName: string;
  distinctValues: string[];
}

export interface SheetStatusBreakdown {
  columnName: string;
  counts: Array<{ label: string; count: number }>;
}

export interface ParsedSheetData {
  name: string;
  headerRowIndex: number;
  headers: string[];
  rows: string[][];
  totalRawRows: number;
  numericColumnIndices: number[];
  filterableColumns: FilterableColumnMeta[];
  statusSummary: SheetStatusBreakdown | null;
}

export interface SpreadsheetInsumoRecord {
  id: string;
  fileName: string;
  extension: '.xls' | '.xlsx' | '.csv';
  fileSize: number;
  category: InsumoSpreadsheetCategory;
  uploadedAt: string;
  sheets: ParsedSheetData[];
  totalRows: number;
  rawFileBlob?: Blob;
}

const DB_NAME = 'instrusena_spreadsheet_insumos_v1';
const DB_VERSION = 1;
const STORE_NAME = 'insumos';

export const normalizeSearchText = (value: string): string =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const formatCellValue = (cell: unknown): string => {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date && !Number.isNaN(cell.getTime())) {
    const dd = String(cell.getDate()).padStart(2, '0');
    const mm = String(cell.getMonth() + 1).padStart(2, '0');
    const yyyy = cell.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  return String(cell).replace(/\r\n/g, '\n').trim();
};

const HEADER_KEYWORDS = [
  'codigo',
  'necesidad',
  'vacante',
  'perfil',
  'programa',
  'nivel',
  'centro',
  'regional',
  'estado',
  'concepto',
  'cumple',
  'aspirante',
  'nombre',
  'documento',
  'cedula',
  'identificacion',
  'causal',
  'modalidad',
  'experiencia',
  'prelacion',
  'tarifa',
  'horas',
  'evaluador',
  'instructor',
];

const PRIORITY_FILTER_KEYWORDS = [
  'concepto',
  'estado',
  'cumple',
  'validacion',
  'prelacion',
  'nivel',
  'modalidad',
  'centro',
  'regional',
  'sede',
  'area',
  'red',
  'programa',
  'causal',
  'tipo',
];

const STATUS_SUMMARY_KEYWORDS = [
  'concepto',
  'cumple',
  'estado',
  'resultado',
  'prelacion',
  'modalidad',
  'nivel',
];

const detectHeaderRowIndex = (matrix: string[][]): number => {
  const scanLimit = Math.min(matrix.length, 18);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < scanLimit; i++) {
    const row = matrix[i] || [];
    const nonEmpty = row.filter((cell) => cell.length > 0);
    if (nonEmpty.length === 0) continue;

    // Count cells that look like text headers (not purely numbers)
    const textCells = nonEmpty.filter((cell) => !/^[\d.,\-%$]+$/.test(cell));
    let keywordHits = 0;
    for (const cell of textCells) {
      const norm = normalizeSearchText(cell);
      if (HEADER_KEYWORDS.some((kw) => norm.includes(kw))) {
        keywordHits += 1;
      }
    }

    // Penalize single-cell title banners spanning a sheet
    const widthBonus = nonEmpty.length >= 3 ? nonEmpty.length * 2.5 : nonEmpty.length * 0.5;
    const score = widthBonus + textCells.length * 1.2 + keywordHits * 6;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
};

const isNumericLike = (val: string): boolean => {
  const trimmed = val.trim();
  if (!trimmed) return false;
  return /^[+-]?\$?\s*\d{1,3}(?:[.,]\d{3})*(?:[.,]\d+)?\s*%?$|^[+-]?\d+(?:[.,]\d+)?$/.test(
    trimmed
  );
};

const analyzeSheetMatrix = (
  sheetName: string,
  rawMatrix: unknown[][]
): ParsedSheetData => {
  const cleanedMatrix: string[][] = rawMatrix
    .map((row) => (Array.isArray(row) ? row.map(formatCellValue) : []))
    .filter((row) => row.some((cell) => cell.length > 0));

  if (cleanedMatrix.length === 0) {
    return {
      name: sheetName,
      headerRowIndex: 0,
      headers: [],
      rows: [],
      totalRawRows: 0,
      numericColumnIndices: [],
      filterableColumns: [],
      statusSummary: null,
    };
  }

  const headerRowIndex = detectHeaderRowIndex(cleanedMatrix);
  const rawHeaderRow = cleanedMatrix[headerRowIndex] || [];

  // Determine widest row across header + data so no trailing column is truncated
  const dataCandidates = cleanedMatrix.slice(headerRowIndex + 1);
  let maxCols = rawHeaderRow.length;
  for (let i = 0; i < Math.min(dataCandidates.length, 200); i++) {
    if (dataCandidates[i].length > maxCols) {
      maxCols = dataCandidates[i].length;
    }
  }

  // Build unique clean headers
  const seenCounts = new Map<string, number>();
  const rawHeaders: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    const base = (rawHeaderRow[c] || '').replace(/\s+/g, ' ').trim() || `Columna ${c + 1}`;
    const prev = seenCounts.get(base) || 0;
    seenCounts.set(base, prev + 1);
    rawHeaders.push(prev === 0 ? base : `${base} (${prev + 1})`);
  }

  // Keep only columns that have at least one non-empty header OR non-empty data cell
  const activeColIndices: number[] = [];
  for (let c = 0; c < maxCols; c++) {
    const hasHeader = Boolean((rawHeaderRow[c] || '').trim());
    const hasData = dataCandidates.some((r) => Boolean((r[c] || '').trim()));
    if (hasHeader || hasData) {
      activeColIndices.push(c);
    }
  }

  const headers = activeColIndices.map((c) => rawHeaders[c]);
  const rows = dataCandidates
    .map((r) => activeColIndices.map((c) => r[c] || ''))
    .filter((r) => r.some((cell) => cell.length > 0));

  // Detect numeric columns & categorical filterable columns
  const numericColumnIndices: number[] = [];
  const candidateFilterCols: Array<{
    meta: FilterableColumnMeta;
    priority: number;
    countsMap: Map<string, number>;
  }> = [];

  for (let colIdx = 0; colIdx < headers.length; colIdx++) {
    const nonEmptyValues: string[] = [];
    const countsMap = new Map<string, number>();

    for (let r = 0; r < rows.length; r++) {
      const v = rows[r][colIdx];
      if (v) {
        nonEmptyValues.push(v);
        countsMap.set(v, (countsMap.get(v) || 0) + 1);
      }
    }

    if (nonEmptyValues.length === 0) continue;

    const numericHits = nonEmptyValues.filter(isNumericLike).length;
    if (numericHits / nonEmptyValues.length >= 0.72) {
      numericColumnIndices.push(colIdx);
    }

    const distinctCount = countsMap.size;
    // Good filterable columns have between 2 and 65 distinct non-empty values and short-to-medium labels
    if (distinctCount >= 2 && distinctCount <= 65) {
      const avgLen =
        Array.from(countsMap.keys()).reduce((acc, k) => acc + k.length, 0) /
        distinctCount;
      if (avgLen <= 75) {
        const normHeader = normalizeSearchText(headers[colIdx]);
        let priority = 0;
        const kwIdx = PRIORITY_FILTER_KEYWORDS.findIndex((kw) =>
          normHeader.includes(kw)
        );
        if (kwIdx !== -1) {
          priority += 50 - kwIdx * 2;
        }
        // Favor columns with concise set of values (2..15)
        if (distinctCount <= 15) priority += 15;
        else if (distinctCount <= 30) priority += 8;

        // Avoid treating purely numeric ID/count columns as categorical unless header matches
        if (numericColumnIndices.includes(colIdx) && kwIdx === -1) {
          priority -= 25;
        }

        const distinctValues = Array.from(countsMap.keys()).sort((a, b) =>
          a.localeCompare(b, 'es', { numeric: true })
        );

        candidateFilterCols.push({
          meta: {
            columnIndex: colIdx,
            columnName: headers[colIdx],
            distinctValues,
          },
          priority,
          countsMap,
        });
      }
    }
  }

  candidateFilterCols.sort((a, b) => b.priority - a.priority);
  const filterableColumns = candidateFilterCols.slice(0, 3).map((c) => c.meta);

  // Build status/category summary from the best matching status/level column
  let statusSummary: SheetStatusBreakdown | null = null;
  const bestStatusCandidate =
    candidateFilterCols.find((c) =>
      STATUS_SUMMARY_KEYWORDS.some((kw) =>
        normalizeSearchText(c.meta.columnName).includes(kw)
      )
    ) || candidateFilterCols[0];

  if (bestStatusCandidate && bestStatusCandidate.countsMap.size <= 25) {
    const sortedCounts = Array.from(bestStatusCandidate.countsMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
    statusSummary = {
      columnName: bestStatusCandidate.meta.columnName,
      counts: sortedCounts,
    };
  }

  return {
    name: sheetName,
    headerRowIndex,
    headers,
    rows,
    totalRawRows: cleanedMatrix.length,
    numericColumnIndices,
    filterableColumns,
    statusSummary,
  };
};

export const detectInsumoCategory = (
  fileName: string,
  sheets: ParsedSheetData[]
): InsumoSpreadsheetCategory => {
  const combined = normalizeSearchText(
    [
      fileName,
      ...sheets.map((s) => s.name),
      ...sheets.flatMap((s) => s.headers.slice(0, 20)),
    ].join(' ')
  );

  if (
    combined.includes('validacion') ||
    combined.includes('preseleccion') ||
    combined.includes('hoja de vida') ||
    combined.includes('hv') ||
    combined.includes('cumple') ||
    combined.includes('postulad') ||
    combined.includes('aspirante')
  ) {
    return 'base_validacion_hv';
  }

  if (
    combined.includes('necesidad') ||
    combined.includes('vacante') ||
    combined.includes('perfil') ||
    combined.includes('curricular') ||
    combined.includes('programa') ||
    combined.includes('matriz')
  ) {
    return 'matriz_necesidades';
  }

  return 'otro_insumo';
};

export const parseSpreadsheetArrayBuffer = (
  arrayBuffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  rawFileBlob?: Blob
): SpreadsheetInsumoRecord => {
  const lower = fileName.toLowerCase();
  const extension: '.xls' | '.xlsx' | '.csv' = lower.endsWith('.xls')
    ? '.xls'
    : lower.endsWith('.csv')
    ? '.csv'
    : '.xlsx';

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(new Uint8Array(arrayBuffer), {
      type: 'array',
      cellDates: true,
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      WTF: false,
      raw: false,
    });
  } catch (err: any) {
    const rawMsg = String(err?.message || '');
    if (/password|encrypt|decrypt/i.test(rawMsg)) {
      throw new Error(
        `El archivo "${fileName}" está protegido con contraseña. Retira la contraseña en Excel y vuelve a cargarlo.`
      );
    }
    throw new Error(
      `No se pudo leer "${fileName}". Verifica que sea un archivo .xls, .xlsx o .csv válido y sin daños.`
    );
  }

  const safeSheetNames = (workbook.SheetNames || []).filter(
    (name) => name !== '__proto__' && name !== 'constructor' && name !== 'prototype'
  );
  if (safeSheetNames.length === 0) {
    throw new Error(`El archivo "${fileName}" no contiene hojas visibles para consultar.`);
  }

  const sheets: ParsedSheetData[] = safeSheetNames.map((sheetName) => {
    const ws = workbook.Sheets[sheetName];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: false,
    });
    return analyzeSheetMatrix(sheetName, matrix);
  });

  const nonEmptySheets = sheets.filter((s) => s.headers.length > 0 || s.rows.length > 0);
  const finalSheets = nonEmptySheets.length > 0 ? nonEmptySheets : sheets;
  const totalRows = finalSheets.reduce((acc, s) => acc + s.rows.length, 0);

  return {
    id: `insumo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    fileName,
    extension,
    fileSize,
    category: detectInsumoCategory(fileName, finalSheets),
    uploadedAt: new Date().toISOString(),
    sheets: finalSheets,
    totalRows,
    rawFileBlob,
  };
};

export const parseSpreadsheetFile = async (
  file: File
): Promise<SpreadsheetInsumoRecord> => {
  const lower = file.name.toLowerCase();
  if (
    !lower.endsWith('.xls') &&
    !lower.endsWith('.xlsx') &&
    !lower.endsWith('.csv')
  ) {
    throw new Error(
      `Formato no admitido en "${file.name}". Selecciona archivos .xls, .xlsx o .csv.`
    );
  }
  const buffer = await file.arrayBuffer();
  return parseSpreadsheetArrayBuffer(buffer, file.name, file.size, file);
};

export const filterSheetRows = (
  sheet: ParsedSheetData,
  searchQuery: string,
  columnFilters: Record<number, string>
): Array<{ originalRowIndex: number; cells: string[] }> => {
  const normQuery = normalizeSearchText(searchQuery);
  const activeColFilters = Object.entries(columnFilters)
    .filter(([, val]) => Boolean(val))
    .map(([colStr, val]) => ({ colIdx: Number(colStr), value: val }));

  const results: Array<{ originalRowIndex: number; cells: string[] }> = [];

  for (let i = 0; i < sheet.rows.length; i++) {
    const cells = sheet.rows[i];
    let matchesCols = true;

    for (const f of activeColFilters) {
      if ((cells[f.colIdx] || '') !== f.value) {
        matchesCols = false;
        break;
      }
    }
    if (!matchesCols) continue;

    if (normQuery) {
      const rowJoined = normalizeSearchText(cells.join(' '));
      if (!rowJoined.includes(normQuery)) continue;
    }

    results.push({ originalRowIndex: i, cells });
  }

  return results;
};

// --- IndexedDB Persistence ---

const openInsumosDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible en este navegador.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error || new Error('Error abriendo IndexedDB de insumos.'));
  });

export const loadSpreadsheetInsumos = async (): Promise<
  SpreadsheetInsumoRecord[]
> => {
  try {
    const db = await openInsumosDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result as SpreadsheetInsumoRecord[]) || [];
        list.sort(
          (a, b) =>
            new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
        );
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
};

export const saveSpreadsheetInsumo = async (
  record: SpreadsheetInsumoRecord
): Promise<void> => {
  try {
    const db = await openInsumosDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful degradation: in-memory state still works even if IndexedDB is blocked
  }
};

export const updateSpreadsheetInsumoCategory = async (
  id: string,
  category: InsumoSpreadsheetCategory
): Promise<void> => {
  try {
    const db = await openInsumosDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as SpreadsheetInsumoRecord | undefined;
        if (existing) {
          store.put({ ...existing, category });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op
  }
};

export const deleteSpreadsheetInsumo = async (id: string): Promise<void> => {
  try {
    const db = await openInsumosDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op
  }
};
