import * as XLSX from 'xlsx';
import { PROGRAM_LEVEL_LABELS } from '../data/normativa2027';
import {
  compute36HourStatus,
  sortCandidatesByCircular216,
} from './committeeStorage';
import type {
  CommitteeCandidateRecord,
  CorroborationLogEntry,
} from '../types';

const TIER_LABELS: Record<CommitteeCandidateRecord['priorityTier'], string> = {
  G1_PROTECCION_CONSTITUCIONAL: 'g.1 Protección Constitucional (2026)',
  G2_CURVA_APRENDIZAJE: 'g.2 Curva de Aprendizaje (>10 años SENA)',
  G3_CRITERIOS_OBJETIVOS: 'g.3 Criterios Objetivos DFP',
};

const MODALITY_LABELS: Record<CommitteeCandidateRecord['contractModality'], string> = {
  periodo_fijo_160: 'Período Fijo 160 h (100%)',
  periodo_fijo_120: 'Período Fijo 120 h (75%)',
  periodo_fijo_80: 'Período Fijo 80 h (50%)',
  horas: 'Por Horas',
};

const resolveSenaMonthsDays = (rec: CommitteeCandidateRecord) => {
  if (
    rec.senaExperienceMonths !== undefined ||
    rec.senaExperienceDays !== undefined
  ) {
    return {
      months: Math.max(0, Math.floor(rec.senaExperienceMonths ?? 0)),
      days: Math.max(0, Math.floor(rec.senaExperienceDays ?? 0)),
    };
  }
  const approxDays = Math.max(
    0,
    Math.round((rec.senaExperienceYears || 0) * 365.25)
  );
  return {
    months: Math.floor(approxDays / 30),
    days: approxDays % 30,
  };
};

