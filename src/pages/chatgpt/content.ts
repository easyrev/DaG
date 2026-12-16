import { request } from '../dag/runtime';
import { startChat } from '../shared/chat-content';
import { openChatExport } from '../shared/chat-export';
import { copyImage } from '../shared/chrome-export';
import { startArchive } from './archive';
import { chatgptConversation } from './conversation';
import { chatgpt } from './turns';
import './width.css';

startChat(
  chatgpt,
  () =>
    openChatExport(
      'chatgpt',
      chatgptConversation,
      import.meta.env.MODE === 'firefox'
        ? undefined
        : { copyImage, output: (packet) => request('output', { packet }) },
    ),
  startArchive,
);
