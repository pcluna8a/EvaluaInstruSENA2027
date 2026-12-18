import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  HelpCircle,
  Loader2,
  Maximize2,
  X,
  AlertTriangle,
} from 'lucide-react';
import { NO_CUMPLE_CAUSALS_CATALOG } from '../data/normativa2027';
import {
  GUIDE_CHAPTERS_2027,
  GUIDE_FAQ_2027,
  GUIDE_INTRO_2027,
  USER_ROLES_OVERVIEW,
  type GuideChapter,
  type GuideTargetTab,
} from '../data/userGuide2027';
import { renderGuideScreenshotDataUrl } from '../utils/guideScreenshotRenderer';
import { generateUserGuidePdf } from '../utils/userGuidePdfGenerator';

interface GuiaUsoViewProps {
  onNavigateTab: (tab: Exclude<GuideTargetTab, null>) => void;
}

export const GuiaUsoView: React.FC<GuiaUsoViewProps> = ({ onNavigateTab }) => {
  const [screenshots, setScreenshots] = useState<Record<string, string>>({});
  const [selectedCalloutByChapter, setSelectedCalloutByChapter] = useState<
    Record<string, number>
  >(() => {
    const initial: Record<string, number> = {};
    GUIDE_CHAPTERS_2027.forEach((ch) => {
      initial[ch.id] = 1;
    });
    return initial;
  });
  const [zoomedChapter, setZoomedChapter] = useState<GuideChapter | null>(null);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfSuccess, setPdfSuccess] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  // Render crisp HD screenshots on mount (without baked pins so HTML pins are interactive)
  useEffect(() => {
    const map: Record<string, string> = {};
    GUIDE_CHAPTERS_2027.forEach((chapter) => {
      map[chapter.id] = renderGuideScreenshotDataUrl(
        chapter.screenshotKey,
        chapter.steps,
        false
      );
    });
    setScreenshots(map);
  }, []);

  const tocItems = useMemo(
    () => [
      { id: 'que-es-instrusena', label: '¿Para qué sirve?' },
      ...GUIDE_CHAPTERS_2027.map((ch) => ({
        id: ch.id,
        label: ch.shortTitle,
      })),
      { id: 'anexos-y-faq', label: '06. Anexos y Preguntas' },
    ],
    []
  );

  const handleDownloadPdf = async () => {
    setPdfError(null);
    setPdfSuccess(false);
    setIsExportingPdf(true);
    try {
      await generateUserGuidePdf();
      setPdfSuccess(true);
      window.setTimeout(() => setPdfSuccess(false), 3500);
    } catch (err: any) {
      setPdfError(
        err?.message || 'No se pudo generar el Manual de Usuario en PDF.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="space-y-8">
      {/* Header with Primary PDF Download Action */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200 dark:border-[#1B3447]">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Manual Interactivo · SENA Regional Huila · Banco de Instructores 2027 · Etapa 09–20 dic 2026
          </p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
            Guía de Uso Paso a Paso — InstruSENA 2027
          </h1>
        </div>

        <button
          type="button"
          onClick={handleDownloadPdf}
          disabled={isExportingPdf}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 self-start md:self-auto cursor-pointer"
        >
          {isExportingPdf ? (
            <Loader2 size={15} className="animate-spin" />
          ) : pdfSuccess ? (
            <Check size={15} />
          ) : (
            <Download size={15} />
          )}
          {isExportingPdf
            ? 'Generando Manual PDF...'
            : pdfSuccess
            ? 'Manual PDF descargado'
            : 'Descargar Manual Completo (PDF)'}
        </button>
      </div>

      {pdfError && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-center gap-3 text-red-800 dark:text-red-300 text-sm">
          <AlertTriangle size={17} className="shrink-0" />
          <span>{pdfError}</span>
        </div>
      )}

      {/* Main 2-Column Editorial Layout: Sticky Index + Full Step-by-Step Guide */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Sticky Index */}
        <aside className="lg:col-span-3 lg:sticky lg:top-24 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <BookOpen size={15} className="text-[#39A900]" />
            Contenido del Manual
          </div>
          <nav aria-label="Índice de la Guía de Uso" className="space-y-1">
            {tocItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="w-full text-left px-3 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#07131B] hover:text-[#00324D] dark:hover:text-white transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="pt-4 border-t border-slate-200 dark:border-[#1B3447] space-y-2">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              ¿Prefieres imprimirlo o enviarlo por correo al Comité Evaluador?
            </p>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isExportingPdf}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-[#1B3447] bg-slate-50 dark:bg-[#07131B] hover:border-[#39A900] text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
            >
              <Download size={13} />
              Descargar versión PDF
            </button>
          </div>
        </aside>

        {/* Right Content Flow */}
        <div className="lg:col-span-9 space-y-10">
          {/* OPENING SECTION: ¿Para qué sirve InstruSENA 2027? */}
          <section
            id="que-es-instrusena"
            className="scroll-mt-24 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 sm:p-8 space-y-6"
          >
            <div className="space-y-2.5">
              <p className="text-xs font-mono text-[#2D8600] dark:text-[#39A900]">
                Introducción y objetivo general · Circular 3-2026-000216
              </p>
              <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
                {GUIDE_INTRO_2027.headline}
              </h2>
              <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
                {GUIDE_INTRO_2027.lead}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {GUIDE_INTRO_2027.stageNote}
              </p>
            </div>

            {/* 4-step journey */}
            <div className="pt-5 border-t border-slate-200 dark:border-[#1B3447] space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                El proceso completo en 4 pasos sencillos
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {GUIDE_INTRO_2027.fourStepJourney.map((item) => (
                  <div
                    key={item.step}
                    className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200/80 dark:border-[#1B3447] space-y-1.5"
                  >
                    <p className="text-xs font-mono font-bold text-[#2D8600] dark:text-[#39A900]">
                      Paso {item.step}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* General Overview by Institutional Profile (No filter — all visible) */}
            <div className="pt-5 border-t border-slate-200 dark:border-[#1B3447] space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                ¿Cómo usa la aplicación cada integrante del Comité?
              </h3>
              <div className="overflow-x-auto border border-slate-200 dark:border-[#1B3447] rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-3.5 font-semibold">Perfil</th>
                      <th className="py-2.5 px-3.5 font-semibold">Qué hace en InstruSENA 2027</th>
                      <th className="py-2.5 px-3.5 font-semibold">Módulos principales</th>
                      <th className="py-2.5 px-3.5 font-semibold">Entregable clave</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                    {USER_ROLES_OVERVIEW.map((r) => (
                      <tr key={r.role} className="align-top">
                        <td className="py-3 px-3.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {r.role}
                        </td>
                        <td className="py-3 px-3.5 text-slate-600 dark:text-slate-300 leading-relaxed">
                          {r.focus}
                        </td>
                        <td className="py-3 px-3.5 font-mono text-[#2D8600] dark:text-[#39A900] whitespace-nowrap">
                          {r.primaryModules}
                        </td>
                        <td className="py-3 px-3.5 text-slate-700 dark:text-slate-300">
                          {r.keyDeliverable}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* CHAPTERS 01 TO 05 */}
          {GUIDE_CHAPTERS_2027.map((chapter) => {
            const activePin = selectedCalloutByChapter[chapter.id] ?? 1;
            const imgSrc = screenshots[chapter.id];

            return (
              <section
                key={chapter.id}
                id={chapter.id}
                className="scroll-mt-24 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 sm:p-8 space-y-6"
              >
                {/* Chapter Header */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#1B3447]">
                  <div className="space-y-1.5">
                    <p className="text-xs font-mono text-[#2D8600] dark:text-[#39A900]">
                      Capítulo {chapter.number} · Resultado esperado: {chapter.expectedOutcome}
                    </p>
                    <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                      {chapter.number}. {chapter.title}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {chapter.summary}
                    </p>
                  </div>

                  {chapter.targetTab && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab(chapter.targetTab!)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#00324D] hover:bg-[#004569] dark:bg-[#1B3447] dark:hover:bg-[#24435A] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 self-start cursor-pointer"
                    >
                      {chapter.targetTabLabel || 'Abrir módulo'}
                      <ArrowRight size={13} />
                    </button>
                  )}
                </div>

                {/* Annotated Interactive Screenshot */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      Haz clic en cualquier número sobre la captura para resaltar su explicación paso a paso.
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoomedChapter(chapter)}
                      className="inline-flex items-center gap-1.5 font-semibold text-[#00324D] dark:text-[#7DD3FC] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      <Maximize2 size={13} />
                      Ampliar captura
                    </button>
                  </div>

                  <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-[#1B3447] bg-slate-100 dark:bg-[#07131B] aspect-[1600/920]">
                    {imgSrc ? (
                      <img
                        src={imgSrc}
                        alt={chapter.screenshotCaption}
                        className="w-full h-full object-cover block select-none"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
                        Preparando captura ilustrativa...
                      </div>
                    )}

                    {/* Interactive Numbered Callout Pins */}
                    {chapter.steps.map((step) => {
                      const isSelected = activePin === step.number;
                      return (
                        <button
                          key={step.number}
                          type="button"
                          onClick={() =>
                            setSelectedCalloutByChapter((prev) => ({
                              ...prev,
                              [chapter.id]: step.number,
                            }))
                          }
                          aria-label={`Paso ${step.number}: ${step.title}`}
                          style={{
                            left: `${step.x}%`,
                            top: `${step.y}%`,
                          }}
                          className={`absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 sm:w-8 sm:h-8 rounded-full font-mono text-xs sm:text-sm font-bold flex items-center justify-center transition-transform cursor-pointer border-2 ${
                            isSelected
                              ? 'bg-[#39A900] text-white border-white ring-4 ring-[#39A900]/40 scale-110 z-20'
                              : 'bg-[#00324D] text-white border-white hover:bg-[#2D8600] hover:scale-105 z-10'
                          }`}
                        >
                          {step.number}
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Ilustración {chapter.number} · {chapter.screenshotCaption}
                  </p>
                </div>

                {/* Step-by-Step Numbered Instructions */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Explicación paso a paso (sincronizada con los números de la captura)
                  </h3>
                  <div className="divide-y divide-slate-200 dark:divide-[#1B3447] border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden">
                    {chapter.steps.map((step) => {
                      const isSelected = activePin === step.number;
                      return (
                        <button
                          key={step.number}
                          type="button"
                          onClick={() =>
                            setSelectedCalloutByChapter((prev) => ({
                              ...prev,
                              [chapter.id]: step.number,
                            }))
                          }
                          className={`w-full text-left p-4 flex items-start gap-3.5 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#39A900]/8 dark:bg-[#39A900]/12'
                              : 'bg-white dark:bg-[#0C1E2B] hover:bg-slate-50 dark:hover:bg-[#07131B]/60'
                          }`}
                        >
                          <span
                            className={`w-6 h-6 rounded-full font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                              isSelected
                                ? 'bg-[#39A900] text-white'
                                : 'bg-[#00324D] dark:bg-[#1B3447] text-white'
                            }`}
                          >
                            {step.number}
                          </span>
                          <div className="space-y-1 min-w-0">
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {step.title}
                            </p>
                            <p className="text-xs sm:text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                Qué hacer:{' '}
                              </span>
                              {step.whatToDo}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                              <span className="font-semibold text-[#2D8600] dark:text-[#39A900]">
                                Por qué importa:{' '}
                              </span>
                              {step.whyItMatters}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Practical Tips & What to Avoid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-2">
                    <p className="text-xs font-semibold text-[#2D8600] dark:text-[#39A900] flex items-center gap-1.5">
                      <CheckCircle2 size={14} />
                      Consejos prácticos
                    </p>
                    <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {chapter.practicalTips.map((tip, i) => (
                        <li key={i}>{tip}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-4 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/50 space-y-2">
                    <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle size={14} />
                      Errores frecuentes a evitar
                    </p>
                    <ul className="list-disc pl-4 space-y-1.5 text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
                      {chapter.commonMistakes.map((mistake, i) => (
                        <li key={i}>{mistake}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </section>
            );
          })}

          {/* SECTION 06: OPERATIONAL ANNEXES & FAQ */}
          <section
            id="anexos-y-faq"
            className="scroll-mt-24 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 sm:p-8 space-y-8"
          >
            <div className="space-y-1.5 pb-4 border-b border-slate-200 dark:border-[#1B3447]">
              <p className="text-xs font-mono text-[#2D8600] dark:text-[#39A900]">
                Anexos de referencia rápida · Circular 3-2026-000216
              </p>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                06. Anexos Operativos y Preguntas Frecuentes
              </h2>
            </div>

            {/* Annex A: Causals C-01..C-06 */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Anexo A · Códigos oficiales de Causal NO CUMPLE para registrar en APE
              </h3>
              <div className="overflow-x-auto border border-slate-200 dark:border-[#1B3447] rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-3 font-semibold">Código</th>
                      <th className="py-2.5 px-3 font-semibold">Categoría</th>
                      <th className="py-2.5 px-3 font-semibold">Texto modelo APE 2027</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                    {NO_CUMPLE_CAUSALS_CATALOG.map((item) => (
                      <tr key={item.code} className="align-top">
                        <td className="py-2.5 px-3 font-mono font-bold text-red-700 dark:text-red-400 whitespace-nowrap">
                          {item.code}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100">
                          {item.title}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 leading-relaxed">
                          {item.formalTemplate}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Annex B: FAQ Accordion */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <HelpCircle size={16} className="text-[#39A900]" />
                Preguntas frecuentes durante la jornada 09–20 de diciembre
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-[#1B3447] border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden">
                {GUIDE_FAQ_2027.map((item, idx) => {
                  const isOpen = openFaqIdx === idx;
                  return (
                    <div key={idx}>
                      <button
                        type="button"
                        onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                        className="w-full text-left px-4 py-3.5 flex items-center justify-between gap-4 bg-white dark:bg-[#0C1E2B] hover:bg-slate-50 dark:hover:bg-[#07131B]/60 transition-colors cursor-pointer"
                      >
                        <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {item.question}
                        </span>
                        {isOpen ? (
                          <ChevronUp size={16} className="text-slate-400 shrink-0" />
                        ) : (
                          <ChevronDown size={16} className="text-slate-400 shrink-0" />
                        )}
                      </button>
                      {isOpen && (
                        <div className="px-4 pb-4 pt-1 text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50/70 dark:bg-[#07131B]/50">
                          {item.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottom Download Bar */}
            <div className="pt-4 border-t border-slate-200 dark:border-[#1B3447] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Manual Completo en PDF — SENA Regional Huila
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Incluye portada institucional, explicación de objetivo, las 5 capturas numeradas en alta resolución y todos los anexos operativos.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isExportingPdf}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
              >
                {isExportingPdf ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Download size={15} />
                )}
                Descargar Manual Completo (PDF)
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* Lightbox Modal for Enlarged Annotated Screenshot */}
      {zoomedChapter && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Captura ampliada: ${zoomedChapter.title}`}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setZoomedChapter(null)}
        >
          <div
            className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl max-w-6xl w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-[#2D8600] dark:text-[#39A900]">
                  Ilustración {zoomedChapter.number} · Vista ampliada
                </p>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {zoomedChapter.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setZoomedChapter(null)}
                aria-label="Cerrar vista ampliada"
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-[#1B3447] aspect-[1600/920]">
              {screenshots[zoomedChapter.id] && (
                <img
                  src={screenshots[zoomedChapter.id]}
                  alt={zoomedChapter.screenshotCaption}
                  className="w-full h-full object-cover block"
                />
              )}
              {zoomedChapter.steps.map((step) => (
                <span
                  key={step.number}
                  style={{ left: `${step.x}%`, top: `${step.y}%` }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#39A900] text-white border-2 border-white font-mono text-sm font-bold flex items-center justify-center"
                >
                  {step.number}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
              {zoomedChapter.steps.map((step) => (
                <div
                  key={step.number}
                  className="p-3 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] flex items-start gap-2.5"
                >
                  <span className="w-5 h-5 rounded-full bg-[#00324D] text-white font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {step.number}
                  </span>
                  <div className="text-xs">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      {step.title}
                    </p>
                    <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                      {step.whatToDo}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
