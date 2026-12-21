import * as XLSX from 'xlsx';
import {
  CONTRACT_MODALITIES_2027,
  PROGRAM_LEVEL_LABELS,
} from '../data/normativa2027';
import {
  compute36HourStatus,
  sortCandidatesByCircular216,
} from '../utils/committeeStorage';
import type {
  ApeLifecycleStatus,
  CommitteeCandidateRecord,
  ContractModality,
  CorroborationLogEntry,
  PriorityTier2027,
  ProgramLevel,
} from '../types';

export class GoogleWorkspaceAuthError extends Error {
  readonly isAuthExpired = true;
  constructor(
    message = 'Tu sesión de Google Sheets expiró o faltan permisos. Conecta nuevamente con Google.'
  ) {
    super(message);
    this.name = 'GoogleWorkspaceAuthError';
  }
}

export interface DriveSpreadsheetItem {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface SpreadsheetTabInfo {
  sheetId: number;
  title: string;
  index: number;
}

export interface SpreadsheetMetadataResult {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: SpreadsheetTabInfo[];
}

export interface SheetValuesResult {
  range: string;
  values: string[][];
}

export interface CreatedSpreadsheetResult {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  rowsWritten: number;
}

const TIER_LABEL: Record<PriorityTier2027, string> = {
  G1_PROTECCION_CONSTITUCIONAL: '1. Protección Constitucional (2026)',
  G2_CURVA_APRENDIZAJE: '2. Curva de Aprendizaje (>10 años SENA)',
  G3_CRITERIOS_OBJETIVOS: '3. Criterios Objetivos (Dir. Form. Prof.)',
};

const MATRIX_HEADERS = [
  'Posición',
  'Código Necesidad',
  'Nombre Aspirante',
  'Documento',
  'Nivel Formativo',
  'Modalidad Contractual 2027',
  'Estado APE',
  'Concepto Idoneidad',
  'Código Causal',
  'Causal de No Cumplimiento (Lit. f)',
  'Grupo Prelación 2027 (Lit. g)',
  'Protección Const. 2026',
  'Exp. SENA (Meses)',
  'Exp. SENA (Días)',
  'Exp. Docente (Meses)',
  'Exp. Laboral (Meses)',
  'Cumple Lit. c (Tecnólogo)',
  'Revisión 27 pts (OK/Obs/Falt)',
  'Estado Reloj 36 h',
  'Evaluador',
  'Observación Desempate / Comité',
];

const CORROBORATION_HEADERS = [
  'Fecha Registro',
  'Entidad Emisora',
  'Tipo Entidad',
  'Aspirante',
  'Documento',
  'Canal',
  'Resultado',
  'Persona / Portal',
  'Notas de Auditoría',
];

function quoteSheetTitle(title: string): string {
  const escaped = title.replace(/'/g, "''");
  return `'${escaped}'`;
}

export async function googleApiFetch<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401 || res.status === 403) {
    let detail = '';
    try {
      const errBody = await res.json();
      detail = errBody?.error?.message || '';
    } catch {
      // ignore parse errors
    }
    if (res.status === 401 || /insufficient.*scope|invalid.*credentials/i.test(detail)) {
      throw new GoogleWorkspaceAuthError(
        'La autorización de Google Sheets expiró o requiere conceder permisos de Google Drive y Hojas de cálculo.'
      );
    }
    throw new Error(
      detail ||
        'No tienes permisos de escritura o lectura sobre esta hoja de cálculo en Google Drive.'
    );
  }

