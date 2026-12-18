import type { GuideScreenshotKey, GuideStepCallout } from '../data/userGuide2027';

const W = 1600;
const H = 920;

const C = {
  bg: '#07131B',
  white: '#0C1E2B',
  pureWhite: '#FFFFFF',
  navy: '#7DD3FC',
  navySolid: '#00324D',
  navySoft: '#102A3C',
  green: '#39A900',
  greenDark: '#2D8600',
  greenText: '#4ADE80',
  greenSoft: '#0D2A1F',
  greenBorder: '#1E5631',
  amber: '#FBBF24',
  amberSoft: '#2B1F0B',
  amberBorder: '#784C0E',
  red: '#F87171',
  redSoft: '#2E1114',
  redBorder: '#7F1D1D',
  slate900: '#F1F5F9',
  slate700: '#CBD5E1',
  slate500: '#94A3B8',
  slate400: '#64748B',
  border: '#24435A',
  borderSoft: '#1B3447',
  surfaceMuted: '#091924',
};

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill = C.white,
  stroke = C.borderSoft,
  radius = 14
) {
  roundRect(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawButton(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  bg: string,
  textColor: string,
  borderColor?: string
) {
  roundRect(ctx, x, y, w, h, 9);
  ctx.fillStyle = bg;
  ctx.fill();
  if (borderColor) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.fillStyle = textColor;
  ctx.font = '600 17px "Plus Jakarta Sans", "Public Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.textAlign = 'left';
}

function drawField(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  label: string,
  value: string,
  isSelect = false
) {
  ctx.fillStyle = C.slate700;
  ctx.font = '600 15px "Public Sans", sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(label, x, y);

  roundRect(ctx, x, y + 24, w, 46, 9);
  ctx.fillStyle = C.bg;
  ctx.fill();
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = C.slate900;
  ctx.font = '500 17px "Public Sans", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x + 14, y + 48);

  if (isSelect) {
    ctx.fillStyle = C.slate500;
    ctx.font = '700 16px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('▾', x + w - 14, y + 48);
    ctx.textAlign = 'left';
  }
}

function drawTopBar(ctx: CanvasRenderingContext2D, activeIndex: number) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, 86);
  ctx.strokeStyle = C.borderSoft;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 86);
  ctx.lineTo(W, 86);
  ctx.stroke();

  // Brand
  ctx.textBaseline = 'middle';
  ctx.font = '800 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = C.pureWhite;
  ctx.fillText('InstruSENA', 56, 44);
  const wBrand = ctx.measureText('InstruSENA ').width;
  ctx.fillStyle = C.green;
  ctx.fillText('2027', 56 + wBrand, 44);

  // 5 nav links
  const tabs = [
    'Idoneidad',
    'Revisión',
    'Preselección (6)',
    'Centro Normativo',
    'Guía de Uso',
  ];
  let tx = 415;
  tabs.forEach((tab, idx) => {
    const isActive = idx === activeIndex;
    ctx.font = isActive
      ? '700 19px "Plus Jakarta Sans", sans-serif'
      : '500 19px "Public Sans", sans-serif';
    ctx.fillStyle = isActive ? C.pureWhite : C.slate500;
    ctx.fillText(tab, tx, 44);
    const tw = ctx.measureText(tab).width;
    if (isActive) {
      ctx.fillStyle = C.green;
      ctx.fillRect(tx, 81, tw, 5);
    }
    tx += tw + 44;
  });

  // Theme toggle
  drawButton(ctx, 1370, 21, 174, 44, '☀  Modo Claro', C.white, C.slate900, C.border);
}

