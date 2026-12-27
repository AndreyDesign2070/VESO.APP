import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode; label?: string }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Error manejado de forma segura sin exponer trazas técnicas
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto my-8 max-w-md rounded-3xl border border-[#e5dce9] bg-[#fdf4f6] p-6 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-[#412a56]" />
          <h3 className="mt-3 text-base font-bold text-[#412a56]">
            Esta sección tuvo un inconveniente
          </h3>
          <p className="mt-1 text-sm text-[#1d1822]/75">
            El resto de VESO Integral sigue funcionando normalmente.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#412a56] px-5 py-2.5 text-sm font-semibold text-white"
          >
            <RotateCcw className="h-4 w-4 text-[#e290a5]" />
            Reintentar
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
