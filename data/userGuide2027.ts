export type GuideTargetTab =
  | 'idoneidad'
  | 'revision'
  | 'preseleccion'
  | 'normativa'
  | null;

export type GuideScreenshotKey =
  | 'overview'
  | 'idoneidad'
  | 'revision'
  | 'preseleccion'
  | 'normativa';

export interface GuideStepCallout {
  number: number;
  x: number; // percentage 0..100 on 1600x920 screenshot
  y: number; // percentage 0..100 on 1600x920 screenshot
  title: string;
  whatToDo: string;
  whyItMatters: string;
}

export interface GuideChapter {
  id: string;
  number: string;
  title: string;
  shortTitle: string;
  targetTab: GuideTargetTab;
  targetTabLabel?: string;
  screenshotKey: GuideScreenshotKey;
  screenshotCaption: string;
  summary: string;
  expectedOutcome: string;
  steps: GuideStepCallout[];
  practicalTips: string[];
  commonMistakes: string[];
}

export interface GuideRoleOverview {
  role: string;
  focus: string;
  primaryModules: string;
  keyDeliverable: string;
}

export interface GuideFaqItem {
  question: string;
  answer: string;
}

export const GUIDE_INTRO_2027 = {
  headline: '¿Para qué sirve InstruSENA 2027?',
  lead:
    'InstruSENA 2027 es la herramienta digital de apoyo para el Comité Evaluador del SENA Regional Huila durante el proceso del Banco de Instructores Vigencia 2027 (Circular 3-2026-000216). Sirve para verificar la idoneidad académica y laboral de cada aspirante, auditar sus 27 soportes precontractuales, corroborar la autenticidad de certificados ante las entidades emisoras, ordenar objetivamente a los preseleccionados (g.1, g.2 y g.3), controlar la ventana de aceptación de 36 horas y generar automáticamente las actas PDF y la matriz consolidada en Excel.',
  stageNote:
    'Diseñada específicamente para la etapa crítica de Verificación de Requisitos y Preselección (09 al 20 de diciembre de 2026), tras el cierre de inscripciones del 7 de diciembre en la nueva plataforma del Banco de Instructores 2027.',
  fourStepJourney: [
    {
      step: '01',
      title: 'Evaluar Idoneidad',
      detail:
        'Valida títulos, nivel formativo (incluyendo Cursos Cortos y Tecnólogo), meses de experiencia sin traslapes y causal obligatoria si es NO CUMPLE.',
    },
    {
      step: '02',
      title: 'Revisar 27 Soportes y Corroborar',
      detail:
        'Verifica identidad, fechas y autenticidad documental; consulta teléfonos/correos de cada entidad emisora y deja constancia en la Bitácora.',
    },
    {
      step: '03',
      title: 'Ordenar Preselección y 36 Horas',
      detail:
        'Consolida aspirantes por Código de Necesidad, aplica prelación g.1 / g.2 / g.3, controla el reloj de 36 horas y exporta la matriz Excel.',
    },
    {
      step: '04',
      title: 'Consultar Normativa en Vivo',
      detail:
        'Revisa novedades del micrositio SENA 2027, abre los PDF oficiales de la convocatoria y analiza matrices o estudios previos (.pdf, .docx, .xlsx).',
    },
  ],
};

export const USER_ROLES_OVERVIEW: GuideRoleOverview[] = [
  {
    role: 'Evaluador / Instructor designado',
    focus:
      'Carga hojas de vida y certificados, ejecuta la auditoría de Idoneidad y la Revisión de 27 puntos, llama o escribe a las entidades emisoras para validar autenticidad y registra el resultado en la Bitácora.',
    primaryModules: 'Idoneidad · Revisión · Centro Normativo',
    keyDeliverable: 'Concepto CUMPLE / NO CUMPLE con causal y Actas PDF individuales.',
  },
  {
    role: 'Coordinador Académico',
    focus:
      'Verifica coherencia con el diseño curricular (Alternativas 1 y 2 en Formación Complementaria y título superior en Tecnólogo), revisa causales C-01 a C-06, consolida expedientes por Código de Necesidad y documenta criterios de desempate.',
    primaryModules: 'Idoneidad · Preselección · Centro Normativo',
    keyDeliverable: 'Listado priorizado (g.1, g.2, g.3) y revisión técnica de actas.',
  },
  {
    role: 'Subdirector de Centro / Ordenador del Gasto',
    focus:
      'Supervisa el avance de la jornada 09–20 dic, verifica alertas del micrositio SENA 2027, controla vencimientos de la ventana de 36 horas (y re-notificaciones por fuerza mayor SENA) y valida soportes finales con firma y Excel.',
    primaryModules: 'Preselección · Centro Normativo',
    keyDeliverable: 'Matriz Excel consolidada y Vo.Bo. en Actas PDF Regional Huila.',
  },
];