function drawOverviewScreen(ctx: CanvasRenderingContext2D) {
  drawTopBar(ctx, 4);

  // Header strip
  ctx.fillStyle = C.slate500;
  ctx.font = '600 16px "Public Sans", sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(
    'SENA Regional Huila · Banco de Instructores 2027 · Etapa Verificación y Preselección (09–20 dic 2026)',
    56,
    118
  );
  ctx.fillStyle = C.slate900;
  ctx.font = '800 34px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Mapa Operativo Completo de InstruSENA 2027', 56, 148);

  // Left card: Flujo de un aspirante
  drawCard(ctx, 56, 218, 725, 620);
  ctx.fillStyle = C.navy;
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Recorrido Paso a Paso de cada Aspirante', 90, 250);

  const flowSteps = [
    {
      n: '01',
      t: 'Pestaña Idoneidad',
      d: 'Carga perfil curricular (Cursos Cortos / Técnico / Tecnólogo) y soportes.',
      s: 'Dictamen CUMPLE / NO CUMPLE + Causal APE (C-01..C-06)',
    },
    {
      n: '02',
      t: 'Pestaña Revisión (27 Puntos)',
      d: 'Valida identidad, fechas vigentes y autenticidad de cada certificado.',
      s: 'Clic en Entidad Emisora → Teléfonos/Correos → Bitácora',
    },
    {
      n: '03',
      t: 'Pestaña Preselección',
      d: 'Agrupa por Código de Necesidad y ordena según g.1 → g.2 → g.3.',
      s: 'Control de Estados APE y Ventana en vivo de 36 horas',
    },
    {
      n: '04',
      t: 'Pestaña Centro Normativo',
      d: 'Verifica novedades en vivo del micrositio SENA y analiza archivos.',
      s: 'Circular 3-2026-000216 · Términos de Uso · Consultor Web',
    },
  ];

  flowSteps.forEach((item, i) => {
    const sy = 304 + i * 124;
    drawCard(ctx, 90, sy, 656, 106, C.bg, C.borderSoft, 10);
    roundRect(ctx, 108, sy + 20, 48, 48, 10);
    ctx.fillStyle = i === 2 ? C.green : C.navySolid;
    ctx.fill();
    ctx.fillStyle = C.pureWhite;
    ctx.font = '700 20px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.n, 132, sy + 44);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    ctx.fillStyle = C.slate900;
    ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(item.t, 174, sy + 16);
    ctx.fillStyle = C.slate700;
    ctx.font = '400 15px "Public Sans", sans-serif';
    ctx.fillText(item.d, 174, sy + 44);
    ctx.fillStyle = C.greenText;
    ctx.font = '600 14px "IBM Plex Mono", monospace';
    ctx.fillText(item.s, 174, sy + 72);
  });

  // Right card: Guardado local y entregables
  drawCard(ctx, 816, 218, 728, 620);
  ctx.fillStyle = C.navy;
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Persistencia Local y Entregables Oficiales', 850, 250);

  // Storage box
  drawCard(ctx, 850, 304, 660, 148, C.greenSoft, C.greenBorder, 12);
  ctx.fillStyle = C.greenText;
  ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Guardado Automático en Navegador (Sin pérdida entre pestañas)', 874, 326);
  ctx.fillStyle = C.slate700;
  ctx.font = '400 16px "Public Sans", sans-serif';
  ctx.fillText('• Aspirantes evaluados se vinculan automáticamente por Cédula.', 874, 362);
  ctx.fillText('• Llamadas y correos a entidades quedan en la Bitácora persistente.', 874, 392);
  ctx.fillText('• Preferencia de Modo Claro / Modo Oscuro recordada en el equipo.', 874, 422);

  // Deliverable 1: PDF
  drawCard(ctx, 850, 476, 660, 152, C.bg, C.border, 12);
  ctx.fillStyle = C.navy;
  ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Actas PDF — SENA Regional Huila', 874, 498);
  ctx.fillStyle = C.slate700;
  ctx.font = '400 16px "Public Sans", sans-serif';
  ctx.fillText('• Acta de Idoneidad: Nivel formativo, causal APE, experiencia y firmas.', 874, 532);
  ctx.fillText('• Acta de Revisión 27 pts: Identidad, tabla de hallazgos y Bitácora.', 874, 562);
  ctx.fillText('• Manual de Usuario Completo: Guía ilustrada lista para compartir.', 874, 592);

  // Deliverable 2: Excel
  drawCard(ctx, 850, 652, 660, 152, C.bg, C.border, 12);
  ctx.fillStyle = C.navy;
  ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Matriz Consolidada Excel (.xlsx) — 3 Hojas', 874, 674);
  ctx.fillStyle = C.slate700;
  ctx.font = '400 16px "Public Sans", sans-serif';
  ctx.fillText('• Hoja 1: Preseleccion_2027 (Prelación g.1/g.2/g.3 + reloj 36h).', 874, 708);
  ctx.fillText('• Hoja 2: Causales_NO_CUMPLE (C-01..C-06 listas para cargar en APE).', 874, 738);
  ctx.fillText('• Hoja 3: Bitacora_Corroboracion (Auditoría de autenticidad).', 874, 768);
}

