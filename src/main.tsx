import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/index.css';
import '@/components/animations/gsap';
import App from '@/app/App';

// Data now lives on the server. Remove the copies the browser-only version kept in storage
// (including the original app's plaintext-password keys) so nothing personal lingers on the device.
try {
  ['cadence:workspace:v1', 'europe_budget_db_users', 'europe_budget_db_transactions', 'europe_budget_db_savings', 'europe_budget_db_budgets', 'europe_budget_db_audit_logs'].forEach((k) => localStorage.removeItem(k));
  ['cadence:session', 'europe_budget_session_active'].forEach((k) => sessionStorage.removeItem(k));
} catch {
  /* storage unavailable (private mode) */
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
