export interface TimelineMilestone {
  phase: string;
  dates: string;
  description: string;
  reference: string;
}

export interface ApeStateInfo {
  state: string;
  description: string;
  actor: string;
}

export interface ModalityOptionInfo {
  id: 'horas' | 'periodo_fijo_160' | 'periodo_fijo_120' | 'periodo_fijo_80';
  label: string;
  shortLabel: string;
  hours: number | null;
  percentage: number | null;
  description: string;
}

export const OFFICIAL_DOCUMENTS_2027 = [
  {
    id: 'circular-216',
    code: 'Circular 3-2026-000216',
    date: '29 de octubre de 2026',
    title: 'Banco de Instructores para contratación 2027',
    issuer: 'Dirección General — Secretaría General SENA (Ricardo Ernesto Torres Castro)',
    summary:
      'Imparte directrices y lineamientos obligatorios para la conformación, verificación, preselección, aceptación (36 horas) y contratación de instructores en la vigencia 2027.',
    fileUrl: '/assets/aistudio/Circular-01-3-2026-000216-_1_-11010_a67bc66a.pdf',
  },
  {
    id: 'lineamientos-seleccion-2027',
    code: 'Lineamientos 1-1010 · GD-F-011 V.010',
    date: 'Vigencia 2027',
    title: 'Lineamientos metodológicos para la selección en el Banco de Instructores',
    issuer: 'Dirección General SENA (fr. Ricardo Ernesto Torres Castro · Aprobó: DFP)',
    summary:
      'Define roles diferenciados (Centros, 33 Comités Regionales y Delegados DG), las 3 etapas del debido proceso de selección, el cronograma operativo de 10 días, cifras nacionales (106.628 postulaciones / 21.582 instructores) y la obligación de validar títulos y certificaciones conforme a la Directiva 022/2026 PGN.',
    fileUrl: '/assets/aistudio/Punto2_LineamientosSeleccionBancoInstructores_aa5e7a11.pdf',
  },
  {
    id: 'terminos-uso',
    code: 'Términos y Condiciones',
    date: 'Vigencia 2027',
    title: 'Términos y Condiciones de Uso del Aplicativo Banco de Instructores SENA',
    issuer: 'Servicio Nacional de Aprendizaje — SENA',
    summary:
      'Define obligaciones I a XIV del aspirante: veracidad y autenticidad documental, prohibición de falsificación, autorización de datos (Ley 1581/2012), facultades de verificación institucional y ausencia de derechos adquiridos por la inscripción.',
    fileUrl:
      '/assets/aistudio/TERMINOS-Y-CONDICIONES-DE-USO-DEL-APLICATIVO-CONVOCATORIA-DEL-BANCO-DE-INSTRUCTORES-DEL-SERVICIO-NACIONAL-DE-APRENDIZAJE_49055612.pdf',
  },
  {
    id: 'directiva-022-pgn',
    code: 'Directiva N.º 022 PGN',
    date: '09 de diciembre de 2026',
    title:
      'Verificación de la autenticidad de títulos académicos y certificaciones de experiencia de servidores públicos y contratistas',
    issuer: 'Procuraduría General de la Nación (Gregorio Eljach Pacheco)',
    summary:
      'Establece controles preventivos obligatorios antes y durante la contratación: 6 fuentes oficiales de verificación de títulos (IES, SNIES, ICFES Saber Pro/TyT, Consejos Profesionales/ReTHUS, MEN Convalidaciones), verificación de experiencia (10 días entidades públicas), regla SIGEP II (no prueba autenticidad), constancia escrita obligatoria y debido proceso ante inconsistencias.',
    fileUrl:
      '/assets/aistudio/DIRECTIVA_022_DEL_09_DE_DICIEMBRE_DE_2026_autenticidad_titulos_academicos_7dc1d01a.pdf',
  },
];

export const OFFICIAL_TIMELINE_2027: TimelineMilestone[] = [
  {
    phase: '01. Expedición de Directrices',
    dates: '29 de octubre de 2026',
    description:
      'Emisión de la Circular 3-2026-000216 con lineamientos de planeación, revisión SVP 2026 de planta, perfiles de diseño curricular y modalidades contractuales 2027.',
    reference: 'Circular 3-2026-000216',
  },
  {
    phase: '02. Lanzamiento e Inscripción Banco 2027',
    dates: '23 de noviembre al 7 de diciembre de 2026',
    description:
      'Registro desde cero en la nueva plataforma del Banco de Instructores 2027 (sin migración de vigencias anteriores) y postulación a un único perfil en un solo Centro de Formación.',
    reference: 'Micrositio SENA 2027 (Plazo ampliado)',
  },
  {
    phase: '03. Verificación HV y Preselección',
    dates: '9 al 20 de diciembre de 2026',
    description:
      'Revisión de soportes por Subdirectores o designados, marcación CUMPLE / NO CUMPLE (con causal obligatoria) y aplicación de criterios objetivos g.1, g.2 y g.3 por el Comité.',
    reference: 'Literales f, g y h — Circular 216',
  },
  {
    phase: '04. Aceptación y Contratación Vigencia 2027',
    dates: '36 horas tras notificación · Vigencia 2027',
    description:
      'El preseleccionado dispone de 36 horas para aceptar en correo o APE. La contratación exige CDP 2027, necesidad vigente, registro en PAA 2027 y austeridad (Decreto 618/2026).',
    reference: 'Literales i y j — Circular 216',
  },
];

export const APE_STATE_FLOW: ApeStateInfo[] = [
  {
    state: 'Inscrito',
    description: 'Hoja de vida y soportes cargados completamente en el nuevo aplicativo 2027.',
    actor: 'Aspirante',
  },
  {
    state: 'Para verificación HV',
    description: 'Estado asignado por el Centro de Formación al iniciar auditoría de postulados.',
    actor: 'Centro de Formación',
  },
  {
    state: 'CUMPLE / NO CUMPLE',
    description: 'Resultado de idoneidad. Todo NO CUMPLE exige registrar causal obligatoria en APE.',
    actor: 'Subdirector / Evaluador',
  },
  {
    state: 'Preseleccionado',
    description: 'Definido bajo prelación g.1, g.2 o g.3. Abre ventana estricta de 36 horas para aceptar.',
    actor: 'Comité / Centro',
  },
  {
    state: 'Seleccionado',
    description: 'Aspirante aceptó dentro de las 36 horas. Si no responde, el sistema lo devuelve a Cumple.',
    actor: 'Aspirante / Sistema',
  },
  {
    state: 'Contratado',
    description: 'Contrato suscrito cumpliendo disponibilidad presupuestal, PAA 2027 y austeridad.',
    actor: 'Centro de Formación',
  },
];

