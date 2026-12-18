import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { NO_CUMPLE_CAUSALS_CATALOG } from '../data/normativa2027';
import {
  GUIDE_CHAPTERS_2027,
  GUIDE_FAQ_2027,
  GUIDE_INTRO_2027,
  USER_ROLES_OVERVIEW,
} from '../data/userGuide2027';
import { renderGuideScreenshotDataUrl } from './guideScreenshotRenderer';

const SENA_NAVY: [number, number, number] = [0, 50, 77];
const SENA_GREEN: [number, number, number] = [57, 169, 0];
const SENA_GREEN_DARK: [number, number, number] = [45, 134, 0];
const SLATE_TEXT: [number, number, number] = [15, 23, 42];
const MUTED_TEXT: [number, number, number] = [71, 85, 105];
const BORDER_LIGHT: [number, number, number] = [203, 213, 225];

const drawRunningHeader = (doc: jsPDF, sectionTitle: string) => {
  doc.setFillColor(...SENA_GREEN);
  doc.circle(18, 12.5, 3.6, 'F');
  doc.setFillColor(255, 255, 255);
  doc.circle(18, 11.4, 0.9, 'F');
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.6);
  doc.line(18, 12.6, 16.2, 14.8);
  doc.line(18, 12.6, 19.8, 14.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...SENA_NAVY);
  doc.text('SENA REGIONAL HUILA · MANUAL DE USUARIO INSTRUSENA 2027', 25, 11.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED_TEXT);
  doc.text(sectionTitle, 25, 15.6);

  doc.setDrawColor(...BORDER_LIGHT);
  doc.setLineWidth(0.35);
  doc.line(14, 19, 196, 19);
};

