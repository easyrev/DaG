// @vitest-environment-options {"url":"https://chatgpt.com/c/selected"}
import { expect, it, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { buildConversationZip } from '../src/pages/shared/export-zip';
import { fileCards } from '../src/pages/shared/export-files';
import { readFiles, replyFiles, readHistoryTimes } from '../src/pages/dag/history-data';
import type { ExportMessage } from '../src/pages/dag/extract';

const prompt: ExportMessage = { id: 'u', role: 'user', time: null, html: '', markdown: 'Question' };
async function unpack(blob: Blob) {
  const reader = new FileReader();
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = reject;
    reader.readAsArrayBuffer(blob);
  });
  const files = unzipSync(new Uint8Array(bytes));
  return { files, md: strFromU8(files['chat/conversation.md']) };
}

it('matches Gemini history to a visible upload in its turn, ignoring earlier files and icons', async () => {
  const url = 'https://contribution.usercontent.google.com/download?c=secret';
  const file = [null, 9, 'test file.zip', null, null, null, null, ['', url]];
  const entry = [
    ['c_12345678', 'r_abcdef12'],
    null,
    [[null, null, null, null, [[null, null, null, [file], [file]]]]],
  ];
  const rows = new Map<string, string>();
  readHistoryTimes(
    JSON.stringify([['wrb.fr', 'hNvQHb', JSON.stringify([[entry]])]]),
    () => {},
    (_, id, name, url) => rows.set(id + ':' + name, url),
  );
  window.addEventListener(
    readFiles,
    () => window.dispatchEvent(new CustomEvent(replyFiles, { detail: JSON.stringify([...rows]) })),
    { once: true },
  );
  const root = document.createElement('div');
  root.innerHTML =
    '<user-query-file-preview><button class="new-file-preview-file" aria-label="test file.zip"><img class="luminous-file-icon"><span>test file</span></button></user-query-file-preview>';
  const cards = fileCards(root);
  const fetcher = vi.fn(async () => new Response('PK-test'));
  const result = await buildConversationZip({
    title: 'chat',
    assistant: 'Gemini',
    messages: [
      { ...prompt, id: 'q-abcdef12', files: cards },
      { ...prompt, id: 'q-abcdef13', files: cards },
    ],
    fetcher,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(url, expect.objectContaining({ credentials: 'include' }));
  expect(result).toMatchObject({ savedFiles: 1, failedFiles: 1 });
  const { md, files } = await unpack(result.blob);
  expect(md).toContain('[test file.zip](./attachments/01-user-1-test_file.zip)');
  expect(strFromU8(files['chat/attachments/01-user-1-test_file.zip'])).toBe('PK-test');
  expect(md).not.toContain('secret');
  expect(cards[0].src).toBe('');
});

it('resolves only selected GPT uploads and generated files, without forwarding auth to storage', async () => {
  const upload = {
    author: { role: 'user' },
    metadata: {
      attachments: [
        { id: 'file_1', name: '../budget.csv' },
        { id: 'file-2', name: 'photo.jpg', mime_type: 'image/jpeg' },
      ],
    },
  };
  const mapping = {
    u: { message: upload },
    omitted: {
      message: {
        ...upload,
        metadata: { attachments: [{ id: 'file-private', name: 'private.txt' }] },
      },
    },
    a: {
      message: {
        author: { role: 'assistant' },
        content: { parts: ['[Download](sandbox:/mnt/data/out.xlsx)'] },
      },
    },
  };
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'files.oaiusercontent.com') {
      expect(init?.headers).toBeUndefined();
      expect(init?.credentials).toBe('omit');
      return new Response(url.pathname);
    }
    if (url.pathname === '/api/auth/session') return Response.json({ accessToken: 'test' });
    expect(init?.headers).toEqual({ Authorization: 'Bearer test' });
    if (url.pathname === '/backend-api/conversation/selected') return Response.json({ mapping });
    if (url.pathname === '/backend-api/files/file_1/download')
      return Response.json({ download_url: 'https://files.oaiusercontent.com/input?secret' });
    if (
      url.searchParams.get('message_id') === 'a' &&
      url.searchParams.get('sandbox_path') === '/mnt/data/out.xlsx'
    )
      return Response.json({ download_url: 'https://files.oaiusercontent.com/output' });
    throw Error('Unexpected request');
  });
  const result = await buildConversationZip({
    title: 'chat',
    assistant: 'ChatGPT',
    messages: [
      prompt,
      { ...prompt, id: 'group', messageIds: ['a'], role: 'assistant', markdown: 'Download' },
    ],
    fetcher,
  });
  expect(result).toMatchObject({ savedFiles: 2, failedFiles: 0, lookupFailed: false });
  expect(fetcher).toHaveBeenCalledTimes(6);
  const { md, files } = await unpack(result.blob);
  expect(md).not.toMatch(/secret|photo.jpg|private.txt/);
  expect(md).toContain('](./attachments/02-assistant-1-out.xlsx)');
  expect(Object.keys(files).every((path) => !path.includes('../'))).toBe(true);
  expect(strFromU8(files['chat/attachments/02-assistant-1-out.xlsx'])).toBe('/output');
});

it('rejects HTML login pages, leaves ordinary links alone and never fetches arbitrary downloads', async () => {
  const root = document.createElement('div');
  root.innerHTML =
    '<a href="https://example.com/a.pdf">article</a><a download="a.pdf" href="https://example.com/b.pdf">unknown</a><a download="b.pdf" href="https://contribution.usercontent.google.com/download?c=secret">file</a>';
  const fetcher = vi.fn(async () => new Response('<!DOCTYPE html>login'));
  const result = await buildConversationZip({
    title: 'chat',
    assistant: 'Gemini',
    messages: [
      {
        ...prompt,
        files: fileCards(root),
        markdown: '[file](https://contribution.usercontent.google.com/download?c=secret)',
      },
    ],
    fetcher,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(result.failedFiles).toBe(2);
  const { md, files } = await unpack(result.blob);
  expect(md).not.toContain('secret');
  expect(md).toContain('b.pdf');
  expect(Object.keys(files)).toHaveLength(1);
});
