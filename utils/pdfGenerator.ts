import { jsPDF } from 'jspdf';
import autoTable, { type UserOptions } from 'jspdf-autotable';
import { PROGRAM_LEVEL_LABELS } from '../data/normativa2027';
import type {
  CandidateProfile,
  CommitteeCandidateRecord,
  CorroborationLogEntry,
  EvaluatorIdentity,
  EvaluationResult,
  RevisionResult,
} from '../types';
import {
  deduplicateEducationItems,
  deduplicateExperienceCollections,
} from './experienceDeduplicator';
import {
  calculateNetDuration,
  resolveQualifyingTitleCutoff,
} from './deterministicExperienceEngine';

const SENA_NAVY: [number, number, number] = [0, 50, 77];
const SENA_GREEN: [number, number, number] = [57, 169, 0];
const SLATE_TEXT: [number, number, number] = [15, 23, 42];
const MUTED_TEXT: [number, number, number] = [71, 85, 105];

// Unified A4 safety margins (mm)
const MARGIN_LEFT = 16;
const MARGIN_RIGHT = 16;
const MARGIN_TOP = 18;
const MARGIN_BOTTOM = 24; // Reserves 24mm at bottom so content never touches footer or page edge

const repairLatin1Utf8Mojibake = (input: string): string => {
  if (!/[ÃÂâ]/.test(input)) return input;
  return input.replace(
    /(?:Ã[\u0080-\u00BF]|Â[\u0080-\u00BF]|â[\u0080-\u00BF]{2})/g,
    (seq) => {
      try {
        const bytes = Uint8Array.from(seq, (ch) => ch.charCodeAt(0));
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        return seq;
      }
    }
  );
};

/**
 * Normalizes text for jsPDF Helvetica (WinAnsi): repairs UTF-8-as-Latin1 mojibake
 * from multipart filenames, strips leaked schema tokens, and converts unsupported Unicode glyphs.
 */
const sanitizePdfText = (value?: string | number | null): string => {
  if (value === null || value === undefined) return '';
  const text = repairLatin1Utf8Mojibake(String(value));

  return text
    .replace(/\(\s*[a-zA-Z0-9_]+\.[a-zA-Z0-9_]+\s*=\s*[^)]+\)/g, '')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u00A0/g, ' ')
    .replace(/\t/g, '  ')
    .replace(/\r\n/g, '\n')
    .replace(/ +([.,;:])/g, '$1')
    .replace(/[ ]{2,}/g, ' ')
    .trim();
};

/**
 * Paginated layout cursor that enforces horizontal and vertical safety margins
 * on every line, box, heading, and table — automatically inserting page breaks
 * whenever remaining vertical space is insufficient.
 */
class PdfCursor {
  readonly doc: jsPDF;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly contentWidth: number;
  readonly maxY: number;
  y: number;

  constructor(doc: jsPDF, initialY = MARGIN_TOP) {
    this.doc = doc;
    this.pageWidth = doc.internal.pageSize.getWidth();
    this.pageHeight = doc.internal.pageSize.getHeight();
    this.contentWidth = this.pageWidth - MARGIN_LEFT - MARGIN_RIGHT;
    this.maxY = this.pageHeight - MARGIN_BOTTOM;
    this.y = initialY;
  }

  newPage() {
    this.doc.addPage();
    this.y = MARGIN_TOP;
  }

  remainingHeight(): number {
    return this.maxY - this.y;
  }

  ensureSpace(requiredHeight: number) {
    if (this.y + requiredHeight > this.maxY && this.y > MARGIN_TOP + 1) {
      this.newPage();
    }
  }

  measureText(
    rawText: string,
    options: {
      fontSize: number;
      fontStyle?: 'normal' | 'bold' | 'italic';
      maxWidth?: number;
      lineHeight?: number;
    }
  ): { lines: string[]; lineHeight: number; totalHeight: number } {
    const clean = sanitizePdfText(rawText);
    const fontStyle = options.fontStyle || 'normal';
    const maxWidth = options.maxWidth ?? this.contentWidth;
    const lineHeight = options.lineHeight ?? options.fontSize * 0.48;
    this.doc.setFont('helvetica', fontStyle);
    this.doc.setFontSize(options.fontSize);
    const lines = clean ? (this.doc.splitTextToSize(clean, maxWidth) as string[]) : [];
    return {
      lines,
      lineHeight,
      totalHeight: lines.length * lineHeight,
    };
  }

  writeWrappedBlock(
    rawText: string,
    options: {
      fontSize?: number;
      fontStyle?: 'normal' | 'bold' | 'italic';
      color?: [number, number, number];
      indent?: number;
      lineHeight?: number;
      spacingAfter?: number;
      keepTogether?: boolean;
      bulletPrefix?: string;
    } = {}
  ) {
    const clean = sanitizePdfText(rawText);
    if (!clean) return;

    const fontSize = options.fontSize ?? 8;
    const fontStyle = options.fontStyle ?? 'normal';
    const color = options.color ?? SLATE_TEXT;
    const indent = options.indent ?? 0;
    const bulletPrefix = options.bulletPrefix || '';
    const bulletOffset = bulletPrefix ? 3.5 : 0;
    const availableWidth = Math.max(20, this.contentWidth - indent - bulletOffset);
    const lineHeight = options.lineHeight ?? Math.max(3.6, fontSize * 0.49);
    const spacingAfter = options.spacingAfter ?? 2.5;

    const { lines, totalHeight } = this.measureText(clean, {
      fontSize,
      fontStyle,
      maxWidth: availableWidth,
      lineHeight,
    });
    if (lines.length === 0) return;

    const usablePageHeight = this.maxY - MARGIN_TOP;
    if (options.keepTogether && totalHeight <= usablePageHeight) {
      this.ensureSpace(totalHeight + 1);
    } else {
      // Avoid stranding a single line at the very bottom
      this.ensureSpace(Math.min(totalHeight, lineHeight * 2));
    }

    this.doc.setFont('helvetica', fontStyle);
    this.doc.setFontSize(fontSize);
    this.doc.setTextColor(...color);

    for (let i = 0; i < lines.length; i++) {
      if (this.y + lineHeight > this.maxY) {
        this.newPage();
        this.doc.setFont('helvetica', fontStyle);
        this.doc.setFontSize(fontSize);
        this.doc.setTextColor(...color);
      }
      if (i === 0 && bulletPrefix) {
        this.doc.text(bulletPrefix, MARGIN_LEFT + indent, this.y);
      }
      this.doc.text(lines[i], MARGIN_LEFT + indent + bulletOffset, this.y);
      this.y += lineHeight;
    }

    this.y += spacingAfter;
  }

