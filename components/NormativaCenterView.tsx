import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Calendar,
  ExternalLink,
  FileSearch,
  FileText,
  FileUp,
  Globe,
  Loader2,
  MessageSquare,
  PhoneCall,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  ACTIVE_STAGE_2027,
  APE_STATE_FLOW,
  CIES_OPERATIONAL_PROTOCOL_2027,
  CNSC_CRITERIA_SOURCE_URL,
  CNSC_SERVINFORMACION_CASES,
  CNSC_UNIFIED_CRITERIA_DOCS,
  CONTRACT_MODALITIES_2027,
  DIRECTIVA_022_PGN_2026,
  LINEAMIENTOS_SELECCION_2027,
  OFFICIAL_DOCUMENTS_2027,
  OFFICIAL_TIMELINE_2027,
  OFFICIAL_TITLE_VERIFICATION_PORTALS,
  SUGGESTED_NORMATIVE_QUERIES,
} from '../data/normativa2027';
import {
  analyzeUploadedDocument,
  askUploadedDocumentQuestion,
  checkSenaMicrosite2027,
  searchNormativa2027,
} from '../services/geminiService';
import type {
  DocumentAnalysisResult,
  DocumentQAMessage,
  IssuingEntityType,
  MicrositeCheckResponse,
  NormativeSearchResponse,
} from '../types';
import { SpreadsheetInsumosPanel } from './SpreadsheetInsumosPanel';

interface NormativaCenterViewProps {
  autoCheckMicrositeNonce?: number;
  onOpenEntityContact: (
    entityName: string,
    entityType?: IssuingEntityType | string,
    documentContext?: string,
    candidateName?: string,
    candidateId?: string
  ) => void;
}

