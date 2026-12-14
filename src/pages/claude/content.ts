import { startChat } from '../shared/chat-content';
import { openClaudeExport } from './export';
import { claude } from './turns';
import './width.css';

startChat(claude, openClaudeExport);