  /**
   * Renders a bold section heading paired with its body text, guaranteeing that
   * the heading never appears alone at the bottom of a page and that the entire
   * block jumps to the next page when keepTogether is requested and fits on one page.
   */
  writeHeadingAndBody(
    heading: string,
    body: string,
    options: {
      headingSize?: number;
      headingColor?: [number, number, number];
      bodySize?: number;
      bodyStyle?: 'normal' | 'bold' | 'italic';
      bodyColor?: [number, number, number];
      keepTogether?: boolean;
      spacingAfter?: number;
    } = {}
  ) {
    const headingSize = options.headingSize ?? 8.3;
    const bodySize = options.bodySize ?? 7.9;
    const headingLineHeight = Math.max(3.9, headingSize * 0.5);
    const bodyLineHeight = Math.max(3.7, bodySize * 0.49);

    const headingMeasured = this.measureText(heading, {
      fontSize: headingSize,
      fontStyle: 'bold',
      lineHeight: headingLineHeight,
    });
    const bodyMeasured = this.measureText(body, {
      fontSize: bodySize,
      fontStyle: options.bodyStyle ?? 'normal',
      lineHeight: bodyLineHeight,
    });

    const usablePageHeight = this.maxY - MARGIN_TOP;
    const fullHeight = headingMeasured.totalHeight + 1.5 + bodyMeasured.totalHeight;
    const minNeeded =
      options.keepTogether && fullHeight <= usablePageHeight
        ? fullHeight
        : headingMeasured.totalHeight + 1.5 + Math.min(bodyMeasured.totalHeight, bodyLineHeight * 3);

    this.ensureSpace(minNeeded);

    this.writeWrappedBlock(heading, {
      fontSize: headingSize,
      fontStyle: 'bold',
      color: options.headingColor ?? SENA_NAVY,
      lineHeight: headingLineHeight,
      spacingAfter: 1.5,
      keepTogether: true,
    });

    this.writeWrappedBlock(body, {
      fontSize: bodySize,
      fontStyle: options.bodyStyle ?? 'normal',
      color: options.bodyColor ?? SLATE_TEXT,
      lineHeight: bodyLineHeight,
      spacingAfter: options.spacingAfter ?? 4.5,
      keepTogether: options.keepTogether && bodyMeasured.totalHeight <= usablePageHeight,
    });
  }

  /**
   * Renders multi-paragraph / bulleted technical reasoning cleanly across pages.
   */
  writeStructuredReasoning(heading: string, rawReasoning: string) {
    const clean = sanitizePdfText(rawReasoning);
    if (!clean) return;

    // Normalize inline lettered lists (A) ... B) ... C) ...) onto separate lines when no newlines exist
    const formatted = clean.includes('\n')
      ? clean
      : clean
          .replace(/\s+(?=[A-F]\)\s+[A-ZÁÉÍÓÚÑ])/g, '\n• ')
          .replace(/\s+(?=Por lo anterior,|En conclusión,|En consecuencia,)/gi, '\n');

    const paragraphs = formatted
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    // Ensure section heading + substantial opening lines stay together (min 34mm or jump cleanly to next page)
    const firstPara = paragraphs[0] || '';
    const headingH = this.measureText(heading, { fontSize: 8.3, fontStyle: 'bold' }).totalHeight;
    const firstParaH = Math.min(
      26,
      this.measureText(firstPara, { fontSize: 7.9, fontStyle: 'normal' }).totalHeight
    );
    this.ensureSpace(Math.max(34, headingH + 2 + firstParaH));

    this.writeWrappedBlock(heading, {
      fontSize: 8.3,
      fontStyle: 'bold',
      color: SENA_NAVY,
      spacingAfter: 2,
      keepTogether: true,
    });

    for (const para of paragraphs) {
      const isBullet = /^[•\-*]\s+/.test(para);
      const textBody = isBullet ? para.replace(/^[•\-*]\s+/, '').trim() : para;
      this.writeWrappedBlock(textBody, {
        fontSize: 7.9,
        fontStyle: 'normal',
        color: SLATE_TEXT,
        indent: isBullet ? 2 : 0,
        bulletPrefix: isBullet ? '•' : '',
        lineHeight: 3.85,
        spacingAfter: isBullet ? 2.2 : 2.6,
        keepTogether: textBody.length < 380,
      });
    }

