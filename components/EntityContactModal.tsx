import React, { useState } from 'react';
import {
  X,
  Phone,
  Mail,
  Globe,
  ExternalLink,
  Copy,
  Check,
  RefreshCw,
  MapPin,
  Building2,
  ShieldCheck,
  AlertCircle,
  Loader2,
  ClipboardCheck,
} from 'lucide-react';
import {
  DIRECTIVA_022_PGN_2026,
  findVerifiedTitlePortal,
  OFFICIAL_TITLE_VERIFICATION_PORTALS,
} from '../data/normativa2027';
import type {
  CorroborationChannel,
  CorroborationLogEntry,
  CorroborationOutcome,
  EntityContactLookupResult,
} from '../types';

interface EntityContactModalProps {
  isOpen: boolean;
  entityName: string;
  entityType?: string;
  documentContext?: string;
  candidateName?: string;
  candidateId?: string;
  isLoading: boolean;
  error: string | null;
  result: EntityContactLookupResult | null;
  existingLogs: CorroborationLogEntry[];
  onLogCorroboration: (
    entry: Omit<CorroborationLogEntry, 'id' | 'loggedAt'>
  ) => void;
  onClose: () => void;
  onRetry: () => void;
}

export const EntityContactModal: React.FC<EntityContactModalProps> = ({
  isOpen,
  entityName,
  entityType,
  documentContext,
  candidateName,
  candidateId,
  isLoading,
  error,
  result,
  existingLogs,
  onLogCorroboration,
  onClose,
  onRetry,
}) => {
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [channel, setChannel] = useState<CorroborationChannel>(
    'Llamada telefónica'
  );
  const [outcome, setOutcome] = useState<CorroborationOutcome>(
    'Confirmado auténtico'
  );
  const [contactedPerson, setContactedPerson] = useState('');
  const [notes, setNotes] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  if (!isOpen) return null;

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedValue(value);
      setTimeout(() => setCopiedValue(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const buildMailtoHref = (email: string) => {
    const subject = encodeURIComponent(
      `Solicitud de verificación de autenticidad documental — Directiva 022/2026 PGN · SENA Regional Huila (2027)`
    );
    const body = encodeURIComponent(
      `Cordial saludo,\n\nEn cumplimiento de la Directiva N.º 022 del 09 de diciembre de 2026 de la Procuraduría General de la Nación y la Circular 3-2026-000216, desde el Comité Evaluador del Banco de Instructores 2027 del SENA Regional Huila solicitamos amablemente confirmar la autenticidad, veracidad y contenido del siguiente soporte emitido por su entidad:\n\n- Aspirante: ${
        candidateName || 'No especificado'
      }${candidateId ? ` (CC ${candidateId})` : ''}\n- Documento: ${
        documentContext || 'Soporte aportado en proceso contractual'
      }\n- Entidad emisora registrada: ${
        result?.officialFullName || entityName
      }\n\nPara entidades públicas, recordamos atentamente el término legal de diez (10) días hábiles para respuesta entre autoridades (Art. 30 Ley 1437/2011, sustituido por Art. 1 Ley 1755/2015). Agradecemos su pronta confirmación dentro del proceso de verificación (09 al 20 de diciembre de 2026).\n\nAtentamente,\nComité Evaluador — SENA Regional Huila`
    );
    return `mailto:${email}?subject=${subject}&body=${body}`;
  };

  const handleSaveLog = (e: React.FormEvent) => {
    e.preventDefault();
    onLogCorroboration({
      entityName: result?.officialFullName || entityName,
      entityType: result?.entityType || entityType || 'Entidad emisora',
      candidateName,
      candidateId,
      documentContext,
      channel,
      outcome,
      contactedPerson: contactedPerson.trim(),
      notes: notes.trim(),
    });
    setContactedPerson('');
    setNotes('');
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2400);
  };

  const entityLogs = existingLogs.filter(
    (log) =>
      log.entityName.toLowerCase() ===
        (result?.officialFullName || entityName).toLowerCase() ||
      log.entityName.toLowerCase() === entityName.toLowerCase()
  );

  const matchedDirectPortal =
    findVerifiedTitlePortal(result?.officialFullName) ||
    findVerifiedTitlePortal(entityName);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="entity-contact-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-slate-200 dark:border-[#1B3447]">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Datos oficiales de contacto para corroboración · Comité Evaluador
            </p>
            <h3
              id="entity-contact-modal-title"
              className="mt-1 text-lg font-bold text-slate-900 dark:text-slate-100 leading-snug"
            >
              {result?.officialFullName || entityName}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {result?.entityType || entityType || 'Entidad emisora'}
              {result?.nit && result.nit !== 'No reportado'
                ? ` · NIT ${result.nit}`
                : ''}
              {result?.city ? ` · ${result.city}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!isLoading && (
              <button
                type="button"
                onClick={onRetry}
                title="Actualizar búsqueda de contacto"
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <RefreshCw size={16} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar ventana de contacto"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 custom-scrollbar">
          {matchedDirectPortal && (
            <section className="p-4 rounded-xl bg-emerald-50/80 dark:bg-[#07131B] border border-emerald-300 dark:border-[#39A900]/50 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-[11px] font-semibold text-[#2D8600] dark:text-[#39A900] flex items-center gap-1.5">
                    <ShieldCheck size={14} />
                    Portal Oficial Directo de Validación de Títulos (CIES / Huila)
                  </p>
                  <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {matchedDirectPortal.institution}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {matchedDirectPortal.instructions}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {candidateId && (
                    <button
                      type="button"
                      onClick={() => handleCopy(candidateId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] text-slate-700 dark:text-slate-200 hover:border-[#39A900] transition-colors cursor-pointer"
                    >
                      {copiedValue === candidateId ? (
                        <Check size={13} className="text-[#39A900]" />
                      ) : (
                        <Copy size={13} />
                      )}
                      {copiedValue === candidateId
                        ? 'CC copiada'
                        : `Copiar CC ${candidateId}`}
                    </button>
                  )}
                  <a
                    href={matchedDirectPortal.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setChannel('Portal oficial de validación')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#2D8600] hover:bg-[#39A900] text-white transition-colors whitespace-nowrap"
                  >
                    Abrir validador oficial
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>
            </section>
          )}

          {/* Directiva 022/2026 PGN Quick Official Portals Strip */}
          <section className="px-4 py-3 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-1.5">
            <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
              Fuentes oficiales Directiva 022/2026 PGN (Num. 4 — Títulos y habilitación)
            </p>
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px]">
              {OFFICIAL_TITLE_VERIFICATION_PORTALS.filter((p) =>
                ['snies', 'icfes', 'copnia', 'rethus', 'men-convalidaciones'].includes(
                  p.id
                )
              ).map((portal) => (
                <a
                  key={portal.id}
                  href={portal.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setChannel('Portal oficial de validación')}
                  className="inline-flex items-center gap-1 font-medium text-[#00324D] dark:text-[#7DD3FC] hover:text-[#2D8600] dark:hover:text-[#39A900] hover:underline"
                >
                  {portal.shortName}
                  <ExternalLink size={10} />
                </a>
              ))}
            </div>
          </section>

          {isLoading && (
            <div className="py-10 flex flex-col items-center justify-center text-center space-y-3">
              <Loader2 className="w-8 h-8 text-[#39A900] animate-spin" />
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Realizando búsqueda exhaustiva de contacto oficial...
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Consultando teléfonos, correos de verificación y portales
                  institucionales de{' '}
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    {entityName}
                  </span>
                </p>
              </div>
            </div>
          )}

          {!isLoading && error && (
            <div className="p-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-semibold text-red-800 dark:text-red-300">
                  No fue posible completar la consulta
                </p>
                <p className="mt-1 text-xs text-red-700 dark:text-red-400">
                  {error}
                </p>
                <button
                  type="button"
                  onClick={onRetry}
                  className="mt-3 px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 transition-colors"
                >
                  Reintentar búsqueda
                </button>
              </div>
            </div>
          )}

          {!isLoading && !error && result && (
            <>
              {/* Phones */}
              <section>
                <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-2 mb-3">
                  <Phone size={14} className="text-[#39A900]" />
                  Teléfonos y líneas oficiales
                </h4>
                {result.phones.length > 0 ? (
                  <div className="divide-y divide-slate-200 dark:divide-[#1B3447] border border-slate-200 dark:border-[#1B3447] rounded-lg">
                    {result.phones.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-4 px-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {item.label}
                          </p>
                          <a
                            href={`tel:${item.number.replace(/[^\d+]/g, '')}`}
                            className="text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 hover:text-[#2D8600] dark:hover:text-[#39A900] transition-colors"
                          >
                            {item.number}
                          </a>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={`tel:${item.number.replace(/[^\d+]/g, '')}`}
                            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            Llamar
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopy(item.number)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-[#1B3447] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
                            title="Copiar teléfono"
                          >
                            {copiedValue === item.number ? (
                              <Check size={14} className="text-[#39A900]" />
                            ) : (
                              <Copy size={14} />
                            )}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    No se encontraron líneas telefónicas verificadas en la
                    búsqueda. Revise el portal oficial abajo.
                  </p>
                )}
              </section>

              {/* Emails */}
              <section>
                <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-2 mb-3">
                  <Mail size={14} className="text-[#39A900]" />
                  Correos electrónicos para verificación
                </h4>
                {result.emails.length > 0 ? (
                  <div className="divide-y divide-slate-200 dark:divide-[#1B3447] border border-slate-200 dark:border-[#1B3447] rounded-lg">
                    {result.emails.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {item.label}
                          </p>
                          <p className="text-sm font-mono font-medium text-slate-900 dark:text-slate-100 break-all">
                            {item.email}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={buildMailtoHref(item.email)}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#2D8600] hover:bg-[#39A900] text-white transition-colors whitespace-nowrap"
                          >
                            Redactar correo
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopy(item.email)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-[#1B3447] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
                            title="Copiar correo"
                          >
                            {copiedValue === item.email ? (
                              <Check size={14} className="text-[#39A900]" />
                            ) : (
                              <Copy size={14} />
                            )}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    No se detectó correo público directo en los resultados.
                    Utilice el sitio web oficial o portal de validación.
                  </p>
                )}
              </section>

              {/* Website, Portal & Address */}
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-[#1B3447]">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <MapPin size={13} /> Ubicación y sede
                  </p>
                  <p className="text-sm text-slate-800 dark:text-slate-200">
                    {result.address && result.address !== 'No reportada'
                      ? `${result.address}${
                          result.city ? `, ${result.city}` : ''
                        }`
                      : result.city || 'No reportada'}
                  </p>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Globe size={13} /> Canales digitales oficiales
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {result.website && (
                      <a
                        href={result.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#00324D] dark:text-[#7DD3FC] hover:underline break-all"
                      >
                        <Building2 size={14} className="shrink-0" />
                        Sitio web institucional
                        <ExternalLink size={12} className="shrink-0" />
                      </a>
                    )}
                    {result.verificationPortalUrl && (
                      <a
                        href={result.verificationPortalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#2D8600] dark:text-[#39A900] hover:underline break-all"
                      >
                        <ShieldCheck size={14} className="shrink-0" />
                        Portal de validación de certificados
                        <ExternalLink size={12} className="shrink-0" />
                      </a>
                    )}
                  </div>
                </div>
              </section>

              {/* Verification Guidance */}
              {result.verificationGuidance && (
                <section className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447]">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Orientación para el Evaluador del Comité
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {result.verificationGuidance}
                  </p>
                </section>
              )}

              {/* Grounding Sources */}
              {result.sources && result.sources.length > 0 && (
                <section className="pt-2 border-t border-slate-200 dark:border-[#1B3447]">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                    Fuentes verificadas en Google Search ({result.sources.length})
                  </p>
                  <ul className="space-y-1.5">
                    {result.sources.slice(0, 6).map((src, i) => (
                      <li key={i} className="text-xs truncate">
                        <a
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-[#2D8600] dark:hover:text-[#39A900] hover:underline"
                        >
                          <ExternalLink size={12} className="shrink-0" />
                          <span className="truncate">
                            {src.title || src.uri}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}

          {/* Committee Corroboration Log Form (always available once modal is open) */}
          {!isLoading && (
            <section className="pt-5 border-t border-slate-200 dark:border-[#1B3447] space-y-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                    <ClipboardCheck size={15} className="text-[#39A900]" />
                    Constancia de Corroboración — Directiva 022/2026 PGN (Actas PDF y Excel)
                  </h4>
                  {savedNotice && (
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      Gestión registrada
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {DIRECTIVA_022_PGN_2026.mandatoryTraceabilityNote}
                </p>
              </div>

              <form onSubmit={handleSaveLog} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Canal utilizado
                    </label>
                    <select
                      value={channel}
                      onChange={(e) =>
                        setChannel(e.target.value as CorroborationChannel)
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                    >
                      <option value="Llamada telefónica">
                        Llamada telefónica
                      </option>
                      <option value="Correo electrónico">
                        Correo electrónico
                      </option>
                      <option value="Portal oficial de validación">
                        Portal oficial de validación
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Resultado de corroboración
                    </label>
                    <select
                      value={outcome}
                      onChange={(e) =>
                        setOutcome(e.target.value as CorroborationOutcome)
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                    >
                      <option value="Confirmado auténtico">
                        Confirmado auténtico
                      </option>
                      <option value="Pendiente de respuesta">
                        Pendiente de respuesta
                      </option>
                      <option value="Inconsistencia / Alerta">
                        Inconsistencia / Alerta
                      </option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={contactedPerson}
                    onChange={(e) => setContactedPerson(e.target.value)}
                    placeholder="Funcionario / dependencia contactada"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900]"
                  />
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Nota breve (radicado, acta, fecha confirmada)..."
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900]"
                  />
                </div>

                {outcome === 'Inconsistencia / Alerta' && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    <strong className="font-semibold">
                      Garantía de Debido Proceso (Numeral Noveno · Directiva 022 PGN):
                    </strong>{' '}
                    Una inconsistencia documental exige conservar evidencias,
                    solicitar aclaración al emisor y dar oportunidad al aspirante
                    de pronunciarse y aportar pruebas; no equivale por sí sola a
                    declaración de falsedad ni a decisión desfavorable automática.
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#00324D] hover:bg-[#004569] dark:bg-[#39A900] dark:hover:bg-[#2D8600] text-white transition-colors cursor-pointer"
                  >
                    Registrar constancia en bitácora
                  </button>
                </div>
              </form>

              {entityLogs.length > 0 && (
                <div className="space-y-2 pt-2">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Gestiones previas registradas ({entityLogs.length}):
                  </p>
                  <ul className="divide-y divide-slate-200 dark:divide-[#1B3447] border border-slate-200 dark:border-[#1B3447] rounded-lg">
                    {entityLogs.slice(0, 4).map((log) => (
                      <li key={log.id} className="px-3 py-2 text-xs space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {log.outcome} · {log.channel}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] text-slate-400">
                            {new Date(log.loggedAt).toLocaleString('es-CO')}
                          </span>
                        </div>
                        {(log.contactedPerson || log.notes) && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">
                            {[log.contactedPerson, log.notes]
                              .filter(Boolean)
                              .join(' — ')}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-[#1B3447] bg-slate-50 dark:bg-[#07131B] flex items-center justify-between gap-4">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            Contexto: {documentContext || 'Verificación de autenticidad documental'}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