function drawIdoneidadScreen(ctx: CanvasRenderingContext2D) {
  drawTopBar(ctx, 0);

  // Header
  ctx.textBaseline = 'top';
  ctx.fillStyle = C.slate500;
  ctx.font = '500 15px "Public Sans", sans-serif';
  ctx.fillText(
    'Banco de Instructores 2027 · Circular 3-2026-000216 · SENA Regional Huila',
    56,
    110
  );
  ctx.fillStyle = C.slate900;
  ctx.font = '800 32px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Evaluación de Idoneidad Técnica 2027', 56, 136);

  drawButton(ctx, 1170, 130, 200, 42, 'Cargar perfil ejemplo', C.white, C.slate700, C.border);
  drawButton(ctx, 1384, 130, 160, 42, 'Limpiar formulario', C.bg, C.slate500, C.borderSoft);

  // Left Form Card
  drawCard(ctx, 56, 198, 728, 396);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('01. Datos del Aspirante y Reglas Vigencia 2027', 84, 224);

  drawField(ctx, 84, 270, 210, 'Código Necesidad', 'CIES-FC-11220159');
  drawField(ctx, 310, 270, 204, 'Documento', '1075248931');
  drawField(ctx, 530, 270, 226, 'Nombre completo *', 'Laura Rojas Vargas');

  drawField(
    ctx,
    84,
    364,
    328,
    'Nivel formativo a orientar',
    'Formación Complementaria / Cursos Cortos',
    true
  );
  drawField(
    ctx,
    428,
    364,
    328,
    'Modalidad contractual 2027',
    'Período Fijo 160 h (hasta 100%)',
    true
  );

  ctx.fillStyle = C.greenText;
  ctx.font = '600 14px "Public Sans", sans-serif';
  ctx.fillText(
    'Se valida contra Numeral 5 (Perfil Técnico del Instructor) y Alternativas 1 o 2.',
    84,
    444
  );

  drawField(ctx, 84, 480, 328, 'Tarifa mensual base 2027 (opcional)', '5.400.000');
  drawCard(ctx, 428, 502, 328, 54, C.bg, C.borderSoft, 9);
  ctx.fillStyle = C.slate700;
  ctx.font = '500 14px "Public Sans", sans-serif';
  ctx.fillText('☐ Protección Constitucional Especial (2026)', 444, 522);

  // Right Profile + Upload Card
  drawCard(ctx, 816, 198, 728, 396);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('02. Perfil del Diseño Curricular y Soportes', 844, 224);

  roundRect(ctx, 844, 266, 672, 134, 10);
  ctx.fillStyle = C.bg;
  ctx.fill();
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = C.slate700;
  ctx.font = '400 15px "Public Sans", sans-serif';
  ctx.fillText('DISEÑO DE ACCIONES DE FORMACIÓN COMPLEMENTARIA — Código: 11220159', 862, 286);
  ctx.fillText('5. PERFIL TÉCNICO DEL INSTRUCTOR — Alternativa 1: Profesional Universitario NBC...', 862, 314);
  ctx.fillText('Alternativa 2: Tecnólogo NBC + 30 meses experiencia (18 laboral + 12 docente)...', 862, 342);

  // Upload zones
  const zones = ['Títulos Académicos (2 PDF)', 'Experiencia Laboral / Docente (3 PDF)', 'Protección 2026 (0)'];
  zones.forEach((z, idx) => {
    const zx = 844 + idx * 228;
    drawCard(ctx, zx, 420, 216, 80, C.bg, C.border, 10);
    ctx.fillStyle = C.navy;
    ctx.font = '600 14px "Public Sans", sans-serif';
    ctx.fillText(z, zx + 12, 452);
  });

  drawButton(
    ctx,
    844,
    518,
    672,
    52,
    'Ejecutar Evaluación de Idoneidad 2027',
    C.greenDark,
    C.pureWhite
  );

  // Bottom Result Card
  drawCard(ctx, 56, 616, 1488, 264);
  // Status banner
  ctx.fillStyle = C.greenText;
  ctx.font = '800 26px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('CONCEPTO: CUMPLE  ·  Alternativa 1 verificada', 88, 646);
  ctx.fillStyle = C.slate500;
  ctx.font = '600 16px "IBM Plex Mono", monospace';
  ctx.fillText(
    'Prelación: g.2 Curva >10 años SENA (11.4 años)  ·  Docente: 62m  ·  Laboral: 48m  ·  Causal APE: NINGUNA',
    88,
    684
  );

  // Action buttons right
  drawButton(ctx, 974, 642, 240, 44, 'Guardar en Preselección', C.greenDark, C.pureWhite);
  drawButton(ctx, 1230, 642, 286, 44, 'Descargar Acta PDF (Huila)', C.green, C.pureWhite);

  // Entities row
  drawCard(ctx, 88, 728, 720, 124, C.bg, C.borderSoft, 10);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Entidades Emisoras Detectadas (Clic para corroborar contacto):', 108, 746);
  ctx.fillStyle = C.navy;
  ctx.font = '600 16px "Public Sans", sans-serif';
  ctx.fillText('📞 Universidad Surcolombiana — VERIFICABLE (Diploma Ingeniería)', 108, 780);
  ctx.fillText('📞 Servicio Nacional de Aprendizaje SENA — VERIFICABLE (11.4 años)', 108, 812);

  // Causal box preview
  drawCard(ctx, 834, 728, 682, 124, C.amberSoft, C.amberBorder, 10);
  ctx.fillStyle = C.amber;
  ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Si resulta NO CUMPLE: Causal Tipificada Obligatoria APE (C-01 a C-06)', 854, 746);
  ctx.fillStyle = C.slate700;
  ctx.font = '400 15px "Public Sans", sans-serif';
  ctx.fillText('Selecciona el código oficial (ej. C-02 o C-03), edita si lo deseas y pulsa', 854, 780);
  ctx.fillText('"Copiar causal" para registrarla directamente en el aplicativo APE 2027.', 854, 808);
}