export const CONTRACT_MODALITIES_2027: ModalityOptionInfo[] = [
  {
    id: 'periodo_fijo_160',
    label: 'Período Fijo — 160 horas/mes (100% tarifa)',
    shortLabel: 'Período Fijo 160 h (100%)',
    hours: 160,
    percentage: 100,
    description: 'Asignación completa de 160 horas mensuales con reconocimiento de hasta el 100% de la tarifa vigente 2027.',
  },
  {
    id: 'periodo_fijo_120',
    label: 'Período Fijo — 120 horas/mes (75% tarifa)',
    shortLabel: 'Período Fijo 120 h (75%)',
    hours: 120,
    percentage: 75,
    description: 'Asignación intermedia de 120 horas mensuales con reconocimiento de hasta el 75% de la tarifa vigente 2027.',
  },
  {
    id: 'periodo_fijo_80',
    label: 'Período Fijo — 80 horas/mes (50% tarifa)',
    shortLabel: 'Período Fijo 80 h (50%)',
    hours: 80,
    percentage: 50,
    description: 'Asignación parcial de 80 horas mensuales con reconocimiento de hasta el 50% de la tarifa vigente 2027.',
  },
  {
    id: 'horas',
    label: 'Por Horas (Tarifa horaria SENA 2027)',
    shortLabel: 'Por Horas',
    hours: null,
    percentage: null,
    description: 'Prestación de servicios liquidada según horas efectivamente programadas conforme a la tabla de honorarios 2027.',
  },
];

export const PROGRAM_LEVEL_OPTIONS = [
  {
    id: 'formacion_complementaria' as const,
    label: 'Formación Complementaria / Cursos Cortos',
    hint: 'Se valida según Numeral 5 (Perfil Técnico del Instructor) del diseño curricular y sus alternativas académicas y de experiencia',
  },
  {
    id: 'auxiliar_operario' as const,
    label: 'Auxiliar / Operario',
    hint: 'Título acorde al diseño curricular',
  },
  {
    id: 'tecnico' as const,
    label: 'Técnico Laboral / Profesional',
    hint: 'Acreditación conforme al diseño curricular',
  },
  {
    id: 'tecnologo' as const,
    label: 'Tecnólogo (Exige título superior)',
    hint: 'Circular 216 Lit. c: requiere título superior al nivel tecnológico',
  },
  {
    id: 'especializacion_tecnologica' as const,
    label: 'Especialización Tecnológica',
    hint: 'Acreditación superior y experticia técnica especializada',
  },
];

export const PROGRAM_LEVEL_LABELS: Record<string, string> = {
  formacion_complementaria: 'Formación Complementaria / Cursos Cortos',
  auxiliar_operario: 'Auxiliar / Operario',
  tecnico: 'Técnico Laboral / Profesional',
  tecnologo: 'Tecnólogo',
  especializacion_tecnologica: 'Especialización Tecnológica',
};

export const CHECKLIST_27_PROTOCOL_2027 = [
  { num: 1, code: '**01', name: 'Cédula de Ciudadanía', rule: 'Legible ambas caras; validar fecha de expedición vs GTH-F-231.' },
  { num: 2, code: '**02', name: 'Libreta Militar', rule: 'Obligatoria para hombres menores de 50 años.' },
  { num: 3, code: '**03', name: 'Hoja de Vida Función Pública (SIGEP II)', rule: 'Validada, firmada, con ciudad, fecha y sin marcación errónea de inhabilidades.' },
  { num: 4, code: '**04', name: 'RUT Actualizado', rule: 'Fecha de generación pie de página < 30 días y actividad económica vigente.' },
  { num: 5, code: '**05', name: 'Certificación Bancaria', rule: 'Vigencia < 30 días; banco con sede física.' },
  { num: 6, code: '**06', name: 'Examen Médico Pre-Ocupacional', rule: 'Concepto APTO, vigencia ≤ 3 años; 4 énfasis: Psicosocial, Musculoesquelético, Visiometría y Glicemia.' },
  { num: 7, code: '**07', name: 'Inhabilidades Delitos Sexuales (GTH-F-231)', rule: 'Formato vigente diligenciado y coherente con cédula.' },
  { num: 8, code: '**08', name: 'Consulta Delitos Sexuales (Policía)', rule: 'Certificado oficial de consulta en página de la Policía Nacional.' },
  { num: 9, code: '**09', name: 'Consulta REDAM', rule: 'Debe indicar: "NO SE ENCUENTRA INSCRITO EN EL REGISTRO DE DEUDORES ALIMENTARIOS MOROSOS".' },
  { num: 10, code: '**10', name: 'Tarjeta Profesional', rule: 'Vigente y verificable ante el consejo profesional correspondiente.' },
  { num: 11, code: '**11', name: 'Cédula de Extranjería / Visa de Trabajo', rule: 'Cuando aplique para ciudadanos extranjeros.' },
  { num: 12, code: '**12', name: 'Certificado Existencia y Rep. Legal / Exclusividad', rule: 'Si aplica por naturaleza del contratista.' },
  { num: 13, code: '**13', name: 'RIT / Impuestos Municipales', rule: 'Correspondiente al lugar de ejecución, vigencia < 30 días.' },
  { num: 14, code: '**14', name: 'Formato Único Bienes y Rentas (SIGEP)', rule: 'Formato SIGEP (no reemplazar por declaración DIAN).' },
  { num: 15, code: '**15', name: 'Antecedentes Procuraduría', rule: 'Certificado ordinario/especial con vigencia < 30 días.' },
  { num: 16, code: '**16', name: 'Afiliación Salud Independiente', rule: 'Estado ACTIVO / COTIZANTE, fecha expedición < 30 días.' },
  { num: 17, code: '**17', name: 'Afiliación Pensión Independiente', rule: 'Certificado de afiliación activo, fecha expedición < 30 días.' },
  { num: 18, code: '**18', name: 'Antecedentes Contraloría', rule: 'Boletín de responsables fiscales con vigencia < 30 días.' },
  { num: 19, code: '**19', name: 'Oferta de Servicios GTH-F-109', rule: 'Firmada, dirigida al ordenador del gasto y radicada.' },
  { num: 20, code: '**20', name: 'Documentos Académicos', rule: 'Títulos en orden cronológico; verificar autenticidad IES y sin fechas futuras.' },
  { num: 21, code: '**21', name: 'Antecedentes Judiciales Policía', rule: 'Consulta vigente < 30 días sin asuntos pendientes.' },
  { num: 22, code: '**22', name: 'Certificaciones de Experiencia Laboral', rule: 'Coherencia de fechas (inicio < fin), sin fechas futuras y emitida por entidad verificable.' },
  { num: 23, code: '**23', name: 'Inscripción Banco de Instructores APE 2027', rule: 'Estado "Inscrito" en el nuevo Banco 2027 (sin migración de vigencias anteriores).' },
  { num: 24, code: '**24', name: 'Antecedentes Consejo Profesional', rule: 'Certificado de vigencia y antecedentes disciplinarios < 30 días.' },
  { num: 25, code: '**25', name: 'Curso de Integridad (DAFP)', rule: 'Certificado oficial DAFP con fecha < 30 días.' },
  { num: 26, code: '**26', name: 'Medidas Correctivas (RNMC)', rule: 'Consulta oficial sin multas pendientes.' },
  { num: 27, code: '**27', name: 'Soporte Adicional / SECOP II / Bilingüismo', rule: 'Según exigencia del perfil o plataforma de contratación 2027.' },
];