  if (!res.ok) {
    let msg = `Error de Google Sheets (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) {
        msg = errBody.error.message;
      }
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  return (await res.json()) as T;
}

export function buildCommitteeSheetRows(
  records: CommitteeCandidateRecord[]
): string[][] {
  const sorted = sortCandidatesByCircular216(records);
  const nowMs = Date.now();
  const body = sorted.map((rec, idx) => {
    const mod = CONTRACT_MODALITIES_2027.find((m) => m.id === rec.contractModality);
    const senaMonths =
      rec.senaExperienceMonths !== undefined
        ? Math.floor(rec.senaExperienceMonths)
        : Math.floor(((rec.senaExperienceYears || 0) * 365.25) / 30);
    const senaDays =
      rec.senaExperienceDays !== undefined
        ? Math.floor(rec.senaExperienceDays)
        : Math.floor(((rec.senaExperienceYears || 0) * 365.25) % 30);
    const clock = compute36HourStatus(rec.preselectedAt, nowMs);
    const revSummary =
      rec.revisionCorrectCount !== undefined
        ? `${rec.revisionCorrectCount} OK / ${rec.revisionObservationCount || 0} Obs / ${rec.revisionMissingCount || 0} Falt`
        : 'Sin revisar';

    return [
      String(idx + 1),
      rec.needCode || 'SIN-CODIGO',
      rec.candidateName || '',
      rec.candidateId || '',
      PROGRAM_LEVEL_LABELS[rec.programLevel] || rec.programLevel,
      mod?.shortLabel || rec.contractModality,
      rec.apeStatus || 'Para verificación HV',
      rec.concept || 'PENDIENTE',
      rec.rejectionCausalCode || 'NINGUNA',
      rec.rejectionCausal || '',
      TIER_LABEL[rec.priorityTier] || rec.priorityTier,
      rec.constitutionalProtection2026 ? 'SÍ' : 'NO',
      String(senaMonths),
      String(senaDays),
      String(Math.round((rec.totalTeachingMonths || 0) * 10) / 10),
      String(Math.round((rec.totalProfessionalMonths || 0) * 10) / 10),
      rec.technologicalCompliant ? 'CUMPLE' : 'NO CUMPLE',
      revSummary,
      rec.apeStatus === 'Preseleccionado'
        ? clock
          ? clock.formattedRemaining
          : 'Sin fecha registrada'
        : 'No aplica',
      rec.evaluatorName || rec.updatedByName || '',
      rec.priorityTieBreakNote || '',
    ];
  });

  return [MATRIX_HEADERS, ...body];
}

export function buildCorroborationSheetRows(
  logs: CorroborationLogEntry[]
): string[][] {
  const body = logs.map((log) => [
    log.loggedAt ? new Date(log.loggedAt).toLocaleString('es-CO') : '',
    log.entityName || '',
    log.entityType || '',
    log.candidateName || '',
    log.candidateId || '',
    log.channel || '',
    log.outcome || '',
    log.contactedPerson || '',
    log.notes || '',
  ]);
  return [CORROBORATION_HEADERS, ...body];
}

export interface DriveFolderItem {
  id: string;
  name: string;
  webViewLink?: string;
}

export interface DriveAuthorizedFileItem extends DriveSpreadsheetItem {
  mimeType: string;
  isNativeGoogleSheet: boolean;
}

const getAuthorizedFolderStorageKey = (email?: string | null) =>
  `instrusena_authorized_drive_folder_${(email || 'default').toLowerCase()}`;

export function loadSavedAuthorizedFolder(
  email?: string | null
): DriveFolderItem | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(getAuthorizedFolderStorageKey(email));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.id === 'string' && parsed.id.trim()) {
      return {
        id: parsed.id,
        name: String(parsed.name || 'Carpeta autorizada'),
        webViewLink: parsed.webViewLink
          ? String(parsed.webViewLink)
          : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveAuthorizedFolder(
  email: string | null | undefined,
  folder: DriveFolderItem | null
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const key = getAuthorizedFolderStorageKey(email);
    if (folder) {
      localStorage.setItem(key, JSON.stringify(folder));
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage restrictions
  }
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Extracts a Google Drive folder ID from either a full Drive folder URL or a raw ID.
 */
export function extractDriveFolderId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const folderUrlMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderUrlMatch) return folderUrlMatch[1];

  const queryIdMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryIdMatch) return queryIdMatch[1];

  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Lists ONLY Google Drive folders inside a given parent folder (or matching an optional folder-name search)
 * so the user can choose which exact folder to authorize without exposing any personal spreadsheets.
 */
export async function listDriveFolders(
  accessToken: string,
  parentId: string = 'root',
  nameSearch?: string
): Promise<DriveFolderItem[]> {
  const trimmedSearch = (nameSearch || '').trim();
  const clauses = [
    "mimeType='application/vnd.google-apps.folder'",
    'trashed=false',
  ];

  if (trimmedSearch) {
    clauses.push(`name contains '${escapeDriveQueryValue(trimmedSearch)}'`);
  } else {
    clauses.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
  }

  const q = encodeURIComponent(clauses.join(' and '));
  const fields = encodeURIComponent('files(id,name,webViewLink)');
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=name&pageSize=50&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const data = await googleApiFetch<{ files?: DriveFolderItem[] }>(
    url,
    accessToken
  );
  return Array.isArray(data.files) ? data.files : [];
}

/**
 * Resolves metadata for a specific Google Drive folder ID (validating it is indeed a folder).
 */
export async function getDriveFolderMetadata(
  accessToken: string,
  folderId: string
): Promise<DriveFolderItem> {
  const fields = encodeURIComponent('id,name,mimeType,webViewLink,trashed');
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    folderId
  )}?fields=${fields}&supportsAllDrives=true`;
  const data = await googleApiFetch<{
    id: string;
    name: string;
    mimeType?: string;
    webViewLink?: string;
    trashed?: boolean;
  }>(url, accessToken);

  if (data.trashed) {
    throw new Error('La carpeta indicada se encuentra en la papelera de Google Drive.');
  }
  if (data.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error(
      'El enlace o ID ingresado no corresponde a una carpeta de Google Drive.'
    );
  }

  return {
    id: data.id,
    name: data.name || 'Carpeta autorizada',
    webViewLink:
      data.webViewLink || `https://drive.google.com/drive/folders/${data.id}`,
  };
}

/**
 * Creates a dedicated folder inside the selected parent in Google Drive.
 */
export async function createDriveFolder(
  accessToken: string,
  folderName: string,
  parentId: string = 'root'
): Promise<DriveFolderItem> {
  const cleanName = folderName.trim() || 'InstruSENA 2027 - Preselección';
  const created = await googleApiFetch<{
    id: string;
    name: string;
    webViewLink?: string;
  }>(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
    }
  );
  return {
    id: created.id,
    name: created.name || cleanName,
    webViewLink:
      created.webViewLink ||
      `https://drive.google.com/drive/folders/${created.id}`,
  };
}