function drawRevisionScreen(ctx: CanvasRenderingContext2D) {
  drawTopBar(ctx, 1);

  ctx.textBaseline = 'top';
  ctx.fillStyle = C.slate500;
  ctx.font = '500 15px "Public Sans", sans-serif';
  ctx.fillText(
    'Protocolo 27 Documentos · Verificación de Identidad y Autenticidad (Términos de Uso Num. XI)',
    56,
    110
  );
  ctx.fillStyle = C.slate900;
  ctx.font = '800 32px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Revisión Documental 2027 y Corroboración', 56, 136);

  // Left panel: Upload + Checklist
  drawCard(ctx, 56, 194, 784, 688);

  // Upload zone
  drawCard(ctx, 82, 218, 732, 100, C.bg, C.green, 12);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Cargue masivo de soportes precontractuales (18 archivos PDF listos)', 106, 240);
  drawButton(ctx, 558, 242, 234, 46, 'Iniciar Auditoría', C.greenDark, C.pureWhite);

  // Identity + Filter strip
  drawCard(ctx, 82, 338, 732, 82, C.greenSoft, C.greenBorder, 10);
  ctx.fillStyle = C.greenText;
  ctx.font = '700 17px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('✓ Identidad verificada: LAURA ROJAS VARGAS · CC 1075248931', 104, 356);
  ctx.fillStyle = C.slate700;
  ctx.font = '500 15px "IBM Plex Mono", monospace';
  ctx.fillText('Filtros:  [Todos 27]   [Correctos 22]   [Observación 3]   [Faltantes 2]   [Con Entidad]', 104, 388);

  // Table header
  ctx.fillStyle = C.surfaceMuted;
  ctx.fillRect(82, 438, 732, 38);
  ctx.fillStyle = C.slate700;
  ctx.font = '700 14px "Public Sans", sans-serif';
  ctx.fillText('#', 96, 450);
  ctx.fillText('DOCUMENTO Y ENTIDAD EMISORA (CLIC)', 138, 450);
  ctx.fillText('ESTADO', 680, 450);

  const docs = [
    { n: '01', name: 'Cédula de Ciudadanía', ent: 'Registraduría Nacional del Estado Civil', st: 'CORRECTO', col: C.greenText },
    { n: '04', name: 'RUT Actualizado (< 30 días)', ent: 'DIAN — Dirección de Impuestos y Aduanas', st: 'CORRECTO', col: C.greenText },
    { n: '06', name: 'Examen Médico Pre-Ocupacional', ent: 'IPS Salud Laboral del Huila S.A.S.', st: 'OBSERVACIÓN', col: C.amber },
    { n: '14', name: 'Título Profesional Universitario', ent: 'Universidad Surcolombiana (Clic contacto)', st: 'CORRECTO', col: C.greenText },
    { n: '17', name: 'Certificación Laboral Contenidos', ent: 'Tecnología Andina Neiva S.A.S. (Clic contacto)', st: 'VERIFICAR', col: C.navy },
  ];

  docs.forEach((d, idx) => {
    const ry = 486 + idx * 62;
    ctx.strokeStyle = C.borderSoft;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(82, ry + 56);
    ctx.lineTo(814, ry + 56);
    ctx.stroke();

    ctx.fillStyle = C.slate500;
    ctx.font = '600 15px "IBM Plex Mono", monospace';
    ctx.fillText(d.n, 94, ry + 12);

    ctx.fillStyle = C.slate900;
    ctx.font = '600 16px "Public Sans", sans-serif';
    ctx.fillText(d.name, 138, ry + 6);

    ctx.fillStyle = C.navy;
    ctx.font = '600 14px "Public Sans", sans-serif';
    ctx.fillText(`📞 ${d.ent}`, 138, ry + 30);

    ctx.fillStyle = d.col;
    ctx.font = '700 14px "IBM Plex Mono", monospace';
    ctx.fillText(d.st, 668, ry + 18);
  });

  // Bottom action buttons left
  drawButton(ctx, 82, 814, 348, 46, 'Vincular a Preselección', C.greenDark, C.pureWhite);
  drawButton(ctx, 448, 814, 366, 46, 'Descargar Acta PDF de Revisión', C.green, C.pureWhite);

  // Right panel: Open Entity Contact Modal + Corroboration Log
  drawCard(ctx, 868, 194, 676, 688, C.white, C.border, 16);
  roundRect(ctx, 868, 194, 676, 76, 16);
  ctx.fillStyle = C.navySolid;
  ctx.fillRect(868, 224, 676, 46);
  roundRect(ctx, 868, 194, 676, 76, 16);
  ctx.fill();

  ctx.fillStyle = C.pureWhite;
  ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Datos de Contacto — Entidad Emisora', 896, 212);
  ctx.fillStyle = '#BAE6FD';
  ctx.font = '500 15px "Public Sans", sans-serif';
  ctx.fillText('Universidad Surcolombiana · NIT 891.180.084-2 · Neiva, Huila', 896, 240);

  // Contact details block
  drawCard(ctx, 896, 290, 620, 196, C.bg, C.borderSoft, 10);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Canales oficiales verificados para corroboración:', 918, 310);
  ctx.fillStyle = C.slate700;
  ctx.font = '500 15px "IBM Plex Mono", monospace';
  ctx.fillText('Tel. Registro Académico:  (608) 875 4753 Ext. 1042   [Copiar]', 918, 346);
  ctx.fillText('E-mail Verificación:      registro@usco.edu.co       [Copiar]', 918, 380);
  ctx.fillText('Portal Validación:        https://www.usco.edu.co/graduados', 918, 414);
  ctx.fillStyle = C.greenText;
  ctx.font = '600 14px "Public Sans", sans-serif';
  ctx.fillText('Guía: Solicitar confirmación de acta de grado y fecha de titulación.', 918, 448);

  // Corroboration Log Form
  drawCard(ctx, 896, 506, 620, 348, C.bg, C.border, 12);
  ctx.fillStyle = C.navy;
  ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Bitácora de Corroboración (Trazabilidad Comité)', 918, 528);

  drawField(ctx, 918, 566, 280, 'Canal utilizado', 'Llamada telefónica', true);
  drawField(ctx, 1214, 566, 280, 'Resultado', 'Confirmado auténtico', true);
  drawField(
    ctx,
    918,
    652,
    576,
    'Persona contactada / Nota de verificación',
    'Confirmado por Secretaría General — Acta No. 412 verificada.'
  );
  drawButton(ctx, 918, 744, 576, 46, 'Guardar constancia en Bitácora', C.greenDark, C.pureWhite);

  ctx.fillStyle = C.slate500;
  ctx.font = '500 14px "Public Sans", sans-serif';
  ctx.fillText(
    '✓ Registro guardado: 09/12/2026 · Se incluirá en Actas PDF y Hoja 3 del Excel.',
    918,
    812
  );
}

