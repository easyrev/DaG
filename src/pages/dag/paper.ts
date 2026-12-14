import { uiText } from './locale';
import { safeFragment, type ExportMessage } from './extract';
export function paper(
  doc: Document,
  title: string,
  messages: ExportMessage[],
  assistant = 'Gemini',
) {
  const article = doc.createElement('article');
  article.className = 'paper';
  if (title) {
    const h = doc.createElement('h1');
    h.textContent = title;
    article.append(h);
  }
  for (const m of messages) {
    const section = doc.createElement('section');
    section.className = 'message';
    const label = doc.createElement('div');
    label.className = 'byline';
    label.textContent = m.role === 'user' ? uiText('You', '你') : assistant;
    section.append(label);
    const body = doc.createElement('div');
    body.append(safeFragment(m.html));
    for (const img of body.querySelectorAll('img'))
      if (!/^data:image\/(?:png|jpeg|webp);/i.test(img.getAttribute('src') ?? '')) {
        img.replaceWith(img.alt || uiText('Image', '图片'));
      }
    section.append(body);
    article.append(section);
  }
  return article;
}