    this.y += 2;
  }

  /**
   * Draws a verdict banner together with its optional rejection causal block so
   * they never split awkwardly or clip at the bottom edge of a page.
   */
  writeVerdictAndCausal(params: {
    bannerText: string;
    isPass: boolean;
    causalHeading?: string;
    causalBody?: string;
  }) {
    const bannerHeight = 11;
    let combinedHeight = bannerHeight + 4;

    if (params.causalHeading && params.causalBody) {
      const hMeas = this.measureText(params.causalHeading, {
        fontSize: 8.2,
        fontStyle: 'bold',
        lineHeight: 4.1,
      });
      const bMeas = this.measureText(params.causalBody, {
        fontSize: 7.9,
        fontStyle: 'normal',
        lineHeight: 3.85,
      });
      combinedHeight += hMeas.totalHeight + 1.5 + bMeas.totalHeight + 4;
    }

    const usablePageHeight = this.maxY - MARGIN_TOP;
    if (combinedHeight <= usablePageHeight) {
      this.ensureSpace(combinedHeight);
    } else {
      // At least keep banner + heading + 4 lines of causal together on the next page
      this.ensureSpace(bannerHeight + 28);
    }

    const { isPass } = params;
    this.doc.setFillColor(isPass ? 236 : 254, isPass ? 253 : 242, isPass ? 245 : 242);
    this.doc.setDrawColor(isPass ? 22 : 220, isPass ? 163 : 38, isPass ? 74 : 38);
    this.doc.setLineWidth(0.45);
    this.doc.rect(MARGIN_LEFT, this.y, this.contentWidth, bannerHeight, 'FD');

    this.doc.setTextColor(isPass ? 22 : 185, isPass ? 101 : 28, isPass ? 52 : 28);
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(9.8);
    this.doc.text(sanitizePdfText(params.bannerText), this.pageWidth / 2, this.y + 7, {
      align: 'center',
    });

    this.y += bannerHeight + 5;

    if (params.causalHeading && params.causalBody) {
      this.writeHeadingAndBody(params.causalHeading, params.causalBody, {
        headingSize: 8.2,
        headingColor: [153, 27, 27],
        bodySize: 7.9,
        bodyColor: SLATE_TEXT,
        keepTogether: true,
        spacingAfter: 4.5,
      });
    }
  }

  /**
   * Draws an optional section heading followed by an autoTable that strictly respects
   * all four safety margins and repeats headers on page breaks.
   */
  runTable(
    heading: string | null,
    tableConfig: Omit<UserOptions, 'startY' | 'margin' | 'tableWidth'>,
    spacingAfter = 6
  ) {
    const minSpace = heading ? 36 : 24;
    this.ensureSpace(minSpace);

    if (heading) {
      this.writeWrappedBlock(heading, {
        fontSize: 8.3,
        fontStyle: 'bold',
        color: SENA_NAVY,
        spacingAfter: 2,
        keepTogether: true,
      });
    }

    const sanitizedHead = Array.isArray(tableConfig.head)
      ? tableConfig.head.map((row) =>
          Array.isArray(row) ? row.map((cell) => (typeof cell === 'string' ? sanitizePdfText(cell) : cell)) : row
        )
      : tableConfig.head;

    const sanitizedBody = Array.isArray(tableConfig.body)
      ? tableConfig.body.map((row) =>
          Array.isArray(row)
            ? row.map((cell) =>
                typeof cell === 'string' || typeof cell === 'number'
                  ? sanitizePdfText(cell)
                  : cell
              )
            : row
        )
      : tableConfig.body;

    autoTable(this.doc, {
      ...tableConfig,
      head: sanitizedHead,
      body: sanitizedBody,
      startY: this.y,
      margin: {
        top: MARGIN_TOP,
        right: MARGIN_RIGHT,
        bottom: MARGIN_BOTTOM,
        left: MARGIN_LEFT,
      },
      tableWidth: this.contentWidth,
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      styles: {
        overflow: 'linebreak',
        cellPadding: 2,
        textColor: SLATE_TEXT,
        ...(tableConfig.styles || {}),
      },
      headStyles: {
        fillColor: SENA_NAVY,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        ...(tableConfig.headStyles || {}),
      },
    });

    const finalY = (this.doc as any).lastAutoTable?.finalY ?? this.y;
    this.y = finalY + spacingAfter;
  }
}

const drawInstitutionalHeader = (
  doc: jsPDF,
  titleLines: string[],
  subtitle: string
): number => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const rightEdge = pageWidth - MARGIN_RIGHT;

  // SENA emblem aligned inside left safety margin
  doc.setFillColor(...SENA_GREEN);
  doc.circle(MARGIN_LEFT + 7, 17, 5.2, 'F');
  doc.setFillColor(255, 255, 255);
  doc.circle(MARGIN_LEFT + 7, 15.2, 1.35, 'F');
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.85);
  doc.line(MARGIN_LEFT + 7, 17.2, MARGIN_LEFT + 4.3, 20.2);
  doc.line(MARGIN_LEFT + 7, 17.2, MARGIN_LEFT + 9.7, 20.2);

  doc.setTextColor(...SENA_NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.8);
  titleLines.forEach((line, idx) => {
    doc.text(sanitizePdfText(line), pageWidth / 2, 13 + idx * 4.7, { align: 'center' });
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...MUTED_TEXT);
  doc.text(sanitizePdfText(subtitle), pageWidth / 2, 13 + titleLines.length * 4.7 + 1, {
    align: 'center',
  });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(MARGIN_LEFT, 33, rightEdge, 33);

  doc.setFontSize(7.4);
  doc.setTextColor(...MUTED_TEXT);
  doc.text(`Fecha de generación: ${new Date().toLocaleDateString('es-CO')}`, rightEdge, 38, {
    align: 'right',
  });
  doc.text(
    'Etapa: Verificación y Preselección (09–20 dic 2026) · Circular 3-2026-000216',
    MARGIN_LEFT,
    38
  );

  return 44;
};

const addInstitutionalFooters = (doc: jsPDF, leftLabel: string) => {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const rightEdge = pageWidth - MARGIN_RIGHT;
  const lineY = pageHeight - 14;
  const textY = pageHeight - 9.5;

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(MARGIN_LEFT, lineY, rightEdge, lineY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...MUTED_TEXT);
    doc.text(sanitizePdfText(leftLabel), MARGIN_LEFT, textY);
    doc.text(`Página ${i} de ${totalPages}`, rightEdge, textY, { align: 'right' });
  }
};