function drawPreseleccionScreen(ctx: CanvasRenderingContext2D) {
  drawTopBar(ctx, 2);

  // Stage banner
  ctx.textBaseline = 'top';
  ctx.fillStyle = C.greenText;
  ctx.font = '700 15px "IBM Plex Mono", monospace';
  ctx.fillText(
    'Etapa Activa: Verificación y Preselección · 09 al 20 de diciembre de 2026 · Inscripciones cerradas: 7 dic',
    56,
    108
  );
  ctx.fillStyle = C.slate900;
  ctx.font = '800 32px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Tablero de Preselección y Ventana de 36 Horas', 56, 134);

  drawButton(ctx, 894, 130, 210, 42, 'Respaldar (.json)', C.white, C.slate700, C.border);
  drawButton(ctx, 1118, 130, 210, 42, 'Restaurar (.json)', C.white, C.navy, C.border);
  drawButton(ctx, 1342, 130, 202, 42, 'Exportar Excel (.xlsx)', C.greenDark, C.pureWhite);

  // 4 KPI Cards
  const kpis = [
    { l: 'Total Aspirantes', v: '12', s: '3 necesidades activas', c: C.slate900 },
    { l: 'CUMPLE', v: '9', s: 'Ordenados g.1 / g.2 / g.3', c: C.greenText },
    { l: 'Preseleccionados (36h)', v: '3', s: '1 alerta < 6 horas', c: C.amber },
    { l: 'NO CUMPLE', v: '3', s: 'Causales C-01..C-06', c: C.red },
  ];
  kpis.forEach((k, idx) => {
    const kx = 56 + idx * 378;
    drawCard(ctx, kx, 194, 354, 108);
    ctx.fillStyle = C.slate500;
    ctx.font = '600 15px "Public Sans", sans-serif';
    ctx.fillText(k.l, kx + 22, 212);
    ctx.fillStyle = k.c;
    ctx.font = '800 34px "IBM Plex Mono", monospace';
    ctx.fillText(k.v, kx + 22, 236);
    ctx.fillStyle = C.slate500;
    ctx.font = '500 13px "Public Sans", sans-serif';
    ctx.fillText(k.s, kx + 22, 278);
  });

  // Grouped Need Card
  drawCard(ctx, 56, 326, 1488, 550);
  ctx.fillStyle = C.navySoft;
  ctx.fillRect(58, 328, 1484, 54);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(
    'Necesidad: CIES-FC-11220159 · 3 aspirantes (Orden automático Circular 216 Literal g)',
    84,
    346
  );

  // Table header
  ctx.fillStyle = C.surfaceMuted;
  ctx.fillRect(58, 382, 1484, 42);
  ctx.fillStyle = C.slate700;
  ctx.font = '700 14px "Public Sans", sans-serif';
  ctx.fillText('ORD', 84, 396);
  ctx.fillText('ASPIRANTE Y NIVEL', 152, 396);
  ctx.fillText('PRELACIÓN (g.1 / g.2 / g.3) Y DESEMPATE', 488, 396);
  ctx.fillText('ESTADO APE', 930, 396);
  ctx.fillText('VENTANA 36 HORAS / ACCIONES', 1170, 396);

  const rows = [
    {
      ord: '#1',
      name: 'Carlos Andrés Méndez',
      meta: 'CC 12145678 · Formación Complementaria',
      tier: 'g.1 Protección Const. (2026)',
      note: 'Contratado 2026 — Circular 246/2025 verificada',
      ape: 'Preseleccionado',
      timer: '35h 42m restantes',
      timerCol: C.greenText,
      action: 'Confirmar aceptación',
    },
    {
      ord: '#2',
      name: 'Laura Rojas Vargas',
      meta: 'CC 1075248931 · Formación Complementaria',
      tier: 'g.2 Curva >10 años SENA (11.4 años)',
      note: 'Mayor experiencia específica docente SENA',
      ape: 'Preseleccionado',
      timer: '04h 18m (URGENTE)',
      timerCol: C.amber,
      action: 'Devolver a Cumple / Re-notificar',
    },
    {
      ord: '#3',
      name: 'Jorge Iván Quintero',
      meta: 'CC 7718293 · Formación Complementaria',
      tier: 'g.3 Criterios Objetivos DFP',
      note: 'C-03 Experiencia docente insuficiente (6m)',
      ape: 'NO CUMPLE',
      timer: 'Causal C-03 lista APE',
      timerCol: C.red,
      action: 'Ver causal tipificada',
    },
  ];

  rows.forEach((r, idx) => {
    const ry = 438 + idx * 140;
    ctx.strokeStyle = C.borderSoft;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(74, ry + 132);
    ctx.lineTo(1526, ry + 132);
    ctx.stroke();

    ctx.fillStyle = C.navy;
    ctx.font = '800 22px "IBM Plex Mono", monospace';
    ctx.fillText(r.ord, 84, ry + 16);

    ctx.fillStyle = C.slate900;
    ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(r.name, 152, ry + 12);
    ctx.fillStyle = C.slate500;
    ctx.font = '500 14px "IBM Plex Mono", monospace';
    ctx.fillText(r.meta, 152, ry + 42);
    ctx.fillText('Revisión 27 pts: 24 OK · 2 Obs · 1 Falt', 152, ry + 68);

    ctx.fillStyle = C.navy;
    ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(r.tier, 488, ry + 12);
    roundRect(ctx, 488, ry + 44, 412, 42, 8);
    ctx.fillStyle = C.bg;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.stroke();
    ctx.fillStyle = C.slate700;
    ctx.font = '400 14px "Public Sans", sans-serif';
    ctx.fillText(r.note, 502, ry + 58);

    // APE status select
    roundRect(ctx, 930, ry + 18, 210, 44, 8);
    ctx.fillStyle = C.bg;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.stroke();
    ctx.fillStyle = C.slate900;
    ctx.font = '600 15px "Public Sans", sans-serif';
    ctx.fillText(`${r.ape}  ▾`, 946, ry + 34);

    // 36h timer & actions
    ctx.fillStyle = r.timerCol;
    ctx.font = '700 17px "IBM Plex Mono", monospace';
    ctx.fillText(`⏱ ${r.timer}`, 1170, ry + 16);
    drawButton(
      ctx,
      1170,
      ry + 50,
      344,
      40,
      r.action,
      idx === 0 ? C.greenDark : C.bg,
      idx === 0 ? C.pureWhite : C.slate700,
      idx === 0 ? undefined : C.border
    );
  });
}