export const SUGGESTED_NORMATIVE_QUERIES = [
  '¿Cuáles son las novedades recientes en el micrositio del Banco de Instructores 2027 para la etapa 9 al 20 de diciembre?',
  '¿Cómo aplica la regla de título superior para programas de nivel tecnológico en 2027?',
  '¿Cuál es el orden de prelación y desempate entre protección constitucional especial y curva de aprendizaje de 10 años?',
  '¿Cuáles son las asignaciones horarias y porcentajes de tarifa para contratos por período fijo 2027?',
  '¿Qué sucede si un aspirante preseleccionado no acepta dentro de las 36 horas?',
  'Según los Criterios Unificados CNSC (node/66445), ¿cómo se validan títulos obtenidos en el exterior y certificaciones de contratos de prestación de servicios?',
  '¿Cuándo procede validar experiencia relacionada con funciones implícitas o certificaciones con firma electrónica según doctrina CNSC?',
  'Según la Directiva 022 del 09/12/2026 de la Procuraduría, ¿qué fuentes oficiales deben consultarse para verificar títulos (SNIES, ICFES Saber Pro/TyT, ReTHUS, MEN) y qué constancia debe dejarse?',
  '¿Cómo aplica el debido proceso del Numeral Noveno de la Directiva 022 PGN cuando se detecta una presunta inconsistencia documental y por qué SIGEP II no sustituye la verificación?',
  'Según los Lineamientos Metodológicos 1-1010 (GD-F-011 V.010), ¿cuáles son las 3 etapas del proceso de selección, el cronograma de 10 días y las responsabilidades de Centros, Comités Regionales y Delegados de Dirección General?',
];

export interface TypifiedCausalItem {
  code: 'C-01' | 'C-02' | 'C-03' | 'C-04' | 'C-05' | 'C-06';
  title: string;
  formalTemplate: string;
}

export const NO_CUMPLE_CAUSALS_CATALOG: TypifiedCausalItem[] = [
  {
    code: 'C-01',
    title: 'Soportes faltantes, incompletos o ilegibles',
    formalTemplate:
      'No adjunta los soportes completos o legibles requeridos para acreditar el perfil (títulos, actas de grado o certificaciones laborales) conforme a la Circular 3-2026-000216, Lit. d y f.',
  },
  {
    code: 'C-02',
    title: 'Nivel académico inferior / incumple título superior para Tecnólogo',
    formalTemplate:
      'No acredita el nivel académico exigido en el diseño curricular o incumple el requisito obligatorio de título superior al nivel formativo para orientar programas de nivel tecnológico (Circular 3-2026-000216, Lit. c).',
  },
  {
    code: 'C-03',
    title: 'Experiencia laboral o docente insuficiente / no relacionada',
    formalTemplate:
      'La experiencia certificada no alcanza el tiempo mínimo requerido o no corresponde al área técnica/pedagógica exigida en el perfil publicado en el Banco de Instructores 2027.',
  },
  {
    code: 'C-04',
    title: 'Inconsistencia documental, fechas futuras o alerta de autenticidad',
    formalTemplate:
      'Se evidencian inconsistencias cronológicas, fechas futuras, contradicciones de identidad o alertas de autenticidad en los documentos aportados (Términos de Uso, Numerales II, III, IV y XIII).',
  },
  {
    code: 'C-05',
    title: 'Sin inscripción válida en nuevo aplicativo 2027 o postulación múltiple',
    formalTemplate:
      'No acredita inscripción completa en la nueva plataforma del Banco de Instructores 2027 (sin migración de años anteriores) o incumple la restricción de postulación a un único perfil en un solo Centro (Circular 216, Lit. d y e).',
  },
  {
    code: 'C-06',
    title: 'Tarjeta profesional o habilitación legal ausente / vencida',
    formalTemplate:
      'No aporta tarjeta profesional vigente, matrícula o habilitación legal obligatoria para el ejercicio de la profesión regulada exigida por el perfil.',
  },
];

export const ACTIVE_STAGE_2027 = {
  title: 'Verificación de Requisitos y Preselección',
  startDateIso: '2026-12-09',
  endDateIso: '2026-12-20',
  displayRange: '09 al 20 de diciembre de 2026',
  registrationClosedDate: '7 de diciembre de 2026',
  micrositeUrl: 'https://www.sena.edu.co/micrositios/banco-intructores-2027',
  platformUrl: 'https://bancodeinstructores.sena.edu.co',
};

