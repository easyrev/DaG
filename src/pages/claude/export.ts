import { openChatExport } from '../shared/chat-export';
import { claudeConversation } from './conversation';

export const openClaudeExport = () => openChatExport('claude', claudeConversation);
