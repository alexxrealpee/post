import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App';
import { ToastHost } from './ui';

import { VerifyPage } from './pages/Receipt';

// /v/<código>: verificación pública del comprobante (el QR impreso apunta aquí).
const v = /^\/v\/([\w-]{8,40})$/.exec(location.pathname);
createRoot(document.getElementById('root')!).render(<StrictMode><ToastHost>{v ? <VerifyPage token={v[1]} /> : <App />}</ToastHost></StrictMode>);