export const NORMATIVE_CORE_CONTEXT_2027 = `
MARCO NORMATIVO OFICIAL VIGENCIA 2027 — BANCO DE INSTRUCTORES SENA:
1. Circular 3-2026-000216 del 29 de octubre de 2026 (Dirección General SENA, firmada por Ricardo Ernesto Torres Castro):
   - Fundamento normativo: Decreto 249 de 2004 (art. 9 num. 17 y art. 22 num. 14), Ley 80 de 1993, Ley 1137 de 2027, Decreto 1082 de 2015, Decreto 1737 de 1998 art. 3 (mod. Decreto 2209/1998), Circular 241 del 31/10/2025 (prevención contrato realidad), Decreto 618 de 2026 y Circulares 06 y 08 de 2026 DAPRE (austeridad del gasto).
   - Alcance (num. 2): Inscripción, aspiración, selección y estados CUMPLE, PRESELECCIONADO y SELECCIONADO NO generan obligación de contratar ni derechos adquiridos.
   - Planeación y Planta (lit. b): Garantizar programación completa de instructores de planta revisando SVP 2026 antes de contratar prestación de servicios.
   - Perfiles de idoneidad (lit. c): Guía es el perfil del diseño curricular del programa principal. Excepcionalmente perfiles diferentes con autorización previa de la Dirección de Formación Profesional. REGLA ESTRICTA: Para programas de NIVEL TECNOLÓGICO, la acreditación de títulos es requerida y DEBE SER SUPERIOR al nivel formativo que se va a orientar (es decir, título profesional universitario o posgrado, no solo tecnólogo).
   - Nuevo Banco 2027 (lit. d y e): Todos deben inscribirse desde cero en el Módulo Banco de Instructores 2027 (plataforma nueva sin migración de datos de vigencias anteriores), verificar estado "Inscrito" y postularse a UN SOLO perfil en UN SOLO Centro de Formación.
   - Revisión de Hojas de Vida (lit. f): Centro marca "Para verificación HV" y luego "CUMPLE" o "NO CUMPLE". Cuando se registre "NO CUMPLE", ES OBLIGATORIO indicar la causal correspondiente en el aplicativo.
   - Criterios objetivos de preselección en orden (lit. g):
     * g.1: Aspirantes con protección constitucional especial que venían contratados en 2026 (Circular 246 del 4/11/2025), si cumplen perfil y literal j.
     * g.2: Curvas de aprendizaje: más de diez (10) años de experiencia en el modelo pedagógico institucional SENA, manejo de máquinas, equipos, simuladores, aplicativos, laboratorios y ambientes especializados. En empate, gana mayor experiencia específica.
     * g.3: Criterios objetivos definidos por la Dirección de Formación Profesional del SENA.
   - Preselección y aceptación (lit. h e i): Equipo designado por el Director General realiza preselección sobre quienes tengan estado CUMPLE. El preseleccionado tiene 36 HORAS subsiguientes a la notificación para aceptar por correo o APE (pasa a "Seleccionado"); si no acepta, vuelve automáticamente a "Cumple" (salvo fuerza mayor imputable exclusivamente al SENA).
   - Requisitos para contratación (lit. j): i) Disponibilidad presupuestal 2027, ii) Existencia de necesidad planeada 2027, iii) Registro en PAA 2027, iv) Austeridad del gasto (Decreto 618/2026, Circulares 06 y 08/2026 DAPRE).
   - Ampliación de inscritos (lit. k): Mismo Centro -> Regional -> Región -> Nacional. También aplica para cesión o terminación anticipada.
   - Modalidades de contratación 2027 (num. 5): Contratos "Por Horas" o por "Período Fijo":
     * 160 horas mensuales: hasta el 100% de la tarifa correspondiente.
     * 120 horas mensuales: hasta el 75% de la tarifa correspondiente.
     * 80 horas mensuales: hasta el 50% de la tarifa correspondiente.
2. Términos y Condiciones de Uso del Aplicativo Banco de Instructores SENA:
   - Obligaciones I a XIV: Información veraz y verificable; documentación 100% auténtica, legítima, íntegra y legible (prohibida falsificación o adulteración); responsabilidad legal/administrativa/disciplinaria/penal; autorización de tratamiento de datos (Ley 1581/2012, Decreto 1074/2015); facultad expresa del SENA para verificar autenticidad directamente o ante entidades emisoras (numeral XI); exclusión y reporte a autoridades en caso de documentos adulterados (numeral XIII).
3. Cronograma Micrositio oficial (https://www.sena.edu.co/micrositios/banco-intructores-2027):
   - Lanzamiento nacional: 23 de noviembre de 2026.
   - Registro y postulación: 23 de noviembre al 7 de diciembre de 2026 (plazo ampliado).
   - Verificación de requisitos y preselección: 9 al 20 de diciembre de 2026.
4. Doctrina Técnica Complementaria — Criterios Unificados CNSC (https://www.cnsc.gov.co/node/66445):
   - Aplicable como criterio técnico auxiliar de verificación de requisitos mínimos (VRM) y soportes de educación y experiencia (siempre subordinado a las reglas específicas obligatorias de la Circular SENA 3-2026-000216):
   - Títulos obtenidos en el exterior: Pregrados y posgrados del exterior requieren apostilla (o legalización) y traducción oficial al español; la convalidación ante MinEducación es obligatoria desde verificación para educación básica/media y exigible para valorar/puntuar títulos superiores y formalizar vinculación.
   - Certificaciones de Contratos de Prestación de Servicios (CPS): Se acreditan estrictamente mediante certificación de ejecución o acta de liquidación/terminación expedida por autoridad competente que indique fechas de inicio/fin, objeto y obligaciones o actividades ejecutadas (el solo contrato sin constancia de ejecución no acredita cumplimiento).
   - Firmas válidas: Se presumen válidas las certificaciones laborales y académicas del sector público o privado con firma manuscrita, digital o electrónica que cumpla la Ley 527 de 1999 y el Decreto 1074 de 2015.
   - Experiencia relacionada con funciones implícitas: Se puede validar experiencia cuando, pese a no detallar cada función una por una, las funciones se desprenden de manera inherente/implícita de la denominación y naturaleza del cargo, de la Constitución/Ley o de los Manuales Específicos de Funciones y Competencias Laborales (MEFCL).
   - Experiencia simultánea (traslapes): Cuando existen contratos o empleos ejecutados de manera simultánea en el mismo rango de fechas, el tiempo traslapado se contabiliza por una sola vez.
   - Experiencia profesional de Psicólogos: En perfiles de Ciencias Sociales y Humanas cuenta desde terminación y aprobación de materias (con certificado) o desde el grado; en perfiles del Área de la Salud (Ley 58 de 1983) cuenta desde la expedición de tarjeta profesional o registro ante autoridad competente.
   - Accesibilidad y ajustes razonables (Art. 5 Ley 2418 de 2024): Criterio de ajustes razonables y enfoque diferencial para personas con discapacidad en evaluación de mérito y antecedentes.
5. Directiva N.º 022 del 09 de diciembre de 2026 — Procuraduría General de la Nación (Verificación de Autenticidad de Títulos Académicos y Certificaciones de Experiencia de Servidores Públicos y Contratistas):
   - Fundamento: Arts. 209 y 277 C.P., Ley 190/1995 (arts. 1, 4 y 5 — término de 15 días para verificación), Decreto 1083/2015, Decreto Ley 019/2012 (art. 227), Circular Externa DAFP 100-009/2026, Ley 80/1993 (arts. 23, 25, 26, 44 y 45), Ley 1150/2007 (art. 5) y Decreto 1082/2015 (art. 2.2.1.2.1.4.9).
   - Numeral Cuarto (6 fuentes de verificación de títulos): (1) IES emisora, (2) SNIES (reconocimiento oficial de la IES y registro calificado del programa), (3) ICFES (presentación de exámenes Saber Pro o Saber TyT cuando sea requisito para obtener el título), (4) Consejos Profesionales y autoridades de tarjetas/matrículas, incluido ReTHUS (salud), (5) Ministerio de Educación Nacional (resoluciones de homologación y convalidación de títulos del exterior — Decreto 1083/2015 art. 2.2.2.3.4 y Res. 10687/2019), (6) Cualquier otro medio idóneo. De CADA consulta debe quedar constancia escrita de: fuente consultada, fecha, resultado y funcionario responsable.
   - Numeral Quinto (Verificación de experiencia): Comprobar ante el emisor existencia de la entidad, autenticidad, períodos, cargos/funciones y correspondencia con requisitos. Las entidades públicas tienen 10 días hábiles para responder solicitudes entre autoridades (Art. 30 Ley 1437/2011 / Ley 1755/2015).
   - Numeral Sexto (Cumplimiento real): No basta que el documento sea auténtico; debe ser pertinente y suficiente para acreditar lo exigido en el estudio previo/manual.
   - Numeral Octavo (SIGEP II): Contrastar SIGEP II contra los documentos del expediente; el diligenciamiento o registro en SIGEP II NO constituye prueba de autenticidad ni sustituye la verificación documental.
   - Numeral Tercero (Priorización por riesgo): Priorizar perfiles que exijan tarjeta/matrícula profesional, áreas de salud, infraestructura, manejo de recursos públicos, control y asuntos jurídicos, contratos de mayor cuantía/complejidad y certificaciones con inconsistencias en fechas, denominaciones o funciones.
   - Numeral Noveno (Debido proceso ante inconsistencias — Arts. 29 y 83 C.P.): La sola existencia de una inconsistencia NO constituye declaración anticipada de falsedad ni fundamento automático de decisión desfavorable. Exige: (1) documentar hallazgo y conservar evidencias, (2) solicitar aclaración a la institución/empleador emisor, (3) dar oportunidad al aspirante de pronunciarse y aportar pruebas, (4) denunciar ante Fiscalía si hay conducta punible, (5) informar a Control Disciplinario Interno / PGN (Ley 1952/2019), (6) adoptar decisiones administrativas o contractuales pertinentes.
6. Lineamientos Metodológicos para la Selección en el Banco de Instructores (Rad. 1-1010 · GD-F-011 V.010 — Dirección General SENA, fr. Ricardo Ernesto Torres Castro; Aprobó: Leonora Barragán Bedoya, Directora de Formación Profesional):
   - Escala nacional oficial 2027: 106.628 postulaciones, 21.582 instructores previstos para contratar, 11.281 necesidades reportadas, cobertura en 118 centros y 33 regionales, plazo del proceso de selección: 10 días.
   - Roles y responsabilidades (Sección I):
     * 1. Centros de formación: El subdirector y su equipo técnico/administrativo verifican TODAS las postulaciones de cada vacante, registran CUMPLE/NO CUMPLE con causa y soporte, identifican prelaciones acreditadas, suscriben el acta de selección y validan certificaciones y títulos de candidatos preseleccionados en cumplimiento de la Directiva 022 del 9 de diciembre de 2026 (PGN).
     * 2. Comités regionales (33 instancias designadas por el Director General): Aplican criterios objetivos de la DFP, revisan certificaciones de los centros, deciden preselección y elaboran el acta regional motivada; devuelven al centro los casos con inconsistencias o que requieran aclaración.
     * 3. Delegados de Dirección General: Acompañan comités, verifican integridad de certificaciones, aplican controles aleatorios y revisan alertas (sin reexaminar todas las HV ni sustituir la responsabilidad de centros ni comités).
     * 4. Dirección de Formación Profesional y soporte tecnológico: Unifica criterios, acompaña equipos y garantiza registro de resultados.
     * 5. Dirección de Empleo y Trabajo: Genera reportes por vacantes.
   - Tres etapas del proceso (Sección II): Primera etapa (verificación integral y preselección inicial en Centros con acta sustentada), Segunda etapa (validación y selección por Comités Regionales con acta regional motivada y devolución ante inconsistencias), Tercera etapa (acompañamiento, revisión aleatoria y cierre de alertas por Delegados de Dirección General antes del cierre de la vacante).
   - Cronograma operativo de 10 días (Sección III): Día 1 (socialización, designación y capacitación); Días 2 al 5 (verificación integral de requisitos por centros); Días 5 y 6 (consolidación de resultados y elaboración de actas); Días 6 al 8 (comités regionales, validación de certificaciones y preselección); Días 7 al 9 (acompañamiento delegados DG, revisión aleatoria, atención de alertas y corrección de inconsistencias); Día 10 (consolidación regional e informe ejecutivo a la Dirección General).
`;