export const generateUserGuidePdf = async () => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const generatedDate = new Date().toLocaleDateString('es-CO', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  // =========================================================================
  // PAGE 1: INSTITUTIONAL COVER + PURPOSE ("¿PARA QUÉ SIRVE?") + ROLES
  // =========================================================================
  doc.setFillColor(...SENA_NAVY);
  doc.rect(0, 0, 210, 56, 'F');
  doc.setFillColor(...SENA_GREEN);
  doc.rect(0, 56, 210, 2.5, 'F');

  // Emblem
  doc.setFillColor(...SENA_GREEN);
  doc.circle(23, 24, 7.5, 'F');
  doc.setFillColor(255, 255, 255);
  doc.circle(23, 21.6, 1.9, 'F');
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(1.1);
  doc.line(23, 24.4, 19.3, 28.8);
  doc.line(23, 24.4, 26.7, 28.8);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('SERVICIO NACIONAL DE APRENDIZAJE — SENA REGIONAL HUILA', 36, 18);

  doc.setFontSize(18);
  doc.text('MANUAL DE USUARIO PASO A PASO', 36, 28);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(203, 238, 194);
  doc.text('InstruSENA 2027 · Banco de Instructores Vigencia 2027', 36, 36);

  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(
    `Circular 3-2026-000216 · Etapa Verificación y Preselección (09–20 dic 2026) · Generado: ${generatedDate}`,
    36,
    45
  );

  // Opening section: ¿Para qué sirve InstruSENA 2027?
  let y = 68;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...SENA_NAVY);
  doc.text('1. ¿PARA QUÉ SIRVE INSTRUSENA 2027?', 14, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...SLATE_TEXT);
  const leadLines = doc.splitTextToSize(GUIDE_INTRO_2027.lead, 182);
  doc.text(leadLines, 14, y);
  y += leadLines.length * 4.4 + 3;

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.5);
  doc.setTextColor(...SENA_GREEN_DARK);
  const stageLines = doc.splitTextToSize(GUIDE_INTRO_2027.stageNote, 182);
  doc.text(stageLines, 14, y);
  y += stageLines.length * 4.2 + 5;

  // 4-step journey table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...SENA_NAVY);
  doc.text('RECORRIDO GENERAL EN 4 PASOS', 14, y);

  autoTable(doc, {
    startY: y + 3,
    head: [['PASO', 'ETAPA EN LA WEB APP', 'QUÉ SE REALIZA']],
    body: GUIDE_INTRO_2027.fourStepJourney.map((item) => [
      item.step,
      item.title,
      item.detail,
    ]),
    theme: 'grid',
    styles: { fontSize: 8, textColor: SLATE_TEXT, cellPadding: 2.4 },
    headStyles: { fillColor: SENA_NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 14, halign: 'center', fontStyle: 'bold', textColor: SENA_GREEN_DARK },
      1: { cellWidth: 48, fontStyle: 'bold' },
    },
  });

  y = (doc as any).lastAutoTable.finalY + 7;

  // General role responsibilities table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...SENA_NAVY);
  doc.text('2. RESPONSABILIDADES POR PERFIL DE USUARIO (VISTA GENERAL)', 14, y);

  autoTable(doc, {
    startY: y + 3,
    head: [['PERFIL', 'ACTIVIDADES PRINCIPALES', 'MÓDULOS CLAVE', 'ENTREGABLE']],
    body: USER_ROLES_OVERVIEW.map((r) => [
      r.role,
      r.focus,
      r.primaryModules,
      r.keyDeliverable,
    ]),
    theme: 'grid',
    styles: { fontSize: 7.6, textColor: SLATE_TEXT, cellPadding: 2.3 },
    headStyles: { fillColor: SENA_NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: 'bold' },
      2: { cellWidth: 32 },
      3: { cellWidth: 38 },
    },
  });

  // =========================================================================
  // CHAPTERS 01 TO 05 — WITH HIGH-DPI NUMBERED SCREENSHOTS
  // =========================================================================
  for (const chapter of GUIDE_CHAPTERS_2027) {
    doc.addPage();
    drawRunningHeader(doc, `Capítulo ${chapter.number} · ${chapter.title}`);

    let cy = 26;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...SENA_NAVY);
    doc.text(`${chapter.number}. ${chapter.title.toUpperCase()}`, 14, cy);
    cy += 5.5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...SLATE_TEXT);
    const sumLines = doc.splitTextToSize(chapter.summary, 182);
    doc.text(sumLines, 14, cy);
    cy += sumLines.length * 4 + 3;

    // Render crisp PNG screenshot with numbered callout pins burned in
    const imgDataUrl = renderGuideScreenshotDataUrl(
      chapter.screenshotKey,
      chapter.steps,
      true
    );
    if (imgDataUrl) {
      const imgW = 182;
      const imgH = (imgW * 920) / 1600; // exact aspect ratio (~104.65mm)
      doc.addImage(imgDataUrl, 'PNG', 14, cy, imgW, imgH, undefined, 'FAST');
      cy += imgH + 3.5;

      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.5);
      doc.setTextColor(...MUTED_TEXT);
      const capLines = doc.splitTextToSize(
        `Ilustración ${chapter.number}: ${chapter.screenshotCaption}`,
        182
      );
      doc.text(capLines, 14, cy);
      cy += capLines.length * 3.5 + 3.5;
    }

    // Steps table synced with numbered pins on screenshot
    autoTable(doc, {
      startY: cy,
      head: [['PIN', 'OPCIÓN / CONTROL', 'QUÉ HACER PASO A PASO', 'PARA QUÉ SIRVE']],
      body: chapter.steps.map((s) => [
        String(s.number),
        s.title,
        s.whatToDo,
        s.whyItMatters,
      ]),
      theme: 'grid',
      styles: { fontSize: 7.5, textColor: SLATE_TEXT, cellPadding: 2.2 },
      headStyles: { fillColor: SENA_NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center', fontStyle: 'bold', textColor: SENA_GREEN_DARK },
        1: { cellWidth: 38, fontStyle: 'bold' },
        2: { cellWidth: 74 },
        3: { cellWidth: 60 },
      },
      didDrawPage: () => {
        drawRunningHeader(doc, `Capítulo ${chapter.number} · ${chapter.title}`);
      },
      margin: { top: 24, bottom: 16 },
    });

    const afterStepsY = (doc as any).lastAutoTable.finalY + 5;
    autoTable(doc, {
      startY: afterStepsY > 250 ? 24 : afterStepsY,
      head: [['CONSEJOS PRÁCTICOS', 'QUÉ EVITAR']],
      body: [
        [
          chapter.practicalTips.map((t) => `• ${t}`).join('\n'),
          chapter.commonMistakes.map((m) => `• ${m}`).join('\n'),
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 7.5, textColor: SLATE_TEXT, cellPadding: 2.6 },
      headStyles: { fillColor: [241, 245, 249], textColor: SENA_NAVY, fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 91 },
        1: { cellWidth: 91 },
      },
      didDrawPage: () => {
        drawRunningHeader(doc, `Capítulo ${chapter.number} · ${chapter.title}`);
      },
      margin: { top: 24, bottom: 16 },
    });
  }

  // =========================================================================
  // ANNEXES PAGE: CAUSALS C-01..C-06, PRELATION g.1/g.2/g.3 + 36H RULES + FAQ
  // =========================================================================
  doc.addPage();
  drawRunningHeader(doc, 'Anexos Operativos · Causales APE, Prelación 216 y Preguntas Frecuentes');

  let ay = 26;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...SENA_NAVY);
  doc.text('ANEXO A. CATÁLOGO DE CAUSALES TIPIFICADAS NO CUMPLE (APE 2027)', 14, ay);

  autoTable(doc, {
    startY: ay + 3,
    head: [['CÓDIGO', 'CATEGORÍA OFICIAL', 'TEXTO MODELO PARA REGISTRAR EN APE']],
    body: NO_CUMPLE_CAUSALS_CATALOG.map((c) => [c.code, c.title, c.formalTemplate]),
    theme: 'grid',
    styles: { fontSize: 7.4, textColor: SLATE_TEXT, cellPadding: 2.2 },
    headStyles: { fillColor: SENA_NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 16, halign: 'center', fontStyle: 'bold', textColor: [185, 28, 28] },
      1: { cellWidth: 46, fontStyle: 'bold' },
    },
    didDrawPage: () => {
      drawRunningHeader(doc, 'Anexos Operativos · Causales APE, Prelación 216 y FAQ');
    },
    margin: { top: 24, bottom: 16 },
  });

  ay = (doc as any).lastAutoTable.finalY + 7;
  if (ay > 225) {
    doc.addPage();
    drawRunningHeader(doc, 'Anexos Operativos · Prelación Circular 216 y Preguntas Frecuentes');
    ay = 26;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...SENA_NAVY);
  doc.text('ANEXO B. ORDEN DE PRELACIÓN (LIT. g) Y VENTANA DE 36 HORAS (LIT. i)', 14, ay);

  autoTable(doc, {
    startY: ay + 3,
    head: [['REGLA', 'DESCRIPCIÓN OPERATIVA OBLIGATORIA (CIRCULAR 3-2026-000216)']],
    body: [
      [
        'Prioridad g.1',
        'Aspirantes con protección constitucional especial que venían contratados en 2026 (Circular 246 del 4/11/2025), siempre que cumplan el perfil y requisitos del Literal j.',
      ],
      [
        'Prioridad g.2',
        'Curvas de aprendizaje: más de diez (10) años de experiencia en el modelo pedagógico institucional SENA, máquinas, simuladores, laboratorios y ambientes especializados. En empate, prima la mayor experiencia específica.',
      ],
      [
        'Prioridad g.3',
        'Criterios objetivos definidos por la Dirección de Formación Profesional del SENA.',
      ],
      [
        'Ventana de 36 horas',
        'Al marcar "Preseleccionado", el aspirante dispone de 36 horas subsiguientes a la notificación para aceptar en correo o APE. Si no acepta, regresa automáticamente a "Cumple". Solo procede re-notificación por fuerza mayor atribuible exclusivamente al SENA.',
      ],
    ],
    theme: 'grid',
    styles: { fontSize: 7.5, textColor: SLATE_TEXT, cellPadding: 2.3 },
    headStyles: { fillColor: SENA_NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: 'bold', textColor: SENA_GREEN_DARK },
    },
    didDrawPage: () => {
      drawRunningHeader(doc, 'Anexos Operativos · Prelación Circular 216 y FAQ');
    },
    margin: { top: 24, bottom: 16 },
  });

  ay = (doc as any).lastAutoTable.finalY + 7;
  if (ay > 220) {
    doc.addPage();
    drawRunningHeader(doc, 'Anexo C · Preguntas Frecuentes');
    ay = 26;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...SENA_NAVY);
  doc.text('ANEXO C. PREGUNTAS FRECUENTES (GUÍA RÁPIDA)', 14, ay);

  autoTable(doc, {
    startY: ay + 3,
    head: [['PREGUNTA FRECUENTE', 'RESPUESTA PRÁCTICA']],
    body: GUIDE_FAQ_2027.map((f) => [f.question, f.answer]),
    theme: 'grid',
    styles: { fontSize: 7.5, textColor: SLATE_TEXT, cellPadding: 2.4 },
    headStyles: { fillColor: SENA_NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: 'bold' },
    },
    didDrawPage: () => {
      drawRunningHeader(doc, 'Anexo C · Preguntas Frecuentes');
    },
    margin: { top: 24, bottom: 16 },
  });

  // Add page numbers footer on all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...BORDER_LIGHT);
    doc.setLineWidth(0.3);
    doc.line(14, 286, 196, 286);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED_TEXT);
    doc.text(
      'SENA Regional Huila · Manual de Usuario InstruSENA 2027 · Circular 3-2026-000216',
      14,
      290.5
    );
    doc.text(`Página ${p} de ${totalPages}`, 196, 290.5, { align: 'right' });
  }

  doc.save('Manual_Uso_InstruSENA_2027_Regional_Huila.pdf');
};
