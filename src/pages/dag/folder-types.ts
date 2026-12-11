export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  isExpanded: boolean;
  pinned?: boolean;
  sortIndex?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ConversationReference {
  conversationId: string;
  title: string;
  url: string;
  addedAt: number;
  updatedAt?: number;
  customTitle?: boolean;
  provisionalTitle?: boolean;
  supersededTitles?: string[];
  sortIndex?: number;
}

export interface FolderData {
  folders: Folder[];
  folderContents: Record<string, ConversationReference[]>;
}