export interface OfficialVerificationPortal {
  id: string;
  shortName: string;
  institution: string;
  scope: string;
  url: string;
  instructions: string;
  matchKeywords: string[];
}

export const OFFICIAL_TITLE_VERIFICATION_PORTALS: OfficialVerificationPortal[] = [
  {
    id: 'usco',
    shortName: 'USCO',
    institution: 'Universidad Surcolombiana (USCO)',
    scope: 'Validación directa de graduados y títulos',
    url: 'https://usco.edu.co/graduado_valida/#/index',
    instructions:
      'Ingrese el número de cédula del aspirante para confirmar autenticidad de diplomas y actas expedidas por la USCO.',
    matchKeywords: ['surcolombiana', 'usco'],
  },
  {
    id: 'ut',
    shortName: 'U. del Tolima',
    institution: 'Universidad del Tolima (Secretaría General)',
    scope: 'Consulta oficial de títulos y diplomas',
    url: 'http://secgen.ut.edu.co/index.php?Nueva+Consulta=%C2%A0%C2%A0Nueva+Consulta%C2%A0%C2%A0',
    instructions:
      'Consulte por documento o nombre en la Secretaría General de la Universidad del Tolima para corroborar títulos.',
    matchKeywords: ['tolima', 'ut.edu.co'],
  },
  {
    id: 'snies',
    shortName: 'SNIES',
    institution: 'SNIES — Ministerio de Educación Nacional',
    scope: 'Reconocimiento de IES y registro calificado (Directiva 022 Num. 4)',
    url: 'https://hecaa.mineducacion.gov.co/consultaspublicas/programas',
    instructions:
      'Confirme el reconocimiento oficial de la IES y el registro calificado del programa académico.',
    matchKeywords: ['snies', 'ministerio de educacion'],
  },
  {
    id: 'icfes',
    shortName: 'ICFES Saber Pro/TyT',
    institution: 'ICFES — Verificación Saber Pro y Saber TyT',
    scope: 'Presentación de examen estatal requisito de grado (Directiva 022 Num. 4)',
    url: 'https://www.icfes.gov.co/',
    instructions:
      'Verifique la presentación de los exámenes Saber Pro (pregrado) o Saber TyT (técnico/tecnólogo) cuando sean requisito legal de grado.',
    matchKeywords: ['icfes', 'saber pro', 'saber tyt'],
  },
  {
    id: 'copnia',
    shortName: 'COPNIA',
    institution: 'COPNIA — Consejo Profesional Nacional de Ingeniería',
    scope: 'Vigencia de tarjeta profesional y antecedentes (Directiva 022 Num. 4)',
    url: 'https://www.copnia.gov.co/tramites-y-servicios/certificado-de-vigencia-y-antecedentes-disciplinarios',
    instructions:
      'Verifique vigencia de tarjeta profesional o matrícula para ingenierías y profesiones afines reguladas.',
    matchKeywords: ['copnia', 'ingenier'],
  },
  {
    id: 'rethus',
    shortName: 'ReTHUS (Salud)',
    institution: 'ReTHUS — Registro Único Nacional del Talento Humano en Salud',
    scope: 'Autorización profesional área de la salud (Directiva 022 Num. 4)',
    url: 'https://web.sispro.gov.co/THS/Cliente/ConsultasPublicas/ConsultaPublicaDeTHxIdentificacion.aspx',
    instructions:
      'Consulte por número de identificación la habilitación vigente de profesionales, tecnólogos y técnicos del área de la salud.',
    matchKeywords: ['rethus', 'salud', 'enfermer', 'medic', 'fisioterap', 'odontolog', 'psicolog', 'nutricion', 'farmac'],
  },
  {
    id: 'men-convalidaciones',
    shortName: 'MEN Convalidaciones',
    institution: 'Ministerio de Educación — Homologación y Convalidación',
    scope: 'Títulos obtenidos en el exterior (Res. 10687/2019 · Directiva 022)',
    url: 'https://www.mineducacion.gov.co/portal/convalidaciones/',
    instructions:
      'Verifique las resoluciones oficiales de convalidación u homologación para títulos de educación superior expedidos en el exterior.',
    matchKeywords: ['convalidacion', 'exterior', 'homologacion', 'extranjer'],
  },
];