/**
 * Lists ONLY spreadsheets (Google Sheets and Excel .xls / .xlsx) strictly inside the user-authorized Drive folder.
 * Never lists files outside the authorized folder.
 */
export async function listFilesInAuthorizedFolder(
  accessToken: string,
  folderId: string
): Promise<DriveAuthorizedFileItem[]> {
  if (!folderId.trim()) return [];
  const safeFolderId = escapeDriveQueryValue(folderId.trim());
  const q = encodeURIComponent(
    `'${safeFolderId}' in parents and trashed=false and (mimeType='application/vnd.google-apps.spreadsheet' or mimeType='application/vnd.ms-excel' or mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')`
  );
  const fields = encodeURIComponent(
    'files(id,name,mimeType,modifiedTime,webViewLink)'
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=modifiedTime+desc&pageSize=50&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const data = await googleApiFetch<{
    files?: Array<DriveSpreadsheetItem & { mimeType?: string }>;
  }>(url, accessToken);

  return (Array.isArray(data.files) ? data.files : []).map((f) => {
    const mimeType = f.mimeType || 'application/vnd.google-apps.spreadsheet';
    return {
      id: f.id,
      name: f.name,
      modifiedTime: f.modifiedTime,
      webViewLink: f.webViewLink,
      mimeType,
      isNativeGoogleSheet:
        mimeType === 'application/vnd.google-apps.spreadsheet',
    };
  });
}

/**
 * Downloads and parses an Excel (.xls / .xlsx) file stored inside the authorized Drive folder.
 */
export async function readExcelFileFromDrive(
  accessToken: string,
  fileId: string,
  fileName: string,
  webViewLink?: string
): Promise<{
  metadata: SpreadsheetMetadataResult;
  sheetsData: Record<string, string[][]>;
}> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?alt=media&supportsAllDrives=true`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401) {
    throw new GoogleWorkspaceAuthError();
  }
  if (!res.ok) {
    throw new Error(
      `No se pudo descargar el archivo Excel "${fileName}" desde la carpeta autorizada (${res.status}).`
    );
  }

  const buffer = await res.arrayBuffer();
  const wb = XLSX.read(new Uint8Array(buffer), {
    type: 'array',
    cellDates: true,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    WTF: false,
    raw: false,
  });

  const safeSheetNames = (wb.SheetNames || []).filter(
    (title) => title !== '__proto__' && title !== 'constructor' && title !== 'prototype'
  );

  const sheets: SpreadsheetTabInfo[] = safeSheetNames.map((title, idx) => ({
    sheetId: idx,
    title,
    index: idx,
  }));

  const sheetsData: Record<string, string[][]> = Object.create(null);
  for (const title of safeSheetNames) {
    const ws = wb.Sheets[title];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: false,
    });
    sheetsData[title] = matrix
      .slice(0, 200)
      .map((row) =>
        Array.isArray(row)
          ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim()))
          : []
      )
      .filter((row) => row.some((c) => c.length > 0));
  }

  return {
    metadata: {
      spreadsheetId: fileId,
      title: fileName,
      spreadsheetUrl:
        webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
      sheets,
    },
    sheetsData,
  };
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMetadataResult> {
  const fields = encodeURIComponent(
    'spreadsheetId,properties.title,spreadsheetUrl,sheets.properties(sheetId,title,index)'
  );
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=${fields}`;
  const data = await googleApiFetch<any>(url, accessToken);
  const sheets: SpreadsheetTabInfo[] = Array.isArray(data.sheets)
    ? data.sheets.map((s: any, idx: number) => ({
        sheetId: Number(s?.properties?.sheetId ?? idx),
        title: String(s?.properties?.title || `Hoja ${idx + 1}`),
        index: Number(s?.properties?.index ?? idx),
      }))
    : [];

  return {
    spreadsheetId: String(data.spreadsheetId || spreadsheetId),
    title: String(data?.properties?.title || 'Hoja de cálculo'),
    spreadsheetUrl:
      String(data?.spreadsheetUrl || '') ||
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheets,
  };
}