function drawNormativaScreen(ctx: CanvasRenderingContext2D) {
  drawTopBar(ctx, 3);

  ctx.textBaseline = 'top';
  ctx.fillStyle = C.slate500;
  ctx.font = '500 15px "Public Sans", sans-serif';
  ctx.fillText(
    'Banco de Instructores 2027 · Circular 3-2026-000216 · Términos y Condiciones de Uso',
    56,
    108
  );
  ctx.fillStyle = C.slate900;
  ctx.font = '800 32px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Centro Normativo 2027 y Analizador de Archivos', 56, 134);
  drawButton(ctx, 1270, 128, 274, 44, 'Abrir Micrositio SENA 2027 ↗', C.navySolid, C.pureWhite, C.border);

  // Live Microsite Monitor Card
  drawCard(ctx, 56, 192, 1488, 152);
  ctx.fillStyle = C.greenText;
  ctx.font = '700 14px "IBM Plex Mono", monospace';
  ctx.fillText(
    'Etapa activa · 09 al 20 de diciembre de 2026 · Cierre inscripciones: 7 de diciembre de 2026',
    84,
    214
  );
  ctx.fillStyle = C.slate900;
  ctx.font = '700 21px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Monitor en Vivo — Novedades Micrositio Banco de Instructores 2027', 84, 240);
  ctx.fillStyle = C.slate700;
  ctx.font = '400 16px "Public Sans", sans-serif';
  ctx.fillText(
    'Consulta directa del micrositio oficial y circulares aclaratorias recientes durante la ventana de verificación y preselección.',
    84,
    276
  );
  drawButton(ctx, 1244, 232, 272, 48, '↻ Verificar novedades ahora', C.greenDark, C.pureWhite);

  // Row 1: Sources (left) + Timeline (right)
  drawCard(ctx, 56, 366, 610, 224);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Fuentes Oficiales Vigencia 2027', 84, 388);
  ctx.fillStyle = C.greenText;
  ctx.font = '600 14px "IBM Plex Mono", monospace';
  ctx.fillText('Circular 3-2026-000216 · 29/10/2026', 84, 424);
  ctx.fillStyle = C.slate700;
  ctx.font = '600 15px "Public Sans", sans-serif';
  ctx.fillText('Banco de Instructores 2027              [Abrir PDF oficial]', 84, 448);
  ctx.fillStyle = C.greenText;
  ctx.font = '600 14px "IBM Plex Mono", monospace';
  ctx.fillText('Términos y Condiciones de Uso APE', 84, 492);
  ctx.fillStyle = C.slate700;
  ctx.font = '600 15px "Public Sans", sans-serif';
  ctx.fillText('Obligaciones I a XIV y Veracidad       [Abrir PDF oficial]', 84, 516);
  ctx.fillStyle = C.slate500;
  ctx.font = '500 14px "IBM Plex Mono", monospace';
  ctx.fillText('Modalidades: 160h (100%) · 120h (75%) · 80h (50%) · Por Horas', 84, 554);

  drawCard(ctx, 694, 366, 850, 224);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Cronograma Oficial y Ciclo de Estados APE 2027', 722, 388);
  drawCard(ctx, 722, 424, 794, 58, C.greenSoft, C.greenBorder, 8);
  ctx.fillStyle = C.greenText;
  ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('03. Verificación HV y Preselección · En curso (09 al 20 dic 2026)', 740, 444);
  ctx.fillStyle = C.slate700;
  ctx.font = '600 14px "IBM Plex Mono", monospace';
  ctx.fillText(
    '1. Inscrito → 2. Para verificación HV → 3. CUMPLE/NO CUMPLE → 4. Preseleccionado (36h) → 5. Seleccionado',
    722,
    510
  );
  ctx.fillStyle = C.slate500;
  ctx.font = '400 15px "Public Sans", sans-serif';
  ctx.fillText(
    'Contratación 2027 exige CDP vigente, necesidad planeada, PAA 2027 y austeridad (Decreto 618/2026).',
    722,
    546
  );

  // Row 2: Live Normative Search (left) + File Analyzer (right)
  drawCard(ctx, 56, 612, 728, 268);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Consultor Normativo SENA 2027 en Vivo (Google Search)', 84, 636);
  roundRect(ctx, 84, 676, 514, 46, 9);
  ctx.fillStyle = C.bg;
  ctx.fill();
  ctx.strokeStyle = C.border;
  ctx.stroke();
  ctx.fillStyle = C.slate500;
  ctx.font = '400 15px "Public Sans", sans-serif';
  ctx.fillText('¿Cómo opera la ampliación de inscritos regional o nacional?', 98, 692);
  drawButton(ctx, 610, 676, 146, 46, 'Consultar', C.greenDark, C.pureWhite);
  drawCard(ctx, 84, 740, 672, 114, C.bg, C.borderSoft, 10);
  ctx.fillStyle = C.slate700;
  ctx.font = '400 15px "Public Sans", sans-serif';
  ctx.fillText('Respuesta fundamentada en Circular 3-2026-000216 Literal k:', 104, 758);
  ctx.fillText('Orden obligatorio: Mismo Centro → Regional → Región → Nacional.', 104, 788);
  ctx.fillStyle = C.navy;
  ctx.font = '600 14px "Public Sans", sans-serif';
  ctx.fillText('Fuentes verificadas: sena.edu.co/micrositios/banco-intructores-2027 ↗', 104, 820);

  drawCard(ctx, 816, 612, 728, 268);
  ctx.fillStyle = C.slate900;
  ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Analizador de Documentos (.pdf, .docx, .xlsx, .pptx)', 844, 636);
  drawCard(ctx, 844, 676, 672, 86, C.bg, C.green, 10);
  ctx.fillStyle = C.navy;
  ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Archivo activo: Informe_Programa_Formacion_Complementaria.pdf', 864, 694);
  ctx.fillStyle = C.slate500;
  ctx.font = '400 14px "Public Sans", sans-serif';
  ctx.fillText('Extrae resumen ejecutivo, puntos clave, tabla de datos, alertas y entidad emisora.', 864, 724);
  roundRect(ctx, 844, 782, 514, 44, 9);
  ctx.fillStyle = C.bg;
  ctx.fill();
  ctx.strokeStyle = C.border;
  ctx.stroke();
  ctx.fillStyle = C.slate500;
  ctx.font = '400 15px "Public Sans", sans-serif';
  ctx.fillText('Pregunte un dato, perfil o cláusula específica del archivo...', 858, 797);
  drawButton(ctx, 1370, 782, 146, 44, 'Preguntar', C.greenDark, C.pureWhite);
}