const appendCorroborationAndSignatures = (
  cursor: PdfCursor,
  corroborationLogs?: CorroborationLogEntry[],
  evaluator?: EvaluatorIdentity
) => {
  const evalResponsible = evaluator?.name?.trim() || 'Comité Evaluador';

  if (corroborationLogs && corroborationLogs.length > 0) {
    cursor.runTable(
      'CONSTANCIA DE VERIFICACIÓN DE AUTENTICIDAD — DIRECTIVA 022/2026 PGN (NUM. 4):',
      {
        head: [['FECHA', 'FUENTE / ENTIDAD', 'CANAL', 'RESULTADO', 'RESPONSABLE', 'CONTACTO / NOTA']],
        body: corroborationLogs.map((log) => [
          new Date(log.loggedAt).toLocaleDateString('es-CO'),
          log.entityName,
          log.channel,
          log.outcome,
          evalResponsible,
          [log.contactedPerson, log.notes].filter(Boolean).join(' — ') || '—',
        ]),
        theme: 'grid',
        styles: { fontSize: 6.7, cellPadding: 1.9 },
        columnStyles: {
          0: { cellWidth: 18 },
          1: { cellWidth: 34 },
          2: { cellWidth: 24 },
          3: { cellWidth: 28 },
          4: { cellWidth: 28 },
          5: { cellWidth: 46 },
        },
      },
      5
    );

    const hasInconsistencyLog = corroborationLogs.some(
      (l) => l.outcome === 'Inconsistencia / Alerta'
    );
    if (hasInconsistencyLog) {
      cursor.writeWrappedBlock(
        'Garantía de Debido Proceso (Numeral Noveno, Directiva 022/2026 PGN · Arts. 29 y 83 C.P.): Las inconsistencias documentales registradas exigen solicitud de aclaración al emisor y oportunidad de pronunciamiento del aspirante; no equivalen por sí solas a declaración de falsedad ni a decisión desfavorable automática.',
        {
          fontSize: 7.2,
          fontStyle: 'italic',
          color: MUTED_TEXT,
          lineHeight: 3.5,
          spacingAfter: 5,
          keepTogether: true,
        }
      );
    }
  }

  // Reserve 34mm for the complete dual signature block so it never clips into the footer
  cursor.ensureSpace(34);
  const y = cursor.y + 4;
  const doc = cursor.doc;
  const leftCenter = MARGIN_LEFT + 40;
  const rightCenter = cursor.pageWidth - MARGIN_RIGHT - 40;

  const evalName = sanitizePdfText(evaluator?.name?.trim());
  const evalRole = sanitizePdfText(
    evaluator?.role?.trim() || 'EVALUADOR DESIGNADO — COMITÉ VERIFICADOR'
  );

  if (evalName) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...SENA_NAVY);
    doc.text(evalName.toUpperCase(), leftCenter, y + 9.5, { align: 'center', maxWidth: 74 });
  }

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  doc.line(MARGIN_LEFT + 3, y + 13, MARGIN_LEFT + 77, y + 13);
  doc.line(cursor.pageWidth - MARGIN_RIGHT - 77, y + 13, cursor.pageWidth - MARGIN_RIGHT - 3, y + 13);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(...SLATE_TEXT);
  doc.text(evalRole.toUpperCase(), leftCenter, y + 18, { align: 'center', maxWidth: 74 });
  doc.text('Vo.Bo. SUBDIRECCIÓN / COORDINACIÓN ACADÉMICA', rightCenter, y + 18, {
    align: 'center',
    maxWidth: 74,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.9);
  doc.setTextColor(...MUTED_TEXT);
  doc.text(
    evalName
      ? 'SENA Regional Huila · Banco de Instructores 2027'
      : 'Nombre y firma por diligenciar · SENA Regional Huila 2027',
    leftCenter,
    y + 22.5,
    { align: 'center' }
  );
  doc.text('SENA Regional Huila · Vigencia 2027', rightCenter, y + 22.5, { align: 'center' });

  cursor.y = y + 26;
};

const formatCurrencyCOP = (value: number | null) => {
  if (value === null || !Number.isFinite(value)) return 'Según tabla vigente 2027';
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(value);
};

const parseFlexibleSortDate = (dateStr: string): number => {
  if (!dateStr) return 0;
  if (/actual|vigente|presente/i.test(dateStr)) return Date.now();
  const parts = dateStr.split(/[-/]/).map(Number);
  if (parts.length === 3) {
    if (parts[0] > 1900) return new Date(parts[0], parts[1] - 1, parts[2]).getTime();
    return new Date(parts[2], parts[1] - 1, parts[0]).getTime();
  }
  return 0;
};