export const findVerifiedTitlePortal = (
  entityName?: string
): OfficialVerificationPortal | null => {
  if (!entityName) return null;
  const normalized = entityName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return (
    OFFICIAL_TITLE_VERIFICATION_PORTALS.find((portal) =>
      portal.matchKeywords.some((kw) => normalized.includes(kw))
    ) || null
  );
};

export const CIES_OPERATIONAL_PROTOCOL_2027 = {
  centerName: 'Centro de la Industria, la Empresa y los Servicios (CIES) — Regional Huila',
  senaMatrixRuleTitle: 'Regla Matriz CIES para Experiencia SENA (Curva de Aprendizaje)',
  senaMatrixRuleDetail:
    'En la matriz consolidada Base_de_datos_validacion_HV_2027_protegida se registra únicamente experiencia de instructor SENA sumada en su totalidad (perfil mínimo + experiencia adicional SENA). La columna "Años" debe permanecer en 0 y se reportan los totales netos en "Meses" y "Días".',
  noCumpleRuleDetail:
    'Todo aspirante marcado como NO CUMPLE debe llevar obligatoriamente la razón o causal clara y completa; nunca dejar la casilla vacía en la matriz consolidada.',
  zipExtractionTip:
    'Si las carpetas descargadas del aplicativo APE vienen comprimidas (.zip / .rar) y no permiten abrir los soportes, ejecute primero "Extraer todo" en su equipo antes de cargarlos.',
  committeeSupportNote:
    'La participación de evaluadores en el Comité Verificador se soporta con el correo oficial de convocatoria del Ordenador del Gasto (Subdirección de Centro) y el acta diaria de conformación del Comité Regional (la Circular 3-2026-000216 no exige resolución aparte).',
  driveDeliverables: [
    {
      step: '01',
      folder: 'Base_de_datos_validacion_HV_2027_protegida',
      action:
        'Registrar CUMPLE / NO CUMPLE (con razón obligatoria), Años SENA = 0 y el total acumulado de Meses y Días de experiencia como instructor SENA.',
    },
    {
      step: '02',
      folder: 'Evaluaciones Excel',
      action:
        'Subir el archivo Excel consolidado por cada Necesidad / Vacante (un archivo con todos los postulados evaluados en esa necesidad).',
    },
    {
      step: '03',
      folder: 'Evaluaciones PDF',
      action:
        'Subir el PDF individual firmado por cada hoja de vida evaluada, verificando previamente que toda la información sea completamente legible.',
    },
  ],
};

export const CNSC_CRITERIA_SOURCE_URL = 'https://www.cnsc.gov.co/node/66445';

export interface CnscUnifiedCriterionDoc {
  id: string;
  topic: string;
  title: string;
  evaluatorRule: string;
  pdfUrl: string;
}

