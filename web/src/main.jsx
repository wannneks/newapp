import React from 'react';
import { createRoot } from 'react-dom/client';
import { tg } from './tg.js';
import App from './App.jsx';
import './styles.css';

tg.ready();
tg.expand();

createRoot(document.getElementById('root')).render(<App />);