export async function readSheetValues(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string
): Promise<SheetValuesResult> {
  const range = `${quoteSheetTitle(sheetTitle)}!A1:Z200`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}`;
  const data = await googleApiFetch<{ range?: string; values?: string[][] }>(
    url,
    accessToken
  );
  return {
    range: data.range || range,
    values: Array.isArray(data.values) ? data.values : [],
  };
}

export async function moveFileIntoFolder(
  accessToken: string,
  fileId: string,
  folderId: string
): Promise<void> {
  const meta = await googleApiFetch<{ parents?: string[] }>(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?fields=parents&supportsAllDrives=true`,
    accessToken
  );
  const prevParents = Array.isArray(meta.parents) ? meta.parents.join(',') : '';
  const params = new URLSearchParams({
    addParents: folderId,
    supportsAllDrives: 'true',
  });
  if (prevParents) {
    params.set('removeParents', prevParents);
  }
  await googleApiFetch<any>(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?${params.toString()}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({}),
    }
  );
}

export async function createCommitteeSpreadsheet(
  accessToken: string,
  title: string,
  records: CommitteeCandidateRecord[],
  corroborationLogs: CorroborationLogEntry[],
  targetFolderId?: string
): Promise<CreatedSpreadsheetResult> {
  const cleanTitle =
    title.trim() ||
    `Matriz Preselección SENA 2027 (${new Date().toISOString().slice(0, 10)})`;

  const created = await googleApiFetch<any>(
    'https://sheets.googleapis.com/v4/spreadsheets',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        properties: {
          title: cleanTitle,
          locale: 'es_CO',
        },
        sheets: [
          {
            properties: {
              title: 'Matriz_Preseleccion_2027',
              gridProperties: { frozenRowCount: 1 },
            },
          },
          {
            properties: {
              title: 'Bitacora_Corroboracion',
              gridProperties: { frozenRowCount: 1 },
            },
          },
        ],
      }),
    }
  );

  const spreadsheetId = String(created.spreadsheetId);
  const spreadsheetUrl =
    String(created.spreadsheetUrl || '') ||
    `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  const matrixRows = buildCommitteeSheetRows(records);
  const logRows = buildCorroborationSheetRows(corroborationLogs);

  await googleApiFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: `'Matriz_Preseleccion_2027'!A1`,
            values: matrixRows,
          },
          {
            range: `'Bitacora_Corroboracion'!A1`,
            values: logRows,
          },
        ],
      }),
    }
  );

  if (targetFolderId) {
    try {
      await moveFileIntoFolder(accessToken, spreadsheetId, targetFolderId);
    } catch {
      // Non-fatal: spreadsheet was created successfully even if folder move fails
    }
  }

  return {
    spreadsheetId,
    spreadsheetUrl,
    title: cleanTitle,
    rowsWritten: matrixRows.length,
  };
}

export async function syncCommitteeToExistingSheet(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  records: CommitteeCandidateRecord[]
): Promise<{ updatedRows: number; range: string }> {
  const rows = buildCommitteeSheetRows(records);
  const quoted = quoteSheetTitle(sheetTitle);
  const clearRange = `${quoted}!A1:U500`;

  await googleApiFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(clearRange)}:clear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );

  const writeRange = `${quoted}!A1`;
  const result = await googleApiFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values: rows,
      }),
    }
  );

  return {
    updatedRows: Number(result?.updatedRows ?? rows.length),
    range: String(result?.updatedRange || writeRange),
  };
}

const normHeader = (h: string) =>
  (h || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

function mapProgramLevelFromCell(raw: string): ProgramLevel {
  const n = normHeader(raw);
  if (n.includes('complementaria') || n.includes('curso')) {
    return 'formacion_complementaria';
  }
  if (n.includes('especializacion')) return 'especializacion_tecnologica';
  if (n.includes('auxiliar') || n.includes('operario')) return 'auxiliar_operario';
  if (n.includes('tecnico')) return 'tecnico';
  return 'tecnologo';
}

function mapModalityFromCell(raw: string): ContractModality {
  const n = normHeader(raw);
  if (n.includes('80')) return 'periodo_fijo_80';
  if (n.includes('120')) return 'periodo_fijo_120';
  if (n.includes('hora')) return 'horas';
  return 'periodo_fijo_160';
}

function mapApeStatusFromCell(raw: string): ApeLifecycleStatus {
  const n = normHeader(raw);
  if (n.includes('contratado')) return 'Contratado';
  if (n.includes('seleccionado') && !n.includes('preseleccionado')) {
    return 'Seleccionado';
  }
  if (n.includes('preseleccionado')) return 'Preseleccionado';
  if (n.includes('no cumple')) return 'NO CUMPLE';
  if (n.includes('cumple')) return 'CUMPLE';
  return 'Para verificación HV';
}

/**
 * Parses candidate rows from an arbitrary SENA Google Sheet into CommitteeCandidateRecord[].
 */
export function parseCandidatesFromSheetValues(
  values: string[][]
): CommitteeCandidateRecord[] {
  if (!Array.isArray(values) || values.length < 2) return [];
  const headers = values[0].map(normHeader);

  const findCol = (patterns: RegExp[]): number =>
    headers.findIndex((h) => patterns.some((p) => p.test(h)));

  const nameCol = findCol([/nombre/, /aspirante/, /candidato/, /instructor/]);
  const idCol = findCol([/documento/, /cedula/, /\bcc\b/, /identificacion/, /^id$/]);
  const needCol = findCol([/necesidad/, /codigo\s*nec/, /perfil/, /vacante/]);
  const levelCol = findCol([/nivel/, /programa/]);
  const modalityCol = findCol([/modalidad/, /contrato/]);
  const statusCol = findCol([/estado\s*ape/, /^estado$/]);
  const conceptCol = findCol([/concepto/, /idoneidad/, /resultado/]);
  const causalCol = findCol([/causal\s*de\s*no/, /motivo/, /observacion/]);
  const senaMonthsCol = findCol([/sena.*mes/, /meses\s*sena/]);
  const teachingCol = findCol([/docente/]);
  const laborCol = findCol([/laboral/, /profesional/]);

  if (nameCol === -1 && idCol === -1) return [];

  const nowIso = new Date().toISOString();
  const parsed: CommitteeCandidateRecord[] = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i] || [];
    const candidateName = nameCol >= 0 ? String(row[nameCol] || '').trim() : '';
    const candidateId = idCol >= 0 ? String(row[idCol] || '').trim() : '';
    if (!candidateName && !candidateId) continue;

    const needCode =
      (needCol >= 0 ? String(row[needCol] || '').trim().toUpperCase() : '') ||
      'SIN-CODIGO';
    const rawConcept = normHeader(conceptCol >= 0 ? String(row[conceptCol] || '') : '');
    const concept: 'CUMPLE' | 'NO CUMPLE' | 'PENDIENTE' = rawConcept.includes(
      'no cumple'
    )
      ? 'NO CUMPLE'
      : rawConcept.includes('cumple')
      ? 'CUMPLE'
      : 'PENDIENTE';

    const senaMonths = Math.max(
      0,
      Number(String(senaMonthsCol >= 0 ? row[senaMonthsCol] : 0).replace(',', '.')) || 0
    );
    const teachingMonths = Math.max(
      0,
      Number(String(teachingCol >= 0 ? row[teachingCol] : 0).replace(',', '.')) || 0
    );
    const laborMonths = Math.max(
      0,
      Number(String(laborCol >= 0 ? row[laborCol] : 0).replace(',', '.')) || 0
    );

    const slugId = (candidateId || candidateName)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 24);
    const slugNeed = needCode
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 16);

    parsed.push({
      id: `sheet-${slugNeed || 'nec'}-${slugId || i}`,
      needCode,
      candidateName: candidateName || `Aspirante ${candidateId}`,
      candidateId,
      programLevel: mapProgramLevelFromCell(levelCol >= 0 ? String(row[levelCol] || '') : ''),
      contractModality: mapModalityFromCell(
        modalityCol >= 0 ? String(row[modalityCol] || '') : ''
      ),
      apeStatus: mapApeStatusFromCell(statusCol >= 0 ? String(row[statusCol] || '') : ''),
      concept,
      rejectionCausalCode: 'NINGUNA',
      rejectionCausal:
        concept === 'NO CUMPLE' && causalCol >= 0
          ? String(row[causalCol] || '').trim()
          : '',
      priorityTier:
        senaMonths >= 120 ? 'G2_CURVA_APRENDIZAJE' : 'G3_CRITERIOS_OBJETIVOS',
      constitutionalProtection2026: false,
      learningCurveOver10Years: senaMonths >= 120,
      senaExperienceYears: Math.round((senaMonths / 12) * 100) / 100,
      senaExperienceMonths: senaMonths,
      senaExperienceDays: 0,
      totalTeachingMonths: teachingMonths,
      totalProfessionalMonths: laborMonths,
      technologicalCompliant: concept !== 'NO CUMPLE',
      priorityTieBreakNote: 'Importado desde Google Sheets',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return parsed;
}
