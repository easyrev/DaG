import { PopupRouter } from '../../shared/ChatPopup';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { request } from '../runtime';
import { App } from './App';
import './styles.css';

const connectTab = (tabId: number) => request('connect', { tabId });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PopupRouter Gemini={App} connectTab={connectTab} />
  </StrictMode>,
);