const buildCommitteeWorkbook = (
  records: CommitteeCandidateRecord[],
  corroborationLogs: CorroborationLogEntry[]
) => {
  const wb = XLSX.utils.book_new();
  const sorted = sortCandidatesByCircular216(records);

  // Sheet 1: Matriz consolidada de Preselección 2027
  const preselectionRows = sorted.map((rec, idx) => {
    const timer =
      rec.apeStatus === 'Preseleccionado'
        ? compute36HourStatus(rec.preselectedAt)
        : null;
    const sena = resolveSenaMonthsDays(rec);
    const driveProgress = [
      rec.driveMatrixLogged ? 'Matriz:OK' : 'Matriz:Pend',
      rec.driveExcelUploaded ? 'Excel:OK' : 'Excel:Pend',
      rec.drivePdfSignedUploaded ? 'PDF:OK' : 'PDF:Pend',
    ].join(' | ');

    return {
      'Orden Prelación': idx + 1,
      'Regional': 'SENA Regional Huila — CIES',
      'Necesidad / Perfil': rec.needCode || 'Sin código asignado',
      'Identificación': rec.candidateId || '—',
      'Aspirante': rec.candidateName,
      'Nivel Formativo':
        PROGRAM_LEVEL_LABELS[rec.programLevel] || rec.programLevel,
      'Modalidad 2027':
        MODALITY_LABELS[rec.contractModality] || rec.contractModality,
      'Concepto Idoneidad': rec.concept,
      'Estado APE': rec.apeStatus,
      'Razón NO CUMPLE':
        rec.concept === 'NO CUMPLE'
          ? rec.rejectionCausal?.trim() || 'PENDIENTE DILIGENCIAR CAUSAL'
          : '',
      'Prioridad Circular 216': TIER_LABELS[rec.priorityTier],
      'Protección Const. 2026': rec.constitutionalProtection2026 ? 'SÍ' : 'NO',
      'Años SENA (Matriz CIES = 0)': 0,
      'Meses SENA (Total Curva)': sena.months,
      'Días SENA': sena.days,
      'Equiv. Años SENA': rec.senaExperienceYears ?? 0,
      'Meses Docente': rec.totalTeachingMonths ?? 0,
      'Meses Laboral': rec.totalProfessionalMonths ?? 0,
      'Cumple Nivel Tecnólogo': rec.technologicalCompliant ? 'SÍ' : 'NO',
      'Justificación Desempate / Prelación': rec.priorityTieBreakNote || '',
      'Revisión 27 Pts (OK/Obs/Falt)':
        rec.revisionCorrectCount !== undefined
          ? `${rec.revisionCorrectCount}/${rec.revisionObservationCount ?? 0}/${rec.revisionMissingCount ?? 0}`
          : 'Sin revisión cargada',
      'Ventana 36h Aceptación': timer ? timer.formattedRemaining : 'No aplica',
      'Fecha Notificación Preselección': rec.preselectedAt
        ? new Date(rec.preselectedAt).toLocaleString('es-CO')
        : '',
      'Nota Fuerza Mayor (Re-notificación)': rec.reNotificationReason || '',
      'Control Drive (Matriz/Excel/PDF)': driveProgress,
      'Evaluador': rec.evaluatorName
        ? `${rec.evaluatorName}${rec.evaluatorRole ? ` (${rec.evaluatorRole})` : ''}`
        : 'Sin registrar',
      'Ajuste Manual': rec.manuallyAdjusted ? 'SÍ' : 'NO',
      'Nota Ajuste Manual': rec.manualOverrideNote || '',
      'Última Actualización': new Date(rec.updatedAt).toLocaleString('es-CO'),
    };
  });

  const wsPreselection = XLSX.utils.json_to_sheet(
    preselectionRows.length > 0
      ? preselectionRows
      : [{ Mensaje: 'No existen aspirantes registrados en el tablero.' }]
  );
  XLSX.utils.book_append_sheet(wb, wsPreselection, 'Preseleccion_2027');

  // Sheet 2: Formato directo para copiar a Base_de_datos_validacion_HV_2027_protegida
  const ciesMatrixRows = sorted.map((rec) => {
    const sena = resolveSenaMonthsDays(rec);
    return {
      'Necesidad / Vacante': rec.needCode || 'Sin código asignado',
      'Documento': rec.candidateId || '—',
      'Nombre Aspirante': rec.candidateName,
      'Concepto (CUMPLE / NO CUMPLE)': rec.concept,
      'Razón NO CUMPLE (Obligatoria)':
        rec.concept === 'NO CUMPLE'
          ? rec.rejectionCausal?.trim() || 'PENDIENTE DILIGENCIAR CAUSAL'
          : '',
      'Años SENA (Siempre 0)': 0,
      'Meses SENA (Total Acumulado)': sena.months,
      'Días SENA': sena.days,
      'Prioridad Lit. g': TIER_LABELS[rec.priorityTier],
      'Observación / Desempate': rec.priorityTieBreakNote || '',
    };
  });

  const wsCiesMatrix = XLSX.utils.json_to_sheet(
    ciesMatrixRows.length > 0
      ? ciesMatrixRows
      : [{ Mensaje: 'Sin aspirantes para transferir a la matriz CIES.' }]
  );
  XLSX.utils.book_append_sheet(wb, wsCiesMatrix, 'Matriz_CIES_Protegida');

  // Sheet 3: Detalle Causales NO CUMPLE (Circular 216 Lit. f)
  const noCumpleRows = sorted
    .filter((rec) => rec.concept === 'NO CUMPLE' || rec.apeStatus === 'NO CUMPLE')
    .map((rec) => ({
      'Necesidad / Perfil': rec.needCode || 'Sin código',
      'Identificación': rec.candidateId || '—',
      'Aspirante': rec.candidateName,
      'Código Causal APE': rec.rejectionCausalCode || 'C-01',
      'Causal Formal Registrada (Circular 216 Lit. f)':
        rec.rejectionCausal?.trim() || 'ALERTA: FALTA DILIGENCIAR CAUSAL',
      'Fecha Registro': new Date(rec.updatedAt).toLocaleString('es-CO'),
    }));

  const wsNoCumple = XLSX.utils.json_to_sheet(
    noCumpleRows.length > 0
      ? noCumpleRows
      : [{ Mensaje: 'Sin registros con estado NO CUMPLE.' }]
  );
  XLSX.utils.book_append_sheet(wb, wsNoCumple, 'Causales_NO_CUMPLE');

  // Sheet 4: Bitácora de Corroboración de Entidades Emisoras
  const logRows = corroborationLogs.map((log, idx) => ({
    '#': idx + 1,
    'Fecha y Hora': new Date(log.loggedAt).toLocaleString('es-CO'),
    'Entidad Emisora': log.entityName,
    'Tipo Entidad': log.entityType,
    'Aspirante': log.candidateName || '—',
    'Documento ID': log.candidateId || '—',
    'Soporte Verificado': log.documentContext || '—',
    'Canal de Verificación': log.channel,
    'Resultado': log.outcome,
    'Funcionario / Contacto': log.contactedPerson || 'No reportado',
    'Observaciones del Evaluador': log.notes || '',
  }));

  const wsLogs = XLSX.utils.json_to_sheet(
    logRows.length > 0
      ? logRows
      : [{ Mensaje: 'No se han registrado gestiones de corroboración aún.' }]
  );
  XLSX.utils.book_append_sheet(wb, wsLogs, 'Bitacora_Corroboracion');

  return wb;
};

export const exportCommitteeExcel = (
  records: CommitteeCandidateRecord[],
  corroborationLogs: CorroborationLogEntry[]
) => {
  const wb = buildCommitteeWorkbook(records, corroborationLogs);
  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Consolidado_Comite_Banco2027_CIES_Huila_${dateStamp}.xlsx`);
};

export const exportNeedExcel = (
  needCode: string,
  candidates: CommitteeCandidateRecord[],
  corroborationLogs: CorroborationLogEntry[]
) => {
  const ids = new Set(
    candidates.map((c) => (c.candidateId || '').trim().toLowerCase()).filter(Boolean)
  );
  const names = new Set(
    candidates.map((c) => (c.candidateName || '').trim().toLowerCase()).filter(Boolean)
  );
  const scopedLogs = corroborationLogs.filter(
    (log) =>
      (log.candidateId && ids.has(log.candidateId.trim().toLowerCase())) ||
      (log.candidateName && names.has(log.candidateName.trim().toLowerCase()))
  );
  const wb = buildCommitteeWorkbook(candidates, scopedLogs);
  const safeNeed = (needCode || 'Necesidad')
    .replace(/[^\w-]/g, '_')
    .slice(0, 36);
  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Evaluacion_Necesidad_${safeNeed}_${dateStamp}.xlsx`);
};