function drawCalloutPins(
  ctx: CanvasRenderingContext2D,
  steps: GuideStepCallout[]
) {
  steps.forEach((step) => {
    const px = (step.x / 100) * W;
    const py = (step.y / 100) * H;

    // Outer crisp white halo for sharp legibility on deep navy dark backgrounds
    ctx.beginPath();
    ctx.arc(px, py, 24, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    // Inner SENA Green circle
    ctx.beginPath();
    ctx.arc(px, py, 20, 0, Math.PI * 2);
    ctx.fillStyle = C.green;
    ctx.fill();

    ctx.strokeStyle = C.bg;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 20px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(step.number), px, py + 1);
  });
  ctx.textAlign = 'left';
}

export function renderGuideScreenshotDataUrl(
  key: GuideScreenshotKey,
  steps: GuideStepCallout[],
  includeCallouts: boolean
): string {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Base canvas fill
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  switch (key) {
    case 'overview':
      drawOverviewScreen(ctx);
      break;
    case 'idoneidad':
      drawIdoneidadScreen(ctx);
      break;
    case 'revision':
      drawRevisionScreen(ctx);
      break;
    case 'preseleccion':
      drawPreseleccionScreen(ctx);
      break;
    case 'normativa':
      drawNormativaScreen(ctx);
      break;
  }

  // Outer crisp frame border
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, W - 3, H - 3);

  if (includeCallouts) {
    drawCalloutPins(ctx, steps);
  }

  return canvas.toDataURL('image/png');
}
