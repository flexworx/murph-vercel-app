import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

window.addEventListener('unhandledrejection', (e) => console.error('Unhandled promise rejection', { message: (e.reason as Error)?.message ?? String(e.reason) }));
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
