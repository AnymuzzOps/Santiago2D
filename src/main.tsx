import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import './styles.css';

const EngineLab = React.lazy(() => import('./experiments/EngineLab'));
const experimental = ['A', 'B'].includes(new URLSearchParams(location.search).get('motor') ?? '');

const rootElement = document.getElementById('root');

if (!rootElement) {
  document.body.innerHTML =
    '<div class="emergency-fallback">No se encontró el contenedor principal de Santiago2D.</div>';
} else {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <AppErrorBoundary>
        {experimental ? <React.Suspense fallback={<p>Cargando escena…</p>}><EngineLab /></React.Suspense> : <App />}
      </AppErrorBoundary>
    </React.StrictMode>,
  );
}
