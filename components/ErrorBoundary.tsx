import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  declare props: ErrorBoundaryProps;
  declare setState: (next: Partial<ErrorBoundaryState>) => void;
  state: ErrorBoundaryState = { hasError: false, message: '' };

  constructor(props: ErrorBoundaryProps) {
    super(props);
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly =
      'Se produjo un error inesperado en la interfaz o en la sincronización con la nube.';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed?.error) {
        if (String(parsed.error).includes('permission') || String(parsed.error).includes('PERMISSION_DENIED')) {
          friendly =
            'Permisos insuficientes en la matriz compartida. Verifica tu sesión institucional de Google e intenta nuevamente.';
        } else {
          friendly = String(parsed.error);
        }
      }
    } catch {
      if (error?.message) {
        friendly = error.message;
      }
    }
    return { hasError: true, message: friendly };
  }

  componentDidCatch(error: Error) {
    console.error('InstruSENA ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#07131B] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#0C1E2B] border border-red-900/60 rounded-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle size={22} className="text-red-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-white">
                  Ocurrió un inconveniente al sincronizar
                </h2>
                <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                  {this.state.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="px-4 py-2 rounded-lg bg-[#2D8600] hover:bg-[#39A900] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <RotateCcw size={14} />
              Recargar InstruSENA 2027
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
