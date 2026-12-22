import React from 'react';
import { createRoot } from 'react-dom/client';
import { TonConnectUIProvider } from '@tonconnect/ui-react';
import { tg } from './tg.js';
import App from './App.jsx';
import './styles.css';

tg.ready();
tg.expand();

const manifestUrl = `${location.origin}/tonconnect-manifest.json`;

createRoot(document.getElementById('root')).render(
  <TonConnectUIProvider manifestUrl={manifestUrl}>
    <App />
  </TonConnectUIProvider>,
);
