import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles/base.css';
import './styles/login.css';
import './styles/dashboard.css';
import './styles/reception.css';
import './styles/cms.css';
import './styles/lab.css';
import './styles/app.css';
import './styles/dashboard-premium.css';
import App from './App.jsx';
import { ToastProvider } from './components/Toasts.jsx';
import { ModalProvider } from './components/Modal.jsx';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <ModalProvider>
          <App />
        </ModalProvider>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