export const generateSenaPdf = async (
  candidate: CandidateProfile,
  result: EvaluationResult,
  profileText: string,
  corroborationLogs?: CorroborationLogEntry[],
  evaluator?: EvaluatorIdentity
) => {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  const startY = drawInstitutionalHeader(
    doc,
    [
      'ANEXO A ESTUDIO PREVIO — VIGENCIA 2027',
      'VERIFICACIÓN DE REQUISITOS DE IDONEIDAD Y EXPERIENCIA DE INSTRUCTORES',
      'SENA REGIONAL HUILA',
    ],
    'Banco de Instructores 2027 · Circular 3-2026-000216 del 29 de octubre de 2026'
  );

  const cursor = new PdfCursor(doc, startY);

  cursor.runTable(
    null,
    {
      head: [['DATOS DEL ASPIRANTE Y MODALIDAD CONTRACTUAL 2027', 'DETALLE']],
      body: [
        ['Aspirante', candidate.name.toUpperCase()],
        ['Identificación', candidate.documentId || 'No informada'],
        ['Necesidad / Código Perfil', candidate.needCode || 'No especificado'],
        [
          'Nivel Formativo a Orientar',
          PROGRAM_LEVEL_LABELS[candidate.programLevel] || candidate.programLevel,
        ],
        ['Regional', 'SENA REGIONAL HUILA'],
        ['Modalidad 2027', result.modalityCalculation?.label || candidate.contractModality],
        [
          'Reconocimiento Tarifario',
          result.modalityCalculation?.feePercentage
            ? `Hasta ${result.modalityCalculation.feePercentage}% (${formatCurrencyCOP(
                result.modalityCalculation.estimatedFee
              )})`
            : formatCurrencyCOP(result.modalityCalculation?.estimatedFee ?? null),
        ],
        [
          'Validación Nivel Tecnológico',
          result.technologicalLevelCheck?.applicable
            ? `${result.technologicalLevelCheck.compliant ? 'CUMPLE' : 'NO CUMPLE'} — ${
                result.technologicalLevelCheck.explanation
              }`
            : 'No aplica (programa distinto a nivel tecnológico)',
        ],
        [
          'Prelación Circular 216 (Lit. g)',
          `${result.preselectionCriteria?.priorityTier || 'G3_CRITERIOS_OBJETIVOS'} · Matriz CIES SENA: Años = 0 | ${
            result.preselectionCriteria?.senaExperienceMonths ??
            Math.floor((result.preselectionCriteria?.senaExperienceYears ?? 0) * 12)
          } meses | ${
            result.preselectionCriteria?.senaExperienceDays ?? 0
          } días (equiv. ${
            result.preselectionCriteria?.senaExperienceYears ?? 0
          } años) · ${result.preselectionCriteria?.prioritySummary || ''}`,
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 7.9, cellPadding: 2.2 },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 54 },
        1: { cellWidth: 124 },
      },
    },
    6
  );

  if (profileText?.trim()) {
    cursor.writeHeadingAndBody(
      'PERFIL DEL DISEÑO CURRICULAR / ESTUDIO PREVIO',
      profileText,
      {
        headingSize: 8.3,
        bodySize: 7.7,
        keepTogether: false,
        spacingAfter: 5,
      }
    );
  }

  const dedupPdfEdu = deduplicateEducationItems(result.educationAnalysis || []);
  const dedupPdfExp = deduplicateExperienceCollections(
    result.teachingExperience || [],
    result.professionalExperience || []
  );

  const eduRows = dedupPdfEdu.educationAnalysis.map((edu) => [
    edu.educationCategory
      ? `${edu.educationCategory}${edu.academicLevel ? ` (${edu.academicLevel})` : ''}`
      : edu.type,
    edu.title,
    edu.issuingEntity || edu.institution,
    edu.date,
    edu.sourceFileName || '—',
    `${edu.authenticityStatus || 'VERIFICABLE'} (${edu.confidenceLevel || 'ALTA'})`,
  ]);

  cursor.runTable(
    'FORMACIÓN ACADÉMICA Y CLASIFICACIÓN VRM:',
    {
      head: [
        ['CLASIFICACIÓN VRM', 'TÍTULO ACADÉMICO', 'ENTIDAD EMISORA', 'FECHA', 'ARCHIVO FUENTE', 'AUTENTICIDAD'],
      ],
      body: eduRows.length > 0 ? eduRows : [['—', 'Sin títulos registrados', '—', '—', '—', '—']],
      theme: 'grid',
      styles: { fontSize: 6.7, cellPadding: 1.9 },
      columnStyles: {
        0: { cellWidth: 28 },
        1: { cellWidth: 38 },
        2: { cellWidth: 34 },
        3: { cellWidth: 18 },
        4: { cellWidth: 32 },
        5: { cellWidth: 28 },
      },
    },
    6
  );

  const clonedPdfTeaching = dedupPdfExp.teachingExperience.map((e) => ({ ...e }));
  const clonedPdfProfessional = dedupPdfExp.professionalExperience.map((e) => ({ ...e }));
  const pdfTitleCutoff = resolveQualifyingTitleCutoff(dedupPdfEdu.educationAnalysis);
  const pdfCutoffOptions = pdfTitleCutoff
    ? {
        minQualifyingDateMs: pdfTitleCutoff.cutoffMs,
        qualifyingTitleDateLabel: pdfTitleCutoff.formattedDate,
        qualifyingTitleName: pdfTitleCutoff.title,
      }
    : undefined;

  const pdfTeachAudit = calculateNetDuration(
    clonedPdfTeaching,
    'Experiencia Docente',
    pdfCutoffOptions
  );
  const pdfProfAudit = calculateNetDuration(
    clonedPdfProfessional,
    'Experiencia Laboral',
    pdfCutoffOptions
  );
  const pdfPreGradDays =
    pdfTeachAudit.preGraduationDaysExcluded + pdfProfAudit.preGraduationDaysExcluded;

  const allExperience = [
    ...clonedPdfTeaching.map((e) => ({ ...e, tag: 'DOC' })),
    ...clonedPdfProfessional.map((e) => ({ ...e, tag: 'LAB' })),
  ].sort((a, b) => parseFlexibleSortDate(b.endDate) - parseFlexibleSortDate(a.endDate));

  const expRows = allExperience.map((exp) => [
    exp.issuingEntity || exp.company || '—',
    exp.tag,
    exp.effectiveStartDate && (exp.preGraduationDaysDiscounted || 0) > 0
      ? `${exp.startDate} (corte ${exp.effectiveStartDate})`
      : exp.startDate,
    exp.endDate,
    exp.preGraduationExcluded
      ? '0m 0d (Prev. título)'
      : `${Math.floor(exp.durationMonths || 0)}m ${Math.floor(exp.durationDays || 0)}d`,
    exp.sourceFileName || '—',
    exp.confidenceLevel || 'ALTA',
  ]);

  cursor.runTable(
    'EXPERIENCIA LABORAL Y DOCENTE VERIFICADA (SIN TRASLAPES):',
    {
      head: [['ENTIDAD EMISORA / EMPRESA', 'TIPO', 'INICIO', 'FIN', 'DURACIÓN', 'ARCHIVO FUENTE', 'CONF.']],
      body:
        expRows.length > 0
          ? expRows
          : [['Sin certificaciones detectadas', '—', '—', '—', '0m 0d', '—', '—']],
      theme: 'grid',
      styles: { fontSize: 6.8, cellPadding: 1.9 },
      columnStyles: {
        0: { cellWidth: 44 },
        1: { cellWidth: 12, halign: 'center' },
        2: { cellWidth: 19 },
        3: { cellWidth: 19 },
        4: { cellWidth: 17 },
        5: { cellWidth: 51 },
        6: { cellWidth: 16, halign: 'center' },
      },
    },
    4.5
  );

  cursor.writeWrappedBlock(
    `EXPERIENCIA NETA DOCENTE: ${pdfTeachAudit.months} meses, ${pdfTeachAudit.days} días   |   EXPERIENCIA NETA LABORAL: ${pdfProfAudit.months} meses, ${pdfProfAudit.days} días`,
    {
      fontSize: 8.3,
      fontStyle: 'bold',
      color: SLATE_TEXT,
      spacingAfter: pdfTitleCutoff ? 2 : 5,
      keepTogether: true,
    }
  );

  if (pdfTitleCutoff) {
    cursor.writeWrappedBlock(
      `Corte normativo desde fecha de titulación habilitante: ${pdfTitleCutoff.formattedDate} (${pdfTitleCutoff.title}).${
        pdfPreGradDays > 0
          ? ` Se excluyeron ${pdfPreGradDays} días ejecutados antes de la obtención del título.`
          : ' Todas las experiencias computadas son posteriores al grado.'
      }`,
      {
        fontSize: 7.4,
        fontStyle: 'italic',
        color: MUTED_TEXT,
        spacingAfter: 5,
        keepTogether: true,
      }
    );
  }

  const isPass = result.concept === 'CUMPLE';
  const codeLabel =
    !isPass && result.rejectionCausalCode && result.rejectionCausalCode !== 'NINGUNA'
      ? `[${result.rejectionCausalCode}${
          result.rejectionCausalCategory ? ` — ${result.rejectionCausalCategory}` : ''
        }]`
      : '';

  cursor.writeVerdictAndCausal({
    bannerText: `CONCEPTO FINAL BANCO DE INSTRUCTORES 2027: ${result.concept}`,
    isPass,
    causalHeading:
      !isPass && result.rejectionCausal
        ? `CAUSAL TIPIFICADA APE (CIRCULAR 216 LIT. f): ${codeLabel}`.trim()
        : undefined,
    causalBody: !isPass && result.rejectionCausal ? result.rejectionCausal : undefined,
  });

  if (result.reasoning?.trim()) {
    cursor.writeStructuredReasoning('SUSTENTACIÓN TÉCNICA DEL AUDITOR:', result.reasoning);
  }

  if (result.vrmRequirementsMatrix && result.vrmRequirementsMatrix.length > 0) {
    cursor.runTable(
      'MATRIZ VRM — VERIFICACIÓN REQUISITO A EVIDENCIA:',
      {
        head: [['CRITERIO VRM', 'REQUISITO DEL PERFIL', 'EVIDENCIA / SOPORTE', 'ESTADO']],
        body: result.vrmRequirementsMatrix.map((row) => [
          row.criterionArea,
          row.requiredCriteria,
          `${row.matchedEvidence}${row.sourceFileName ? ` [${row.sourceFileName}]` : ''}`,
          row.status === 'NO_CUMPLE' ? 'NO CUMPLE' : row.status,
        ]),
        theme: 'grid',
        styles: { fontSize: 6.7, cellPadding: 2 },
        columnStyles: {
          0: { cellWidth: 28, fontStyle: 'bold' },
          1: { cellWidth: 62 },
          2: { cellWidth: 66 },
          3: { cellWidth: 22, halign: 'center' },
        },
      },
      6
    );
  }

  if (result.apeCrossValidation && result.apeCrossValidation.length > 0) {
    cursor.runTable(
      'CONVALIDACIÓN CRUZADA (HOJA DE VIDA APE vs. SOPORTES ADJUNTOS):',
      {
        head: [['DIMENSIÓN', 'DECLARADO EN APE', 'HALLADO EN SOPORTE', 'RESULTADO']],
        body: result.apeCrossValidation.map((item) => [
          item.dimension,
          item.declaredInApe,
          `${item.foundInSupport}${item.sourceFileName ? ` [${item.sourceFileName}]` : ''}`,
          item.status,
        ]),
        theme: 'grid',
        styles: { fontSize: 6.7, cellPadding: 2 },
        columnStyles: {
          0: { cellWidth: 26, fontStyle: 'bold' },
          1: { cellWidth: 58 },
          2: { cellWidth: 68 },
          3: { cellWidth: 26, halign: 'center' },
        },
      },
      6
    );
  }

  if (result.verificationAudit) {
    const routeText = result.verificationAudit.vrmRoutingStatus
      ? ` · Ruta VRM: ${result.verificationAudit.vrmRoutingStatus.replace(/_/g, ' ')}`
      : '';
    cursor.writeWrappedBlock(
      `VERIFICACIÓN DETERMINISTA Y CITAS: Confianza ${result.verificationAudit.overallConfidence}${routeText} · Soportes citados ${result.verificationAudit.citedItemsCount}/${result.verificationAudit.totalExtractedItems} · Traslapes descontados: Doc ${result.verificationAudit.overlapDaysRemovedTeaching}d / Lab ${result.verificationAudit.overlapDaysRemovedProfessional}d`,
      {
        fontSize: 7.7,
        fontStyle: 'bold',
        color: SENA_NAVY,
        spacingAfter: 4.5,
        keepTogether: true,
      }
    );
  }

  if (result.manualOverride?.adjusted) {
    cursor.writeHeadingAndBody(
      `AJUSTE MANUAL SUPERVISADO (Concepto inicial: ${result.manualOverride.originalConcept} -> Final: ${result.concept}):`,
      `${result.manualOverride.justificationNote} (${
        result.manualOverride.adjustedBy || evaluator?.name || 'Evaluador'
      } · ${new Date(result.manualOverride.adjustedAt).toLocaleString('es-CO')})`,
      {
        headingSize: 8.1,
        headingColor: [180, 83, 9],
        bodySize: 7.8,
        bodyColor: SLATE_TEXT,
        keepTogether: true,
        spacingAfter: 5,
      }
    );
  }

  const hasAuthenticityAlert =
    (result.educationAnalysis || []).some(
      (e) => e.authenticityStatus === 'ALERTA_AUTENTICIDAD'
    ) ||
    (result.teachingExperience || []).some(
      (e) => e.authenticityStatus === 'ALERTA_AUTENTICIDAD'
    ) ||
    (result.professionalExperience || []).some(
      (e) => e.authenticityStatus === 'ALERTA_AUTENTICIDAD'
    );

  if (hasAuthenticityAlert) {
    cursor.writeWrappedBlock(
      'Nota Directiva 022/2026 PGN (Numeral Noveno · Arts. 29 y 83 C.P.): Ante las alertas de autenticidad o inconsistencias detectadas, se requiere conservar evidencias, solicitar aclaración al emisor y garantizar el derecho de contradicción del aspirante antes de adoptar determinaciones definitivas. Una inconsistencia no constituye por sí sola declaración anticipada de falsedad.',
      {
        fontSize: 7.3,
        fontStyle: 'italic',
        color: [180, 83, 9],
        lineHeight: 3.55,
        spacingAfter: 5,
        keepTogether: true,
      }
    );
  }

  appendCorroborationAndSignatures(cursor, corroborationLogs, evaluator);
  addInstitutionalFooters(
    doc,
    'SENA Regional Huila · Anexo de Idoneidad Técnica 2027 · Circular 3-2026-000216'
  );

  const safeId = (candidate.documentId || candidate.name || 'aspirante')
    .replace(/[^\w-]/g, '_')
    .slice(0, 32);
  doc.save(`Acta_Idoneidad_2027_Huila_${safeId}.pdf`);
};