export const GUIDE_CHAPTERS_2027: GuideChapter[] = [
  {
    id: 'capitulo-1-navegacion',
    number: '01',
    title: 'Navegación General y Primeros Pasos',
    shortTitle: '01. Inicio y Navegación',
    targetTab: null,
    screenshotKey: 'overview',
    screenshotCaption:
      'Vista panorámica de la barra superior de InstruSENA 2027, el acceso a sus cinco módulos principales y el cambio entre Modo Claro y Modo Oscuro.',
    summary:
      'Antes de revisar tu primer aspirante, conoce cómo moverte por la aplicación. Todo funciona desde una barra superior fija de una sola fila y tus registros de Preselección y Bitácora se guardan automáticamente en tu navegador.',
    expectedOutcome:
      'Ubicar en segundos cada herramienta sin perder información al cambiar de pestaña.',
    steps: [
      {
        number: 1,
        x: 10,
        y: 8,
        title: 'Identificador InstruSENA 2027',
        whatToDo:
          'Haz clic en "InstruSENA 2027" en la esquina superior izquierda siempre que desees regresar rápidamente al módulo inicial de Idoneidad.',
        whyItMatters:
          'Actúa como botón de inicio rápido sin recargar la página ni borrar los registros ya guardados en Preselección.',
      },
      {
        number: 2,
        x: 49,
        y: 8,
        title: 'Menú principal de 5 pestañas',
        whatToDo:
          'Alterna libremente entre Idoneidad, Revisión, Preselección (que muestra entre paréntesis cuántos aspirantes llevas consolidados), Centro Normativo y esta Guía de Uso.',
        whyItMatters:
          'La línea verde inferior te indica en todo momento en qué módulo te encuentras trabajando.',
      },
      {
        number: 3,
        x: 90,
        y: 8,
        title: 'Botón Modo Claro / Modo Oscuro',
        whatToDo:
          'Pulsa este botón para cambiar entre fondo claro (ideal para oficinas iluminadas) y fondo oscuro (ideal para jornadas extensas de evaluación nocturna).',
        whyItMatters:
          'Reduce la fatiga visual; la aplicación recuerda tu preferencia automáticamente en próximas visitas.',
      },
      {
        number: 4,
        x: 26,
        y: 52,
        title: 'Flujo natural de un expediente',
        whatToDo:
          'Sigue el recorrido recomendado: primero evalúa el perfil en Idoneidad, luego audita sus 27 soportes en Revisión y guarda ambos resultados en Preselección con un solo clic.',
        whyItMatters:
          'Si usas el mismo número de cédula en Idoneidad y Revisión, la aplicación unifica automáticamente ambos análisis en una sola fila del tablero de Preselección.',
      },
      {
        number: 5,
        x: 74,
        y: 52,
        title: 'Guardado local y descargas oficiales',
        whatToDo:
          'Descarga tus actas PDF individuales desde Idoneidad o Revisión, y al cierre de la jornada exporta el libro completo de Excel (.xlsx) desde Preselección.',
        whyItMatters:
          'Tus datos se guardan en el navegador del equipo actual; exportar el Excel al final del día garantiza respaldo institucional compartible con el Comité.',
      },
    ],
    practicalTips: [
      'Usa siempre el mismo número de cédula (sin puntos ni espacios) al evaluar un aspirante en Idoneidad y en Revisión para que ambos resultados se combinen automáticamente.',
      'Mantén abierta la aplicación en un navegador estándar (Chrome o Edge) y evita el modo incógnito si deseas conservar el historial local entre sesiones.',
    ],
    commonMistakes: [
      'Cerrar el día sin descargar la matriz Excel de respaldo cuando trabajas desde un computador compartido.',
      'Borrar los datos del navegador antes de exportar tus registros de Preselección y Bitácora.',
    ],
  },
  {
    id: 'capitulo-2-idoneidad',
    number: '02',
    title: 'Módulo Idoneidad: Evaluar Hojas de Vida y Soportes',
    shortTitle: '02. Idoneidad 2027',
    targetTab: 'idoneidad',
    targetTabLabel: 'Ir al módulo Idoneidad',
    screenshotKey: 'idoneidad',
    screenshotCaption:
      'Pantalla de Evaluación de Idoneidad 2027: datos del aspirante, selector de Nivel Formativo (incluyendo Formación Complementaria / Cursos Cortos), carga de soportes y dictamen con causal APE.',
    summary:
      'Aquí determinas si un aspirante CUMPLE o NO CUMPLE con el perfil académico y la experiencia exigida por el diseño curricular, aplicando todas las reglas de la Circular 3-2026-000216.',
    expectedOutcome:
      'Dictamen técnico fundamentado, cálculo de meses sin traslapes, causal APE lista para copiar, Acta PDF firmable y aspirante guardado en Preselección.',
    steps: [
      {
        number: 1,
        x: 24,
        y: 34,
        title: 'Código de Necesidad, Cédula y Nombre',
        whatToDo:
          'Digita el Código de Necesidad o Perfil (ej. CIES-ADSO-01 o CIES-FC-11220159), el número de documento y el nombre completo del aspirante.',
        whyItMatters:
          'El Código de Necesidad permite agrupar automáticamente en Preselección a todos los candidatos que compiten por la misma vacante.',
      },
      {
        number: 2,
        x: 24,
        y: 47,
        title: 'Nivel Formativo a orientar y Modalidad 2027',
        whatToDo:
          'Despliega "Nivel formativo a orientar" y elige entre Formación Complementaria / Cursos Cortos, Auxiliar / Operario, Técnico, Tecnólogo o Especialización Tecnológica. Luego selecciona la modalidad contractual (160h, 120h, 80h o Por Horas) y, si deseas, la tarifa base.',
        whyItMatters:
          'Si eliges Tecnólogo, la app exige obligatoriamente título superior (Lit. c). Si eliges Formación Complementaria / Cursos Cortos, evalúa contra la sección 5 (Perfil Técnico del Instructor) y sus Alternativas 1 y 2 sin aplicar la restricción de Tecnólogo.',
      },
      {
        number: 3,
        x: 68,
        y: 35,
        title: 'Perfil del Diseño Curricular y botón "Cargar perfil ejemplo"',
        whatToDo:
          'Pega el perfil técnico del diseño curricular o estudio previo en el cuadro de texto. Si deseas hacer una prueba rápida, pulsa "Cargar perfil ejemplo" (carga un perfil de Tecnólogo o el diseño 11220159 si elegiste Formación Complementaria).',
        whyItMatters:
          'Entre más exacto sea el perfil pegado (NBC, tarjeta profesional, meses docentes y laborales), más precisa será la verificación automática.',
      },
      {
        number: 4,
        x: 68,
        y: 57,
        title: 'Carga de soportes por categoría y botón Ejecutar',
        whatToDo:
          'Adjunta los PDF o imágenes en sus zonas correspondientes: Académicos, Experiencia y Protección Especial 2026 (si aplica). Luego pulsa "Ejecutar Evaluación de Idoneidad 2027".',
        whyItMatters:
          'El sistema analiza cada certificado, detecta traslapes de fechas, identifica años de experiencia SENA (>10 años para g.2) y reconoce las entidades emisoras.',
      },
      {
        number: 5,
        x: 34,
        y: 78,
        title: 'Dictamen, Causal Tipificada APE y Entidad Emisora clicable',
        whatToDo:
          'Revisa el resultado CUMPLE o NO CUMPLE. Si es NO CUMPLE, ajusta si lo requieres el código oficial (C-01 a C-06) y copia la causal redactada para pegarla en APE. Haz clic sobre el nombre de cualquier Universidad o Empresa detectada para abrir sus teléfonos y correos de verificación.',
        whyItMatters:
          'Cumple el Literal f de la Circular 216 (causal obligatoria en APE) y facilita corroborar la autenticidad de títulos y certificados laborales.',
      },
      {
        number: 6,
        x: 78,
        y: 78,
        title: 'Guardar en Preselección y Descargar Acta PDF',
        whatToDo:
          'Pulsa "Guardar en Preselección" para enviar este aspirante al tablero comparador y haz clic en "Descargar Acta PDF (Regional Huila)" para obtener el soporte oficial con bitácora y espacio de firmas.',
        whyItMatters:
          'Evita transcribir datos manualmente a hojas de cálculo y deja evidencia documental inmediata para el Comité.',
      },
    ],
    practicalTips: [
      'Marca la casilla de Protección Constitucional Especial (2026) cuando el aspirante haya sido contratado en 2026 bajo Circular 246/2025 y adjunte los soportes médicos o jurídicos vigentes.',
      'Si evalúas Cursos Cortos (Formación Complementaria), copia completa la página 4 del diseño curricular ("5. PERFIL TÉCNICO DEL INSTRUCTOR" con Alternativa 1 y Alternativa 2).',
    ],
    commonMistakes: [
      'Dejar seleccionado "Tecnólogo" al evaluar un curso de Formación Complementaria (eso activaría erróneamente la exigencia de título superior al tecnológico).',
      'Olvidar pulsar "Guardar en Preselección" después de revisar el dictamen.',
    ],
  },
  {
    id: 'capitulo-3-revision',
    number: '03',
    title: 'Módulo Revisión Documental (27 Puntos) y Corroboración',
    shortTitle: '03. Revisión y Corroboración',
    targetTab: 'revision',
    targetTabLabel: 'Ir al módulo Revisión',
    screenshotKey: 'revision',
    screenshotCaption:
      'Auditoría precontractual de los 27 documentos, detección de entidades emisoras clicables y ventana modal con datos de contacto oficiales y Bitácora de Corroboración.',
    summary:
      'Audita de forma masiva los 27 documentos precontractuales, valida que el nombre y la cédula coincidan en todos los archivos y corrobora directamente la autenticidad ante cada entidad emisora.',
    expectedOutcome:
      'Lista de chequeo de 27 puntos verificada, llamadas/correos de corroboración registrados en la Bitácora, Acta PDF de revisión y conteo vinculado al aspirante en Preselección.',
    steps: [
      {
        number: 1,
        x: 24,
        y: 28,
        title: 'Cargue masivo de archivos del expediente',
        whatToDo:
          'Arrastra o selecciona todos los PDF o imágenes del aspirante (cédula, SIGEP II, RUT, certificación bancaria, examen médico, antecedentes, títulos, certificaciones) y pulsa "Iniciar Auditoría Documental".',
        whyItMatters:
          'Procesa el expediente completo en una sola pasada y clasifica automáticamente cada documento frente al protocolo de 27 puntos.',
      },
      {
        number: 2,
        x: 24,
        y: 48,
        title: 'Verificación de Identidad y Filtros rápidos',
        whatToDo:
          'Comprueba el recuadro de Identidad (nombres y cédula coincidentes entre archivos) y usa los filtros (Todos, Correctos, Observación, Faltantes, Con Entidad) para enfocarte en lo pendiente.',
        whyItMatters:
          'Detecta inmediatamente suplantaciones, errores de digitación o documentos vencidos (como RUT o certificación bancaria mayores a 30 días).',
      },
      {
        number: 3,
        x: 27,
        y: 72,
        title: 'Pulsar sobre el nombre de la Entidad Emisora',
        whatToDo:
          'En cualquier documento que muestre una entidad emisora (Universidad, Empresa, Entidad Pública o Consejo Profesional), haz clic directamente sobre su nombre subrayado.',
        whyItMatters:
          'La app realiza una búsqueda exhaustiva en vivo para mostrar únicamente los datos oficiales de contacto (teléfonos, correos, NIT, dirección y portal de validación) de esa entidad.',
      },
      {
        number: 4,
        x: 73,
        y: 44,
        title: 'Llamar o escribir desde el Modal de Contacto',
        whatToDo:
          'En la ventana emergente, copia con un clic el teléfono o correo oficial de la entidad, o abre su portal de verificación de títulos/certificados.',
        whyItMatters:
          'Respalda el Numeral XI de los Términos de Uso: todo documento debe ser verificado para garantizar 100% su veracidad y autenticidad.',
      },
      {
        number: 5,
        x: 73,
        y: 72,
        title: 'Registrar en la Bitácora de Corroboración',
        whatToDo:
          'Dentro del mismo modal, selecciona el canal usado (Llamada telefónica, Correo electrónico, Portal oficial o Presencial), el resultado (Confirmado auténtico, Pendiente o Inconsistencia/Alerta), anota con quién hablaste y pulsa "Guardar en Bitácora".',
        whyItMatters:
          'Esa constancia queda guardada permanentemente y se imprime automáticamente en las Actas PDF y en la hoja 3 del archivo Excel.',
      },
      {
        number: 6,
        x: 42,
        y: 88,
        title: 'Vincular a Preselección y descargar Acta PDF',
        whatToDo:
          'Pulsa "Vincular a Preselección" para asociar el conteo de documentos (Correctos / Observación / Faltantes) a la ficha del aspirante, y descarga el Acta PDF de Revisión.',
        whyItMatters:
          'El Coordinador y el Subdirector verán en Preselección cuántos soportes están al día sin tener que abrir archivo por archivo.',
      },
    ],
    practicalTips: [
      'Usa el filtro "Con Entidad" para hacer una ronda rápida de llamadas o correos a todas las empresas y universidades del aspirante.',
      'Si detectas una inconsistencia grave o documento presuntamente adulterado, regístralo como "Inconsistencia / Alerta" en la Bitácora y asigna causal C-04 en Idoneidad.',
    ],
    commonMistakes: [
      'Llamar a la entidad emisora y olvidar registrar el nombre de la persona que atendió en la Bitácora de Corroboración.',
      'Aprobar un RUT o certificación bancaria sin verificar que la fecha de generación sea menor a 30 días.',
    ],
  },
  {
    id: 'capitulo-4-preseleccion',
    number: '04',
    title: 'Módulo Preselección, Prelación (g.1–g.3) y Ventana de 36 Horas',
    shortTitle: '04. Preselección y 36h',
    targetTab: 'preseleccion',
    targetTabLabel: 'Ir al módulo Preselección',
    screenshotKey: 'preseleccion',
    screenshotCaption:
      'Tablero comparador de Preselección 2027 agrupado por Código de Necesidad, con orden automático Circular 216 (g.1, g.2, g.3), estados APE, reloj en vivo de 36 horas y exportación a Excel.',
    summary:
      'Es el centro de control para el Comité del 09 al 20 de diciembre de 2026. Compara aspirantes de una misma necesidad, los ordena estrictamente según el Literal g de la Circular 216 y vigila el vencimiento de las 36 horas de aceptación.',
    expectedOutcome:
      'Orden de elegibilidad transparente y auditado por necesidad, control en tiempo real de las 36 horas y matriz Excel consolidada de 3 hojas.',
    steps: [
      {
        number: 1,
        x: 24,
        y: 22,
        title: 'Indicadores de etapa y registro manual opcional',
        whatToDo:
          'Revisa el resumen superior (Total evaluados, CUMPLE, Preseleccionados con reloj activo y NO CUMPLE). Si necesitas ingresar un aspirante que ya evaluaste fuera de la app, pulsa "Agregar aspirante manualmente".',
        whyItMatters:
          'Te ofrece una radiografía inmediata del avance del Centro durante la ventana del 09 al 20 de diciembre.',
      },
      {
        number: 2,
        x: 26,
        y: 44,
        title: 'Agrupación por Necesidad y Orden Automático g.1 → g.2 → g.3',
        whatToDo:
          'Cada bloque agrupa los aspirantes por su Código de Necesidad y los ordena automáticamente: primero los CUMPLE en orden g.1 (Protección Constitucional 2026), luego g.2 (Curva >10 años SENA, desempatando por mayor experiencia específica) y luego g.3 (Criterios Objetivos DFP).',
        whyItMatters:
          'Aplica fielmente el Literal g de la Circular 3-2026-000216 eliminando errores manuales de ordenamiento.',
      },
      {
        number: 3,
        x: 42,
        y: 62,
        title: 'Nota de justificación / criterio de desempate',
        whatToDo:
          'Cuando dos aspirantes compartan el mismo nivel (por ejemplo ambos en g.2 o g.3), escribe en el campo de justificación la razón objetiva del desempate según DFP.',
        whyItMatters:
          'Esta nota se guarda automáticamente y queda registrada en la columna de trazabilidad del Excel final.',
      },
      {
        number: 4,
        x: 63,
        y: 58,
        title: 'Selector de Estado APE',
        whatToDo:
          'Actualiza el estado del aspirante conforme avanza en el aplicativo APE: Para verificación HV → CUMPLE / NO CUMPLE → Preseleccionado → Seleccionado → Contratado.',
        whyItMatters:
          'Al cambiar un aspirante a "Preseleccionado", el sistema enciende automáticamente el contador regresivo de 36 horas.',
      },
      {
        number: 5,
        x: 84,
        y: 58,
        title: 'Control de la Ventana de 36 Horas',
        whatToDo:
          'Observa el reloj restante (se marca en alerta cuando faltan menos de 6 horas). Si el aspirante acepta a tiempo, pulsa "Confirmar aceptación" (pasa a Seleccionado). Si vence sin respuesta, pulsa "Devolver a Cumple". Solo en caso de falla atribuible exclusivamente al SENA, usa "Re-notificar (Fuerza Mayor)" dejando constancia del motivo.',
        whyItMatters:
          'Asegura cumplimiento estricto del Literal i de la Circular 216 y deja soporte de cualquier re-notificación excepcional.',
      },
      {
        number: 6,
        x: 84,
        y: 22,
        title: 'Exportar Matriz Consolidada a Excel (.xlsx)',
        whatToDo:
          'Pulsa "Exportar Excel (.xlsx)" en la parte superior derecha para descargar un libro con 3 hojas listas para el Comité: Preseleccion_2027, Causales_NO_CUMPLE y Bitacora_Corroboracion.',
        whyItMatters:
          'Entrega en un solo archivo todo el soporte operativo para revisión del Coordinador Académico, Subdirector y registro en APE.',
      },
    ],
    practicalTips: [
      'Usa la barra de búsqueda y los filtros de estado APE para encontrar rápidamente a los aspirantes cuya ventana de 36 horas está próxima a vencer.',
      'Pulsa "Verificar novedades micrositio" desde el encabezado de Preselección al iniciar cada jornada para confirmar si Dirección General publicó alguna ampliación o circular aclaratoria.',
    ],
    commonMistakes: [
      'Usar "Re-notificar (Fuerza Mayor)" por olvido del aspirante: la Circular 216 solo lo permite por fuerza mayor atribuible exclusivamente al SENA.',
      'Asignar códigos de necesidad escritos de forma distinta (ej. "ADSO 1" vs "ADSO-01") para vacantes que deberían compararse juntas.',
    ],
  },
  {
    id: 'capitulo-5-normativa',
    number: '05',
    title: 'Módulo Centro Normativo 2027 y Analizador de Archivos',
    shortTitle: '05. Centro Normativo',
    targetTab: 'normativa',
    targetTabLabel: 'Ir al Centro Normativo',
    screenshotKey: 'normativa',
    screenshotCaption:
      'Centro Normativo 2027: Monitor en Vivo del micrositio SENA, acceso directo a PDFs oficiales, Consultor Normativo con Google Search y Analizador de archivos (.pdf, .docx, .xlsx, .pptx).',
    summary:
      'Centraliza las fuentes oficiales de la convocatoria 2027, monitorea en tiempo real cualquier cambio en el micrositio del SENA y te permite analizar documentos externos o hacer consultas normativas respaldadas.',
    expectedOutcome:
      'Decisiones del Comité respaldadas en la Circular 3-2026-000216 vigente, novedades del micrositio verificadas al día y lectura rápida de matrices o estudios previos.',
    steps: [
      {
        number: 1,
        x: 83,
        y: 23,
        title: 'Monitor en Vivo del Micrositio SENA 2027',
        whatToDo:
          'Pulsa "Verificar novedades ahora" para que el sistema consulte en vivo el micrositio oficial del Banco de Instructores 2027 y reporte alertas críticas, cambios de fechas o aclaraciones recientes.',
        whyItMatters:
          'Evita tomar decisiones con fechas desactualizadas durante la etapa del 09 al 20 de diciembre.',
      },
      {
        number: 2,
        x: 24,
        y: 46,
        title: 'PDFs Oficiales y Modalidades 2027',
        whatToDo:
          'Abre directamente la Circular 3-2026-000216 y los Términos y Condiciones de Uso de la plataforma APE, y consulta el cuadro rápido de modalidades (160h / 100%, 120h / 75%, 80h / 50% y Por Horas).',
        whyItMatters:
          'Tienes siempre a un clic los textos jurídicos exactos para citar en actas o respuestas a reclamaciones.',
      },
      {
        number: 3,
        x: 68,
        y: 46,
        title: 'Cronograma Oficial y Ciclo APE',
        whatToDo:
          'Revisa la etapa destacada "En curso" (09 al 20 de diciembre de 2026) y el diagrama del ciclo de estados APE desde Inscrito hasta Contratado.',
        whyItMatters:
          'Sirve como referencia rápida en reuniones de Comité para ubicar plazos y responsables.',
      },
      {
        number: 4,
        x: 24,
        y: 78,
        title: 'Consultor Normativo en Vivo (Google Search)',
        whatToDo:
          'Escribe una pregunta concreta (o selecciona una de las consultas frecuentes sugeridas) y pulsa "Consultar" para recibir una respuesta fundamentada con enlaces verificables.',
        whyItMatters:
          'Resuelve dudas puntuales sobre ampliación regional/nacional, contrato realidad, austeridad del gasto o requisitos del PAA 2027.',
      },
      {
        number: 5,
        x: 72,
        y: 78,
        title: 'Analizador de Archivos (.pdf, .docx, .xlsx, .pptx)',
        whatToDo:
          'Carga un estudio previo, una matriz de perfiles en Excel, un diseño curricular en PDF o un acta en Word. El sistema extrae resumen ejecutivo, puntos clave, tabla de datos, alertas y te permite hacerle preguntas directas al archivo.',
        whyItMatters:
          'Ahorra tiempo revisando documentos extensos y también detecta si el archivo tiene una entidad emisora para abrir sus datos de contacto.',
      },
    ],
    practicalTips: [
      'Puedes subir el PDF completo de un diseño curricular de Formación Complementaria en el Analizador de Archivos y preguntarle: "¿Cuál es el Perfil Técnico del Instructor y sus Alternativas 1 y 2?".',
      'Ejecuta "Verificar novedades ahora" al menos una vez al inicio de cada mañana durante el periodo del 09 al 20 de diciembre.',
    ],
    commonMistakes: [
      'Confiar en información de convocatorias de años anteriores: en 2027 la plataforma es nueva, no hay migración de hojas de vida y solo se permite postularse a un perfil en un solo Centro.',
    ],
  },
];