const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export const NormativaCenterView: React.FC<NormativaCenterViewProps> = ({
  autoCheckMicrositeNonce = 0,
  onOpenEntityContact,
}) => {
  // Live SENA 2027 Microsite Monitor State
  const [isCheckingMicrosite, setIsCheckingMicrosite] = useState(false);
  const [micrositeResult, setMicrositeResult] =
    useState<MicrositeCheckResponse | null>(null);
  const [micrositeError, setMicrositeError] = useState<string | null>(null);

  // Google Search Grounding State
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResponse, setSearchResponse] =
    useState<NormativeSearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Document Analyzer State (.pdf, .docx, .xlsx, .pptx)
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isAnalyzingDoc, setIsAnalyzingDoc] = useState(false);
  const [docAnalysis, setDocAnalysis] = useState<DocumentAnalysisResult | null>(
    null
  );
  const [docError, setDocError] = useState<string | null>(null);
  const [docQuestion, setDocQuestion] = useState('');
  const [isAskingDoc, setIsAskingDoc] = useState(false);
  const [qaMessages, setQaMessages] = useState<DocumentQAMessage[]>([]);
  const analyzerSectionRef = useRef<HTMLDivElement | null>(null);

  const handleCheckMicrosite = async () => {
    setMicrositeError(null);
    setIsCheckingMicrosite(true);
    try {
      const res = await checkSenaMicrosite2027();
      setMicrositeResult(res);
    } catch (err: any) {
      setMicrositeError(
        err?.message ||
          'No se pudo consultar en vivo el micrositio oficial SENA 2027.'
      );
    } finally {
      setIsCheckingMicrosite(false);
    }
  };

  useEffect(() => {
    if (autoCheckMicrositeNonce > 0) {
      handleCheckMicrosite();
    }
  }, [autoCheckMicrositeNonce]);

  const handleRunNormativeSearch = async (queryOverride?: string) => {
    const activeQuery = (queryOverride ?? searchQuery).trim();
    if (!activeQuery) return;
    if (queryOverride) setSearchQuery(queryOverride);
    setSearchError(null);
    setIsSearching(true);
    try {
      const res = await searchNormativa2027(activeQuery);
      setSearchResponse(res);
    } catch (err: any) {
      setSearchError(
        err?.message || 'Error al realizar la consulta normativa con Google Search.'
      );
    } finally {
      setIsSearching(false);
    }
  };

  const handleAnalyzeFile = async (file: File) => {
    setSelectedFile(file);
    setDocError(null);
    setDocAnalysis(null);
    setQaMessages([]);
    setIsAnalyzingDoc(true);
    try {
      const res = await analyzeUploadedDocument(file);
      setDocAnalysis(res);
    } catch (err: any) {
      setDocError(
        err?.message || 'No se pudo analizar el documento cargado.'
      );
    } finally {
      setIsAnalyzingDoc(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleAnalyzeFile(file);
    }
    e.target.value = '';
  };

  const handleSendInsumoToAnalyzer = (file: File) => {
    analyzerSectionRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
    void handleAnalyzeFile(file);
  };

  const handleAskDocQuestion = async (questionOverride?: string) => {
    const q = (questionOverride ?? docQuestion).trim();
    if (!selectedFile || !q) return;
    setDocQuestion('');
    setDocError(null);
    const userMsg: DocumentQAMessage = {
      role: 'user',
      content: q,
      timestamp: new Date().toLocaleTimeString('es-CO', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    };
    const nextHistory = [...qaMessages, userMsg];
    setQaMessages(nextHistory);
    setIsAskingDoc(true);
    try {
      const res = await askUploadedDocumentQuestion(
        selectedFile,
        q,
        nextHistory
      );
      setQaMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.answer,
          timestamp: new Date().toLocaleTimeString('es-CO', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
      ]);
    } catch (err: any) {
      setDocError(
        err?.message || 'No se pudo responder la pregunta sobre el archivo.'
      );
    } finally {
      setIsAskingDoc(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200 dark:border-[#1B3447]">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Banco de Instructores 2027 · Circular 3-2026-000216 · Lineamientos 1-1010 · Directiva 022/2026 PGN · Términos de Uso
          </p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
            Centro Normativo 2027 y Analizador de Archivos
          </h1>
        </div>
        <a
          href={ACTIVE_STAGE_2027.micrositeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#00324D] hover:bg-[#004569] dark:bg-[#39A900] dark:hover:bg-[#2D8600] text-white transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
        >
          <Globe size={15} />
          Abrir Micrositio SENA 2027
          <ExternalLink size={13} />
        </a>
      </div>

      {/* Section 0: Live SENA 2027 Microsite Monitor */}
      <section className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-[#2D8600] dark:text-[#39A900]">
              Etapa activa · {ACTIVE_STAGE_2027.displayRange} · Cierre inscripciones: {ACTIVE_STAGE_2027.registrationClosedDate}
            </p>
            <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Globe size={17} className="text-[#39A900]" />
              Monitor en Vivo — Novedades Micrositio Banco de Instructores 2027
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Consulta directa del micrositio oficial y circulares aclaratorias recientes durante la ventana de verificación y preselección.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCheckMicrosite}
            disabled={isCheckingMicrosite}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 self-start md:self-auto cursor-pointer"
          >
            {isCheckingMicrosite ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <RefreshCw size={15} />
            )}
            {isCheckingMicrosite
              ? 'Verificando micrositio...'
              : 'Verificar novedades ahora'}
          </button>
        </div>

        {micrositeError && (
          <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            <span>{micrositeError}</span>
          </div>
        )}

        {isCheckingMicrosite && (
          <div className="py-4 space-y-2.5 border-t border-slate-200 dark:border-[#1B3447]">
            <div className="h-4 w-2/3 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
            <div className="h-4 w-full bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
            <div className="h-4 w-4/5 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
          </div>
        )}

        {!isCheckingMicrosite && micrositeResult && (
          <div className="pt-4 border-t border-slate-200 dark:border-[#1B3447] space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {micrositeResult.currentStage}
                </span>
                {' · '}
                <span className="font-mono text-[#2D8600] dark:text-[#39A900]">
                  {micrositeResult.stageWindow}
                </span>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Verificado:{' '}
                {new Date(micrositeResult.checkedAt).toLocaleString('es-CO')}
              </span>
            </div>

            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {micrositeResult.headlineSummary}
            </p>

            {micrositeResult.updatesDetected.length > 0 && (
              <div className="divide-y divide-slate-200 dark:divide-[#1B3447] border-t border-b border-slate-200 dark:border-[#1B3447]">
                {micrositeResult.updatesDetected.map((upd, idx) => (
                  <div
                    key={idx}
                    className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {upd.title}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {upd.detail}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 ${
                        upd.impact === 'CRÍTICO'
                          ? 'text-red-700 dark:text-red-400'
                          : upd.impact === 'OPERATIVO'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-[#00324D] dark:text-[#7DD3FC]'
                      }`}
                    >
                      {upd.impact}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {micrositeResult.criticalAlerts.length > 0 && (
              <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 space-y-1.5">
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                  Alertas operativas para el Comité Evaluador
                </p>
                <ul className="list-disc pl-4 space-y-1 text-xs text-amber-900 dark:text-amber-200">
                  {micrositeResult.criticalAlerts.map((alert, i) => (
                    <li key={i}>{alert}</li>
                  ))}
                </ul>
              </div>
            )}

            {micrositeResult.sources.length > 0 && (
              <div className="pt-1">
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  Fuentes consultadas ({micrositeResult.sources.length})
                </p>
                <div className="flex flex-wrap gap-x-5 gap-y-1.5">
                  {micrositeResult.sources.map((src, i) => (
                    <a
                      key={i}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-[#00324D] dark:text-[#7DD3FC] hover:underline max-w-full"
                    >
                      <ExternalLink size={12} className="shrink-0" />
                      <span className="truncate">{src.title || src.uri}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section 1: Official Integrated Sources + Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Official Documents */}
        <div className="lg:col-span-5 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <BookOpen size={17} className="text-[#39A900]" />
              Fuentes Oficiales Vigencia 2027
            </h2>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-[#1B3447]">
            {OFFICIAL_DOCUMENTS_2027.map((doc) => (
              <div key={doc.id} className="py-4 first:pt-0 last:pb-0 space-y-2">
                <p className="text-xs font-mono text-[#2D8600] dark:text-[#39A900]">
                  {doc.code} · {doc.date}
                </p>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {doc.title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {doc.summary}
                </p>
                <div className="pt-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {doc.issuer}
                  </span>
                  <a
                    href={doc.fileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00324D] dark:text-[#7DD3FC] hover:underline whitespace-nowrap shrink-0"
                  >
                    <FileText size={13} />
                    Abrir PDF oficial
                  </a>
                </div>
              </div>
            ))}
          </div>

          {/* Modalities Quick Reference */}
          <div className="pt-4 border-t border-slate-200 dark:border-[#1B3447] space-y-2.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Modalidades contractuales Vigencia 2027 (Numeral 5)
            </p>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              {CONTRACT_MODALITIES_2027.map((m) => (
                <div
                  key={m.id}
                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200/80 dark:border-[#1B3447]"
                >
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    {m.shortLabel}
                  </p>
                  <p className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {m.hours ? `${m.hours} h/mes · hasta ${m.percentage}%` : 'Tarifa horaria 2027'}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Official Timeline & APE State Flow */}
        <div className="lg:col-span-7 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2 mb-4">
              <Calendar size={17} className="text-[#39A900]" />
              Cronograma y Reglas Operativas Banco 2027
            </h2>
            <div className="divide-y divide-slate-200 dark:divide-[#1B3447]">
              {OFFICIAL_TIMELINE_2027.map((item, idx) => {
                const isActiveStage = idx === 2;
                return (
                  <div
                    key={idx}
                    className={`py-3 first:pt-0 last:pb-0 grid grid-cols-1 sm:grid-cols-12 gap-2 ${
                      isActiveStage
                        ? 'px-3 -mx-3 rounded-lg bg-[#39A900]/5 dark:bg-[#39A900]/10'
                        : ''
                    }`}
                  >
                    <div className="sm:col-span-5">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {item.phase}
                        {isActiveStage && (
                          <span className="ml-2 font-mono text-[11px] font-semibold text-[#2D8600] dark:text-[#39A900]">
                            · En curso
                          </span>
                        )}
                      </p>
                      <p className="text-xs font-mono tabular-nums text-[#2D8600] dark:text-[#39A900]">
                        {item.dates}
                      </p>
                    </div>
                    <div className="sm:col-span-7">
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {item.description}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {item.reference}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-5 border-t border-slate-200 dark:border-[#1B3447]">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-3">
              Ciclo de Estados en Aplicativo APE 2027 (Ventana de aceptación: 36 horas)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {APE_STATE_FLOW.map((step, i) => (
                <div
                  key={step.state}
                  className="p-3 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200/80 dark:border-[#1B3447]"
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between gap-1">
                    <span>
                      <span className="font-mono text-[#2D8600] dark:text-[#39A900] mr-1">
                        {i + 1}.
                      </span>
                      {step.state}
                    </span>
                    {i < APE_STATE_FLOW.length - 1 && (
                      <ArrowRight size={12} className="text-slate-400 shrink-0" />
                    )}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                    {step.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Section 1B: Insumos en Hoja de Cálculo (.xls / .xlsx) junto a los PDF oficiales */}
      <SpreadsheetInsumosPanel onSendToAnalyzer={handleSendInsumoToAnalyzer} />

      {/* Section 2: Interactive Live Search + Multi-format Document Analyzer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Live Normative Search with Google Search Grounding */}
        <div className="lg:col-span-6 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 flex flex-col space-y-5">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Respaldo en tiempo real con Google Search · Circular 3-2026-000216
            </p>
            <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Globe size={17} className="text-[#39A900]" />
              Consultor Normativo SENA 2027 en Vivo
            </h2>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleRunNormativeSearch();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Ej. ¿Cómo opera la ampliación de inscritos a nivel regional o nacional?"
              className="flex-1 px-3.5 py-2.5 text-sm rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900]"
            />
            <button
              type="submit"
              disabled={isSearching || !searchQuery.trim()}
              className="px-4 py-2.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSearching ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Send size={15} />
              )}
              Consultar
            </button>
          </form>

          {/* Suggested Queries */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Consultas frecuentes de evaluadores:
            </p>
            <div className="flex flex-col gap-1.5">
              {SUGGESTED_NORMATIVE_QUERIES.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleRunNormativeSearch(q)}
                  className="text-left text-xs px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#07131B] hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-[#1B3447] transition-colors cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {searchError && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0" />
              <span>{searchError}</span>
            </div>
          )}

          {isSearching && (
            <div className="py-6 space-y-2.5">
              <div className="h-4 w-3/4 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
              <div className="h-4 w-full bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
              <div className="h-4 w-5/6 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
            </div>
          )}

          {!isSearching && searchResponse && (
            <div className="flex-1 pt-4 border-t border-slate-200 dark:border-[#1B3447] space-y-4">
              <div className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                {searchResponse.answer}
              </div>

              {searchResponse.sources.length > 0 && (
                <div className="pt-3 border-t border-slate-200 dark:border-[#1B3447]">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                    Fuentes verificadas en Google Search ({searchResponse.sources.length})
                  </p>
                  <ul className="space-y-1.5">
                    {searchResponse.sources.map((src, i) => (
                      <li key={i} className="text-xs truncate">
                        <a
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[#00324D] dark:text-[#7DD3FC] hover:underline"
                        >
                          <ExternalLink size={12} className="shrink-0" />
                          <span className="truncate">{src.title || src.uri}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Multi-Format Document & File Analyzer (.pdf, .docx, .xls, .xlsx, .pptx) */}
        <div
          ref={analyzerSectionRef}
          className="lg:col-span-6 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 flex flex-col space-y-5"
        >
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Análisis nativo de archivos · PDF, Word (.docx), Excel (.xls / .xlsx) y PowerPoint (.pptx)
            </p>
            <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <FileSearch size={17} className="text-[#39A900]" />
              Analizador de Documentos, Matrices y Circulares
            </h2>
          </div>

          <label className="flex flex-col items-center justify-center py-7 px-4 border-2 border-dashed border-slate-300 dark:border-[#24435A] rounded-xl cursor-pointer hover:border-[#39A900] hover:bg-[#39A900]/5 transition-colors text-center">
            <FileUp size={28} className="text-[#00324D] dark:text-[#39A900] mb-2" />
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {selectedFile
                ? `Archivo activo: ${selectedFile.name}`
                : 'Cargar archivo para resumir, extraer datos y consultar'}
            </span>
            <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {selectedFile
                ? `${formatFileSize(selectedFile.size)} · Pulse aquí para reemplazar el archivo`
                : 'Soporta estudios previos, matrices de perfiles (.xls / .xlsx), actas (.docx), circulares (.pdf) o presentaciones (.pptx)'}
            </span>
            <input
              type="file"
              className="hidden"
              accept=".pdf,.docx,.xls,.xlsx,.pptx,image/*"
              onChange={handleFileInputChange}
            />
          </label>

          {docError && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0" />
              <span>{docError}</span>
            </div>
          )}

          {isAnalyzingDoc && (
            <div className="py-8 flex flex-col items-center justify-center text-center space-y-2.5">
              <Loader2 className="w-7 h-7 text-[#39A900] animate-spin" />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Procesando estructura, puntos clave y datos del archivo...
              </p>
            </div>
          )}

          {!isAnalyzingDoc && docAnalysis && (
            <div className="space-y-5 pt-2 border-t border-slate-200 dark:border-[#1B3447]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Tipo detectado · {docAnalysis.documentType}
                  </p>
                  {docAnalysis.detectedIssuingEntity && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenEntityContact(
                          docAnalysis.detectedIssuingEntity!,
                          docAnalysis.detectedEntityType,
                          `Documento analizado: ${docAnalysis.fileName}`
                        )
                      }
                      className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[#00324D] dark:text-[#7DD3FC] hover:text-[#2D8600] dark:hover:text-[#39A900] underline decoration-dotted underline-offset-4 cursor-pointer"
                    >
                      <PhoneCall size={13} />
                      Entidad emisora: {docAnalysis.detectedIssuingEntity}
                    </button>
                  )}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Resumen Ejecutivo
                </h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {docAnalysis.executiveSummary}
                </p>
              </div>

              {docAnalysis.keyPoints.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Puntos Clave
                  </h3>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {docAnalysis.keyPoints.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
              )}

              {docAnalysis.structuredData.length > 0 && (
                <div className="border border-slate-200 dark:border-[#1B3447] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-3 font-semibold">Dato extraído</th>
                        <th className="py-2 px-3 font-semibold">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                      {docAnalysis.structuredData.map((row, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 font-medium text-slate-700 dark:text-slate-300">
                            {row.label}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-900 dark:text-slate-100">
                            {row.value}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {docAnalysis.alertsAndRisks.length > 0 && (
                <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 space-y-1">
                  <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                    Alertas y aspectos a verificar
                  </p>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-amber-900 dark:text-amber-200">
                    {docAnalysis.alertsAndRisks.map((al, i) => (
                      <li key={i}>{al}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Grounded Q&A over Uploaded Document */}
              <div className="pt-4 border-t border-slate-200 dark:border-[#1B3447] space-y-3">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <MessageSquare size={14} className="text-[#39A900]" />
                  Preguntas fundamentadas en este archivo
                </p>

                {docAnalysis.suggestedQuestions.length > 0 && qaMessages.length === 0 && (
                  <div className="flex flex-col gap-1.5">
                    {docAnalysis.suggestedQuestions.map((sq, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleAskDocQuestion(sq)}
                        className="text-left text-xs px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#07131B] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#1B3447] transition-colors cursor-pointer"
                      >
                        {sq}
                      </button>
                    ))}
                  </div>
                )}

                {qaMessages.length > 0 && (
                  <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
                    {qaMessages.map((msg, i) => (
                      <div
                        key={i}
                        className={`p-3 rounded-lg text-xs leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-[#00324D] text-white ml-8'
                            : 'bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] text-slate-800 dark:text-slate-200 mr-4'
                        }`}
                      >
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAskDocQuestion();
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={docQuestion}
                    onChange={(e) => setDocQuestion(e.target.value)}
                    placeholder="Pregunte un dato, fecha o cláusula específica del archivo..."
                    className="flex-1 px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                  />
                  <button
                    type="submit"
                    disabled={isAskingDoc || !docQuestion.trim()}
                    className="px-3.5 py-2 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isAskingDoc ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Send size={14} />
                    )}
                    Preguntar
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Section 3: Portales Oficiales de Validación de Títulos y Protocolo Operativo CIES */}
      <section className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-2 pb-4 border-b border-slate-200 dark:border-[#1B3447]">
          <div>
            <p className="text-xs font-medium text-[#2D8600] dark:text-[#39A900]">
              {CIES_OPERATIONAL_PROTOCOL_2027.centerName}
            </p>
            <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
              Portales Directos de Validación de Títulos y Protocolo Operativo CIES
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Insumo operativo unificado del Comité Verificador HV 2027
          </p>
        </div>

        {/* Direct IES Verification Portals Grid */}
        <div className="space-y-3">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Validación directa de diplomas, registros calificados y tarjetas profesionales
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {OFFICIAL_TITLE_VERIFICATION_PORTALS.map((portal) => (
              <a
                key={portal.id}
                href={portal.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group p-4 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] hover:border-[#39A900] transition-colors flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#00324D] dark:text-[#7DD3FC] group-hover:text-[#2D8600] dark:group-hover:text-[#39A900] transition-colors">
                      {portal.institution}
                    </span>
                    <ExternalLink
                      size={13}
                      className="text-slate-400 group-hover:text-[#39A900] shrink-0"
                    />
                  </div>
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    {portal.scope}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {portal.instructions}
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-[#2D8600] dark:text-[#39A900]">
                  Consultar en portal oficial
                </span>
              </a>
            ))}
          </div>
        </div>

        {/* CIES 3-Step Drive Deliverables & Matrix Rules */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-4 border-t border-slate-200 dark:border-[#1B3447]">
          <div className="lg:col-span-7 space-y-3">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Entregables obligatorios en Drive por cada Necesidad / Vacante (3 pasos)
            </p>
            <div className="space-y-2.5">
              {CIES_OPERATIONAL_PROTOCOL_2027.driveDeliverables.map((item) => (
                <div
                  key={item.step}
                  className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] flex items-start gap-3"
                >
                  <span className="font-mono tabular-nums text-xs font-bold text-[#2D8600] dark:text-[#39A900] pt-0.5">
                    {item.step}
                  </span>
                  <div className="space-y-0.5 text-xs">
                    <p className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
                      {item.folder}
                    </p>
                    <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                      {item.action}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-3">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Criterios críticos de diligenciamiento y soporte del Comité
            </p>
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              <div>
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  {CIES_OPERATIONAL_PROTOCOL_2027.senaMatrixRuleTitle}
                </p>
                <p className="mt-1">
                  {CIES_OPERATIONAL_PROTOCOL_2027.senaMatrixRuleDetail}
                </p>
              </div>
              <div className="pt-2.5 border-t border-slate-200 dark:border-[#1B3447]">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Carpetas comprimidas (.zip / .rar)
                </p>
                <p className="mt-1">
                  {CIES_OPERATIONAL_PROTOCOL_2027.zipExtractionTip}
                </p>
              </div>
              <div className="pt-2.5 border-t border-slate-200 dark:border-[#1B3447]">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Soporte de convocatoria del Comité Verificador
                </p>
                <p className="mt-1">
                  {CIES_OPERATIONAL_PROTOCOL_2027.committeeSupportNote}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3A: Lineamientos Metodológicos para la Selección (Rad. 1-1010 · GD-F-011 V.010) */}
      <section className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#1B3447]">
          <div>
            <p className="text-xs font-mono font-medium text-[#2D8600] dark:text-[#39A900]">
              {LINEAMIENTOS_SELECCION_2027.code} · {LINEAMIENTOS_SELECCION_2027.issuer}
            </p>
            <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <BookOpen size={17} className="text-[#39A900]" />
              {LINEAMIENTOS_SELECCION_2027.title}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-3xl">
              {LINEAMIENTOS_SELECCION_2027.approvedBy} · Gobernanza en 3 etapas (Centros, 33 Comités Regionales y Delegados DG), validación Directiva 022/2026 PGN y cronograma operativo de 10 días.
            </p>
          </div>
          <a
            href={LINEAMIENTOS_SELECCION_2027.pdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#00324D] hover:bg-[#004569] dark:bg-[#39A900] dark:hover:bg-[#2D8600] text-white transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
          >
            <FileText size={14} />
            Abrir Lineamientos 1-1010 (PDF)
            <ExternalLink size={12} />
          </a>
        </div>

        {/* 5 Official National Figures */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {LINEAMIENTOS_SELECCION_2027.nationalMetrics.map((metric) => (
            <div
              key={metric.label}
              className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447]"
            >
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {metric.label}
              </p>
              <p className="mt-1 text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {metric.value}
              </p>
            </div>
          ))}
        </div>

        {/* II. Etapas del proceso (3 stages) */}
        <div className="space-y-2.5">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            II. Etapas del debido proceso de selección (trazabilidad diferenciada)
          </p>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {LINEAMIENTOS_SELECCION_2027.stages.map((st, idx) => (
              <div
                key={st.stage}
                className="p-4 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-1.5"
              >
                <p className="text-[11px] font-mono font-semibold text-[#2D8600] dark:text-[#39A900]">
                  0{idx + 1} · {st.stage}
                </p>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {st.title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {st.detail}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* I. Roles y responsabilidades + III. Cronograma de 10 días */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-3 border-t border-slate-200 dark:border-[#1B3447]">
          <div className="lg:col-span-7 space-y-2.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              I. Roles y responsabilidades institucionales
            </p>
            <div className="divide-y divide-slate-200 dark:divide-[#1B3447] rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] px-4">
              {LINEAMIENTOS_SELECCION_2027.roles.map((r) => (
                <div key={r.num} className="py-3 flex items-start gap-3">
                  <span className="font-mono tabular-nums text-xs font-bold text-[#2D8600] dark:text-[#39A900] pt-0.5">
                    {r.num}
                  </span>
                  <div className="space-y-0.5 text-xs">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      {r.actor}
                    </p>
                    <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                      {r.responsibility}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-2.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              III. Cronograma operativo de selección (10 días)
            </p>
            <div className="divide-y divide-slate-200 dark:divide-[#1B3447] rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] px-4">
              {LINEAMIENTOS_SELECCION_2027.schedule10Days.map((row) => (
                <div key={row.period} className="py-2.5 flex items-start gap-3 text-xs">
                  <span className="font-mono tabular-nums font-semibold text-[#00324D] dark:text-[#7DD3FC] whitespace-nowrap w-20 shrink-0">
                    {row.period}
                  </span>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {row.activity}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Section 3B: Directiva N.º 022 del 09/12/2026 — Procuraduría General de la Nación */}
      <section className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#1B3447]">
          <div>
            <p className="text-xs font-mono font-medium text-[#2D8600] dark:text-[#39A900]">
              {DIRECTIVA_022_PGN_2026.code} · {DIRECTIVA_022_PGN_2026.date} · {DIRECTIVA_022_PGN_2026.issuer}
            </p>
            <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <ShieldCheck size={17} className="text-[#39A900]" />
              Protocolo PGN de Verificación de Autenticidad de Títulos y Experiencia
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-3xl">
              Directriz preventiva obligatoria integrada al motor de auditoría de títulos y experiencia, portales oficiales (SNIES, ICFES Saber Pro/TyT, ReTHUS, MEN Convalidaciones) y bitácora de trazabilidad del expediente.
            </p>
          </div>
          <a
            href={DIRECTIVA_022_PGN_2026.pdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#00324D] hover:bg-[#004569] dark:bg-[#39A900] dark:hover:bg-[#2D8600] text-white transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
          >
            <FileText size={14} />
            Abrir Directiva 022 (PDF)
            <ExternalLink size={12} />
          </a>
        </div>

        {/* 3 Core Legal Alerts Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/60 space-y-1">
            <p className="text-xs font-semibold text-amber-900 dark:text-amber-300">
              SIGEP II no prueba autenticidad
            </p>
            <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
              {DIRECTIVA_022_PGN_2026.sigepWarning}
            </p>
          </div>
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Término de respuesta entre entidades
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {DIRECTIVA_022_PGN_2026.publicEntityResponseTerm}
            </p>
          </div>
          <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-[#07131B] border border-emerald-200 dark:border-[#39A900]/40 space-y-1">
            <p className="text-xs font-semibold text-[#2D8600] dark:text-[#39A900]">
              Constancia escrita obligatoria
            </p>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {DIRECTIVA_022_PGN_2026.mandatoryTraceabilityNote}
            </p>
          </div>
        </div>

        {/* 3 Columns: Sources, Risk Prioritization, Due Process Protocol */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-2.5">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              6 Fuentes Oficiales de Títulos (Numeral Cuarto)
            </p>
            <ol className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {DIRECTIVA_022_PGN_2026.verificationSources6.map((src, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="font-mono tabular-nums font-semibold text-[#2D8600] dark:text-[#39A900]">
                    {i + 1}.
                  </span>
                  <span>{src}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-2.5">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Criterios de Priorización por Riesgo (Numeral Tercero)
            </p>
            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {DIRECTIVA_022_PGN_2026.riskPrioritizationCriteria.map((crit, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="font-mono tabular-nums font-semibold text-[#00324D] dark:text-[#7DD3FC]">
                    0{i + 1}
                  </span>
                  <span>{crit}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-2.5">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Actuación ante Inconsistencias (Numeral Noveno)
            </p>
            <ol className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {DIRECTIVA_022_PGN_2026.irregularityProtocol6Steps.map((step, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                    {i + 1}.
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <p className="pt-2 border-t border-slate-200 dark:border-[#1B3447] text-[11px] font-medium text-slate-700 dark:text-slate-300 leading-relaxed">
              {DIRECTIVA_022_PGN_2026.dueProcessGuarantee}
            </p>
          </div>
        </div>

        {/* Reporting Milestones to PGN */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-[#1B3447]">
          {DIRECTIVA_022_PGN_2026.reportingMilestones.map((m, idx) => (
            <div
              key={idx}
              className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-1"
            >
              <p className="text-xs font-mono font-semibold text-[#00324D] dark:text-[#7DD3FC]">
                {m.label}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {m.detail}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Section 4: Criterios Unificados CNSC (cnsc.gov.co/node/66445) */}
      <section className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#1B3447]">
          <div>
            <p className="text-xs font-medium text-[#2D8600] dark:text-[#39A900]">
              Doctrina Técnica Complementaria Integrada al Motor de Evaluación · CNSC
            </p>
            <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
              Criterios Unificados CNSC — Verificación de Requisitos Mínimos y Antecedentes
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-3xl">
              Criterios oficiales de la Comisión Nacional del Servicio Civil aplicados como referencia técnica auxiliar para títulos obtenidos en el exterior, certificaciones de contratos de prestación de servicios, firmas electrónicas (Ley 527/1999), funciones implícitas, psicología y ajustes razonables (siempre subordinados a la Circular SENA 3-2026-000216).
            </p>
          </div>
          <a
            href={CNSC_CRITERIA_SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-[#1B3447] bg-slate-50 dark:bg-[#07131B] text-[#00324D] dark:text-[#7DD3FC] hover:border-[#39A900] transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
          >
            <Globe size={14} className="text-[#39A900]" />
            Fuente oficial CNSC (node/66445)
            <ExternalLink size={12} />
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {CNSC_UNIFIED_CRITERIA_DOCS.map((item) => (
            <div
              key={item.id}
              className="p-4 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <p className="text-[11px] font-mono font-semibold text-[#2D8600] dark:text-[#39A900]">
                  {item.topic}
                </p>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                  {item.title}
                </h3>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  {item.evaluatorRule}
                </p>
              </div>
              <a
                href={item.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00324D] dark:text-[#7DD3FC] hover:text-[#2D8600] dark:hover:text-[#39A900] hover:underline w-fit"
              >
                <FileText size={13} />
                Abrir PDF oficial CNSC
                <ExternalLink size={11} />
              </a>
            </div>
          ))}
        </div>
      </section>

      {/* Section 5: Referentes Tecnológicos Evaluados — Casos CNSC / Servinformación */}
      <section className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-5">
        <div className="pb-4 border-b border-slate-200 dark:border-[#1B3447]">
          <p className="text-xs font-medium text-[#2D8600] dark:text-[#39A900]">
            Arquitectura de Referencia en Verificación Automatizada VRM · Colombia
          </p>
          <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
            Casos de Éxito Evaluados: CNSC – Servinformación (Google Cloud &amp; IA)
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-3xl">
            Buenas prácticas extraídas de la automatización de Verificación de Requisitos Mínimos (VRM) en empleo público colombiano y adaptadas al flujo del Banco de Instructores SENA 2027.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {CNSC_SERVINFORMACION_CASES.map((cs) => (
            <div
              key={cs.id}
              className="p-5 rounded-xl bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {cs.partner}
                  </p>
                  <h3 className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {cs.title}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {cs.keyResults}
                  </p>
                </div>

                <div>
                  <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Capacidades extraídas:
                  </p>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {cs.extractedCapabilities.map((cap, idx) => (
                      <li key={idx}>{cap}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-2.5 border-t border-slate-200 dark:border-[#1B3447]">
                  <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    <strong className="text-[#2D8600] dark:text-[#39A900]">
                      Aplicado en InstruSENA 2027:
                    </strong>{' '}
                    {cs.appliedInInstruSena}
                  </p>
                </div>
              </div>

              <a
                href={cs.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00324D] dark:text-[#7DD3FC] hover:text-[#2D8600] dark:hover:text-[#39A900] hover:underline w-fit"
              >
                <Globe size={13} />
                Consultar estudio de caso original
                <ExternalLink size={11} />
              </a>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

