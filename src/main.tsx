import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import './styles.css';

const EngineLab = React.lazy(() => import('./experiments/EngineLab'));
const City = React.lazy(() => import('./experiments/City'));
const NextCity = React.lazy(() => import('./experiments/NextCity'));
const motor = new URLSearchParams(location.search).get('motor');
const Experiment = (motor === 'B7' || motor === 'B8') ? NextCity : (motor === 'B6' || motor === 'B61') ? City : motor === 'A' || motor === 'B' ? EngineLab : null;

const rootElement = document.getElementById('root');

if (!rootElement) {
  document.body.innerHTML =
    '<div class="emergency-fallback">No se encontró el contenedor principal de Santiago2D.</div>';
} else {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <AppErrorBoundary>
        {Experiment ? <React.Suspense fallback={<p>Cargando escena…</p>}><Experiment /></React.Suspense> : <App />}
      </AppErrorBoundary>
    </React.StrictMode>,
  );
}
