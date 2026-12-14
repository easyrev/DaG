import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import '../dag/popup/styles.css';
import { PopupRouter } from '../shared/ChatPopup';

createRoot(document.getElementById('root')!).render(createElement(PopupRouter));