export const CNSC_UNIFIED_CRITERIA_DOCS: CnscUnifiedCriterionDoc[] = [
  {
    id: 'cnsc-titulos-exterior',
    topic: 'Educación Exterior',
    title: 'Valoración de estudios y títulos obtenidos en el exterior (VRM y VA)',
    evaluatorRule:
      'Verifica apostilla/legalización, traducción oficial al español y exigencia de convalidación ante el Ministerio de Educación Nacional (obligatoria en básica/media y para valoración clasificatoria o posesión).',
    pdfUrl:
      'https://www.cnsc.gov.co/sites/default/files/2026-07/criterio-unificado-de-los-titulos-exterior.pdf',
  },
  {
    id: 'cnsc-funciones-implicitas',
    topic: 'Experiencia Relacionada',
    title: 'Reglas para valorar certificaciones con funciones implícitas',
    evaluatorRule:
      'Permite validar experiencia relacionada o profesional relacionada cuando las funciones se desprenden de la Constitución, la Ley, el MEFCL o la naturaleza inequívoca del cargo certificado.',
    pdfUrl:
      'https://www.cnsc.gov.co/sites/default/files/2026-07/criterio-u.-certificaciones-funciones-implicitas-exp.-rel.-y-prof.-rel.pdf',
  },
  {
    id: 'cnsc-casos-especiales',
    topic: 'Situaciones Especiales',
    title: 'Criterio Unificado de Situaciones Especiales VRM y VA + Anexo Técnico',
    evaluatorRule:
      'Lineamientos sobre certificaciones de contratos de prestación de servicios (certificado de ejecución o acta de liquidación), validez de firmas digitales/electrónicas (Ley 527/1999) y descuento estricto de tiempos traslapados.',
    pdfUrl:
      'https://www.cnsc.gov.co/sites/default/files/2026-07/anexo-tecnico-criterio-unificado-casos-especiales-vrm-y-va-ps-cnsc.pdf',
  },
  {
    id: 'cnsc-modif-casos-especiales',
    topic: 'Actualización Anexo',
    title: 'Complementación y modificación al Criterio Unificado de Casos Especiales',
    evaluatorRule:
      'Precisiones actualizadas al Anexo Técnico para resolver casos atípicos en verificación de requisitos mínimos y valoración de soportes documentales.',
    pdfUrl:
      'https://www.cnsc.gov.co/sites/default/files/2026-07/complementacion-y-modif.-cu-y-anexo-tecnico-casos-especiales-vrm-va.pdf',
  },
  {
    id: 'cnsc-psicologos',
    topic: 'Psicología',
    title: 'Adición al Criterio Unificado — Experiencia Profesional de Psicólogos',
    evaluatorRule:
      'En perfiles de Ciencias Sociales y Humanas cuenta desde terminación y aprobación de materias (con certificado); en perfiles del Área de la Salud (Ley 58/1983) desde expedición de tarjeta profesional o registro.',
    pdfUrl:
      'https://www.cnsc.gov.co/sites/default/files/2026-07/adicion-al-criterio-unificado-experiencia-psicologos-final.pdf',
  },
  {
    id: 'cnsc-ley-2418',
    topic: 'Inclusión · Ley 2418/2024',
    title: 'Valoración de Antecedentes — Artículo 5 de la Ley 2418 de 2024',
    evaluatorRule:
      'Criterios de accesibilidad universal y ajustes razonables para personas con discapacidad en valoración de mérito y antecedentes.',
    pdfUrl:
      'https://www.cnsc.gov.co/sites/default/files/2026-07/criterio-unificado-art.-5-de-la-ley-2418-de-2024-v-final.pdf',
  },
  {
    id: 'cnsc-criterio-base',
    topic: 'Marco General VRM/VA',
    title: 'Criterio Unificado Base de Verificación de Requisitos Mínimos y Antecedentes',
    evaluatorRule:
      'Documento marco de la CNSC con reglas generales sobre acreditación de educación formal, educación para el trabajo, certificaciones laborales y cómputo exacto de experiencia.',
    pdfUrl:
      'https://www.cnsc.gov.co/sites/default/files/2026-07/criterios_716.pdf',
  },
  {
    id: 'cnsc-complementacion-1',
    topic: 'Complementación VRM',
    title: 'Complementación del Criterio Unificado VRM y VA (Documento 1)',
    evaluatorRule:
      'Aclaraciones complementarias sobre validez formal de certificaciones laborales, firmas electrónicas y equivalencias educativas en verificación documental.',
    pdfUrl:
      'https://www.cnsc.gov.co/sites/default/files/2026-07/complementacion-del-criterio-unificado-vrm-y-va.pdf',
  },
  {
    id: 'cnsc-complementacion-2',
    topic: 'Complementación VRM',
    title: 'Complementación del Criterio Unificado VRM y VA (Documento 2)',
    evaluatorRule:
      'Directrices adicionales para la interpretación uniforme de títulos, actas de grado y constancias expedidas por entidades públicas y privadas.',
    pdfUrl:
      'https://www.cnsc.gov.co/sites/default/files/2026-07/complementacion-cu-vrm-y-va.pdf',
  },
];

export interface BenchmarkCaseStudyInfo {
  id: string;
  title: string;
  partner: string;
  url: string;
  keyResults: string;
  extractedCapabilities: string[];
  appliedInInstruSena: string;
}

export const CNSC_SERVINFORMACION_CASES: BenchmarkCaseStudyInfo[] = [
  {
    id: 'cnsc-caso-de-uso',
    title: 'CNSC: Verificación de documentos con Machine Learning',
    partner: 'Comisión Nacional del Servicio Civil (CNSC) · Servinformación · Google Cloud',
    url: 'https://servinformacion.com/estudios-de-caso/cnsc-caso-de-uso/#historia',
    keyResults:
      'Lectura, clasificación y validación automática de soportes contra la hoja de vida diligenciada y requisitos de vacante en arquitectura cloud escalable.',
    extractedCapabilities: [
      'Convalidación cruzada entre lo diligenciado en plataforma (HV) y los soportes físicos adjuntos.',
      'Extracción estructurada de metadatos documentales y comparación directa contra el perfil exigido.',
      'Procesamiento seguro orientado a privacidad de datos y alta concurrencia sin cuellos de botella.',
    ],
    appliedInInstruSena:
      'Implementado en InstruSENA 2027 mediante la Convalidación Cruzada (HV APE vs. Soportes), descompresión y clasificación automática de carpetas .ZIP APE, cola de concurrencia con borrado inmediato de temporales y matriz en tiempo real.',
  },
  {
    id: 'cnsc-servinformacion',
    title: 'CNSC: Automatización de Verificación de Requisitos Mínimos (VRM)',
    partner: 'Comisión Nacional del Servicio Civil (CNSC) · Servinformación · SIMO',
    url: 'https://servinformacion.com/estudios-de-caso/cnsc-servinformacion/#historia',
    keyResults:
      'Reducción del 40% en tiempos de verificación integrado con SIMO y 65% de asertividad base en validación de educación, demostrando el valor del enfoque Human-in-the-Loop.',
    extractedCapabilities: [
      'Separación y valoración diferenciada entre Educación Formal, ETDH y Educación Informal.',
      'Matriz requisito-contra-evidencia (VRM) para cada criterio exigido por la vacante.',
      'Enrutamiento inteligente según certeza para enfocar al evaluador humano en casos complejos o con alertas.',
    ],
    appliedInInstruSena:
      'Implementado mediante la taxonomía Formal / ETDH / Informal, la Matriz VRM requisito-a-evidencia, el Semáforo de Enrutamiento VRM (Aprobación Directa / Revisión Dirigida / Auditoría Humana) y el Panel de Asertividad Real del Comité.',
  },
];