export const GUIDE_FAQ_2027: GuideFaqItem[] = [
  {
    question: '¿Se pierden mis aspirantes guardados si cierro la pestaña o recargo la página?',
    answer:
      'No. Todos los registros de Preselección y la Bitácora de Corroboración se almacenan automáticamente en la memoria local (localStorage) de tu navegador en ese equipo. Sin embargo, para compartir el trabajo con el Comité o conservar un archivo institucional permanente, te recomendamos pulsar "Exportar Excel (.xlsx)" al finalizar cada jornada.',
  },
  {
    question: '¿Cómo evalúo correctamente a un aspirante de Formación Complementaria o Cursos Cortos?',
    answer:
      'En el módulo Idoneidad selecciona "Formación Complementaria / Cursos Cortos" en la lista "Nivel formativo a orientar" y pega la sección "5. PERFIL TÉCNICO DEL INSTRUCTOR" del diseño curricular (Alternativa 1 y Alternativa 2). Así el sistema evaluará contra los Núcleos Básicos de Conocimiento (NBC), competencias y meses de experiencia de cada alternativa sin exigir erróneamente título superior al nivel tecnológico.',
  },
  {
    question: '¿Qué hago si un documento parece alterado o no logro confirmar su veracidad?',
    answer:
      'Haz clic sobre el nombre de la entidad emisora para consultar sus teléfonos y correos oficiales, realiza la validación directa y registra el hallazgo como "Inconsistencia / Alerta" en la Bitácora de Corroboración. En Idoneidad asigna estado NO CUMPLE con la causal tipificada C-04 y deja el soporte adjunto en el Acta PDF para conocimiento de la Subdirección.',
  },
  {
    question: '¿Cuándo se puede re-notificar a un aspirante después de vencidas las 36 horas?',
    answer:
      'De acuerdo con el Literal i de la Circular 3-2026-000216, si el aspirante no acepta dentro de las 36 horas subsiguientes a la notificación, regresa automáticamente a estado "Cumple". Únicamente procede una re-notificación cuando exista fuerza mayor atribuible exclusivamente al SENA (por ejemplo, caída verificada de la plataforma APE), dejando registrada la justificación en el botón "Re-notificar (Fuerza Mayor)".',
  },
  {
    question: '¿Los resultados de Idoneidad y Revisión se duplican si guardo ambos en Preselección?',
    answer:
      'No, siempre que el número de cédula coincida. La aplicación detecta automáticamente el documento de identidad y combina el dictamen de Idoneidad con el conteo de los 27 puntos de Revisión Documental en una sola fila consolidada.',
  },
];
