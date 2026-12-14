export function saveFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 185);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