export const generateRevisionPdf = async (
  result: RevisionResult,
  corroborationLogs?: CorroborationLogEntry[],
  evaluator?: EvaluatorIdentity
) => {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  const startY = drawInstitutionalHeader(
    doc,
    [
      'ACTA DE REVISIÓN DOCUMENTAL Y AUTENTICIDAD — VIGENCIA 2027',
      'LISTA DE CHEQUEO GTH-F-110 · BANCO DE INSTRUCTORES',
      'SENA REGIONAL HUILA',
    ],
    'Circular 3-2026-000216 · Directiva 022/2026 PGN · Términos de Uso (Numerales III, XI y XIII)'
  );

  const cursor = new PdfCursor(doc, startY);

  const idOk =
    result.identityVerification?.namesMatch &&
    result.identityVerification?.idsMatch;

  cursor.runTable(
    null,
    {
      head: [['VERIFICACIÓN DE IDENTIDAD Y AUTENTICIDAD', 'RESULTADO']],
      body: [
        ['Aspirante / Contratista', (result.candidateName || 'No detectado').toUpperCase()],
        ['Identificación Detectada', result.candidateId || 'No detectada'],
        ['Regional', 'SENA REGIONAL HUILA'],
        [
          'Cruce de Identidad',
          idOk
            ? 'COINCIDENTE EN TODOS LOS SOPORTES'
            : `ALERTA DE SUBSANACIÓN: ${result.identityVerification?.mismatchDetails || 'Revisar diferencias'}`,
        ],
        ['Estado General', result.overallStatus || 'Evaluado'],
        [
          'Control de Autenticidad',
          result.authenticitySummary ||
            'Revisión de encabezados y entidades emisoras completada.',
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 7.9, cellPadding: 2.2 },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 54 },
        1: { cellWidth: 124 },
      },
    },
    6
  );

  const rows = (result.checklist || []).map((item, idx) => [
    item.itemNumber ?? idx + 1,
    item.documentName,
    item.status,
    item.issuingEntity || '—',
    item.authenticityStatus || '—',
    item.observation || 'Sin observaciones',
  ]);

  cursor.runTable(
    'LISTA DE CHEQUEO DOCUMENTAL GTH-F-110:',
    {
      head: [['#', 'REQUISITO GTH-F-110', 'ESTADO', 'ENTIDAD EMISORA', 'AUTENTICIDAD', 'OBSERVACIÓN']],
      body: rows,
      theme: 'grid',
      styles: { fontSize: 6.9, cellPadding: 1.9 },
      columnStyles: {
        0: { cellWidth: 8, halign: 'center' },
        1: { cellWidth: 36 },
        2: { cellWidth: 22, halign: 'center' },
        3: { cellWidth: 31 },
        4: { cellWidth: 25 },
        5: { cellWidth: 56 },
      },
    },
    6
  );

  if (result.technicalSummary?.trim()) {
    cursor.writeHeadingAndBody(
      'RESUMEN TÉCNICO DE AUDITORÍA VIGENCIA 2027:',
      result.technicalSummary,
      {
        headingSize: 8.3,
        bodySize: 7.9,
        keepTogether: false,
        spacingAfter: 5,
      }
    );
  }

  appendCorroborationAndSignatures(cursor, corroborationLogs, evaluator);
  addInstitutionalFooters(
    doc,
    'SENA Regional Huila · Acta de Revisión Documental GTH-F-110 · Vigencia 2027'
  );

  const safeId = (result.candidateId || 'documento')
    .replace(/[^\w-]/g, '_')
    .slice(0, 32);
  doc.save(`Acta_Revision_2027_Huila_${safeId}.pdf`);
};