export const DIRECTIVA_022_PGN_2026 = {
  code: 'Directiva N.º 022',
  date: '09 de diciembre de 2026',
  issuer: 'Procuraduría General de la Nación — Gregorio Eljach Pacheco',
  pdfUrl:
    '/assets/aistudio/DIRECTIVA_022_DEL_09_DE_DICIEMBRE_DE_2026_autenticidad_titulos_academicos_7dc1d01a.pdf',
  sigepWarning:
    'Numeral Octavo: El diligenciamiento o registro de la hoja de vida en el SIGEP II es una herramienta de gestión y consulta; NO constituye prueba de la autenticidad de los documentos aportados ni sustituye la verificación documental de la entidad.',
  dueProcessGuarantee:
    'Numeral Noveno (Arts. 29 y 83 C.P.): La sola existencia de una inconsistencia documental exige aclaración y NO podrá entenderse como declaración anticipada de falsedad ni como fundamento automático de una decisión desfavorable.',
  publicEntityResponseTerm:
    'Numeral Quinto: Las entidades públicas deben responder solicitudes de confirmación de certificaciones dentro de los diez (10) días hábiles (Art. 30 Ley 1437/2011, sustituido por Art. 1 Ley 1755/2015).',
  mandatoryTraceabilityNote:
    'Numeral Cuarto: De cada consulta debe quedar constancia escrita en el expediente con: (1) fuente consultada, (2) fecha, (3) resultado y (4) funcionario responsable.',
  verificationSources6: [
    'Institución educativa emisora (IES) directamente.',
    'SNIES y registros oficiales del sector educativo (reconocimiento de IES y registro calificado del programa).',
    'ICFES para confirmar presentación de exámenes Saber Pro o Saber TyT cuando sean requisito para obtener el título.',
    'Consejos profesionales y autoridades de tarjetas/matrículas, incluido el ReTHUS (área de la salud).',
    'Ministerio de Educación Nacional para resoluciones de homologación y convalidación de títulos del exterior (Res. 10687/2019).',
    'Cualquier otro medio idóneo que permita confirmar la autenticidad del documento.',
  ],
  riskPrioritizationCriteria: [
    'Empleos de los niveles directivo y asesor.',
    'Perfiles y contratos que exijan tarjeta, matrícula o autorización profesional.',
    'Áreas de salud, infraestructura, manejo de recursos públicos, control y asuntos jurídicos.',
    'Contratos de mayor cuantía, complejidad o impacto institucional.',
    'Certificaciones con inconsistencias en fechas, denominaciones, programas académicos, períodos laborales o funciones.',
  ],
  irregularityProtocol6Steps: [
    'Documentar el hallazgo y conservar las evidencias.',
    'Solicitar aclaración a la institución o empleador que presuntamente expidió el documento.',
    'Dar a la persona la oportunidad de pronunciarse y aportar pruebas (debido proceso).',
    'Denunciar ante la Fiscalía General de la Nación los hechos que puedan constituir conducta punible.',
    'Poner en conocimiento de la Oficina de Control Disciplinario Interno o de la Procuraduría General de la Nación (Ley 1952/2019).',
    'Adoptar las decisiones administrativas, laborales o contractuales correspondientes (Art. 5 Ley 190/1995, Decreto 1083/2015, Ley 1437/2011, Arts. 44–45 Ley 80/1993).',
  ],
  reportingMilestones: [
    {
      label: 'Informe Inicial (30 días hábiles)',
      detail:
        'Plan de acción a la Procuraduría Delegada Preventiva con responsables, procedimientos, expedientes (servidores/contratistas), criterios de riesgo y cronograma.',
    },
    {
      label: 'Informe de Resultados (90 días hábiles)',
      detail:
        'Reporte agregado (sin datos personales innecesarios — Ley 1581/2012) con % de avance, títulos/certificaciones comprobados, mecanismos, inconsistencias y medidas preventivas.',
    },
  ],
};

export const LINEAMIENTOS_SELECCION_2027 = {
  code: 'Rad. 1-1010 · GD-F-011 V.010',
  title: 'Lineamientos metodológicos para la selección en el Banco de Instructores 2027',
  issuer: 'Dirección General SENA — fr. Ricardo Ernesto Torres Castro',
  approvedBy: 'Aprobó: Leonora Barragán Bedoya (Directora de Formación Profesional)',
  pdfUrl: '/assets/aistudio/Punto2_LineamientosSeleccionBancoInstructores_aa5e7a11.pdf',
  nationalMetrics: [
    { label: 'Postulaciones', value: '106.628' },
    { label: 'Instructores a contratar', value: '21.582' },
    { label: 'Necesidades reportadas', value: '11.281' },
    { label: 'Cobertura nacional', value: '118 centros · 33 regionales' },
    { label: 'Plazo del proceso', value: '10 días' },
  ],
  roles: [
    {
      num: '01',
      actor: 'Centros de Formación',
      responsibility:
        'El subdirector y su equipo técnico/administrativo verifican todas las postulaciones de cada vacante, registran CUMPLE / NO CUMPLE con causa y soporte, identifican prelaciones acreditadas, suscriben el acta y validan certificaciones y títulos de preseleccionados conforme a la Directiva 022 del 9 de diciembre de 2026 (PGN).',
    },
    {
      num: '02',
      actor: 'Comités Regionales (33 instancias)',
      responsibility:
        'Designados por el Director General; revisan certificaciones emitidas por los centros, aplican los criterios objetivos de la DFP, devuelven casos con inconsistencias para aclaración/ajuste y expiden el acta regional motivada con los preseleccionados.',
    },
    {
      num: '03',
      actor: 'Delegados de Dirección General',
      responsibility:
        'Acompañan comités regionales, verifican integridad de certificaciones, aplican controles aleatorios por regional y revisan alertas antes del cierre de cada vacante (carácter complementario, sin sustituir al Centro ni al Comité).',
    },
    {
      num: '04',
      actor: 'Dirección de Formación Profesional y Soporte Tecnológico',
      responsibility:
        'Unifica criterios técnicos, acompaña a los equipos de selección y garantiza el registro íntegro de resultados.',
    },
    {
      num: '05',
      actor: 'Dirección de Empleo y Trabajo',
      responsibility:
        'Genera los reportes oficiales por vacantes en el aplicativo Banco de Instructores APE 2027.',
    },
  ],
  stages: [
    {
      stage: 'Primera etapa',
      title: 'Verificación integral y preselección inicial en Centros',
      detail:
        'Revisión individual de formación académica, experiencia e idoneidad de la totalidad de postulados, registro obligatorio de causales de incumplimiento y elaboración del acta sustentada con perfil, criterios y propuesta de preselección.',
    },
    {
      stage: 'Segunda etapa',
      title: 'Validación y selección por Comités Regionales',
      detail:
        'Revisión de certificaciones emitidas por los centros, verificación uniforme de criterios institucionales, devolución al centro ante inconsistencias para ajuste y expedición del acta regional de selección debidamente motivada.',
    },
    {
      stage: 'Tercera etapa',
      title: 'Acompañamiento, seguimiento y control de Delegados DG',
      detail:
        'Revisión aleatoria de expedientes por regional y atención de alertas o inconsistencias documentadas antes del cierre de la vacante, fortaleciendo trazabilidad y transparencia.',
    },
  ],
  schedule10Days: [
    {
      period: 'Día 1',
      activity:
        'Socialización de criterios institucionales, designación de responsables y capacitación sobre el uso del aplicativo.',
    },
    {
      period: 'Días 2 al 5',
      activity:
        'Verificación integral de requisitos de los aspirantes por parte de los centros de formación.',
    },
    {
      period: 'Días 5 y 6',
      activity: 'Consolidación de resultados y elaboración de las actas.',
    },
    {
      period: 'Días 6 al 8',
      activity:
        'Desarrollo de los comités regionales, validación de certificaciones y definición de los aspirantes preseleccionados.',
    },
    {
      period: 'Días 7 al 9',
      activity:
        'Acompañamiento de delegados de Dirección General, revisión aleatoria de actas, atención de alertas y corrección de inconsistencias.',
    },
    {
      period: 'Día 10',
      activity:
        'Consolidación de resultados regionales y presentación del informe ejecutivo a la Dirección General.',
    },
  ],
};