export const generateCommitteeCandidatePdf = async (
  record: CommitteeCandidateRecord,
  corroborationLogs?: CorroborationLogEntry[],
  evaluator?: EvaluatorIdentity
) => {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  const startY = drawInstitutionalHeader(
    doc,
    [
      'ACTA INDIVIDUAL DE VALIDACIÓN DE HOJA DE VIDA — VIGENCIA 2027',
      'COMITÉ VERIFICADOR CIES · BANCO DE INSTRUCTORES',
      'SENA REGIONAL HUILA',
    ],
    'Soporte individual para carpeta Drive "Evaluaciones PDF" · Circular 3-2026-000216'
  );

  const cursor = new PdfCursor(doc, startY);

  const senaMonths =
    record.senaExperienceMonths !== undefined
      ? record.senaExperienceMonths
      : Math.floor(((record.senaExperienceYears || 0) * 365.25) / 30);
  const senaDays =
    record.senaExperienceDays !== undefined
      ? record.senaExperienceDays
      : Math.round((record.senaExperienceYears || 0) * 365.25) % 30;

  cursor.runTable(
    null,
    {
      head: [['CAMPO DE VALIDACIÓN CIES — VIGENCIA 2027', 'REGISTRO']],
      body: [
        ['Necesidad / Vacante', record.needCode || 'Sin código asignado'],
        ['Aspirante', (record.candidateName || 'No registrado').toUpperCase()],
        ['Número de Documento (CC)', record.candidateId || 'Sin ID'],
        [
          'Nivel Formativo',
          PROGRAM_LEVEL_LABELS[record.programLevel] || record.programLevel,
        ],
        ['Concepto Técnico', record.concept],
        ['Estado Aplicativo APE', record.apeStatus],
        [
          'Experiencia SENA (Matriz CIES)',
          `Años = 0  |  Meses = ${senaMonths}  |  Días = ${senaDays}  (Equiv. ${record.senaExperienceYears ?? 0} años)`,
        ],
        [
          'Experiencia Neta Total',
          `Docente: ${record.totalTeachingMonths ?? 0} meses  |  Laboral: ${record.totalProfessionalMonths ?? 0} meses`,
        ],
        [
          'Orden de Prelación (Lit. g)',
          `${record.priorityTier}${record.priorityTieBreakNote ? ` — ${record.priorityTieBreakNote}` : ''}`,
        ],
        [
          'Revisión Documental (27 pts)',
          record.revisionCorrectCount !== undefined
            ? `${record.revisionCorrectCount} OK / ${record.revisionObservationCount ?? 0} Obs / ${record.revisionMissingCount ?? 0} Falt`
            : 'No registrada en tablero',
        ],
        [
          'Evaluador Registrado',
          record.evaluatorName
            ? `${record.evaluatorName}${record.evaluatorRole ? ` (${record.evaluatorRole})` : ''}`
            : evaluator?.name || 'Por diligenciar en firma',
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 8.1, cellPadding: 2.4 },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 58 },
        1: { cellWidth: 120 },
      },
    },
    7
  );

  const isPass = record.concept === 'CUMPLE';
  cursor.writeVerdictAndCausal({
    bannerText: `DICTAMEN COMITÉ VERIFICADOR CIES: ${record.concept}`,
    isPass,
    causalHeading:
      !isPass
        ? `CAUSAL / RAZÓN OBLIGATORIA NO CUMPLE [${record.rejectionCausalCode || 'C-01'}]:`
        : undefined,
    causalBody: !isPass
      ? record.rejectionCausal?.trim() ||
        'PENDIENTE: Diligencie la causal detallada antes de subir a la matriz consolidada.'
      : undefined,
  });

  if (record.manuallyAdjusted && record.manualOverrideNote) {
    cursor.writeHeadingAndBody(
      'CONSTANCIA DE AJUSTE MANUAL SUPERVISADO:',
      record.manualOverrideNote,
      {
        headingSize: 8,
        headingColor: [180, 83, 9],
        bodySize: 7.9,
        bodyColor: SLATE_TEXT,
        keepTogether: true,
        spacingAfter: 5,
      }
    );
  }

  const effectiveEvaluator: EvaluatorIdentity | undefined = record.evaluatorName
    ? { name: record.evaluatorName, role: record.evaluatorRole || 'Evaluador designado' }
    : evaluator;

  appendCorroborationAndSignatures(cursor, corroborationLogs, effectiveEvaluator);
  addInstitutionalFooters(
    doc,
    'SENA Regional Huila · Acta Individual Comité Verificador CIES · Vigencia 2027'
  );

  const safeNeed = (record.needCode || 'CIES').replace(/[^\w-]/g, '_').slice(0, 20);
  const safeId = (record.candidateId || record.candidateName || 'aspirante')
    .replace(/[^\w-]/g, '_')
    .slice(0, 28);
  doc.save(`Evaluacion_HV_${safeNeed}_${safeId}.pdf`);
};
