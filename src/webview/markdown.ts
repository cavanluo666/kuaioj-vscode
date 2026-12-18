import MarkdownIt from 'markdown-it';
import katexPlugin from '@traptitech/markdown-it-katex';
import hljs from 'highlight.js/lib/common';
import DOMPurify from 'dompurify';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const markdown = new MarkdownIt({
  html: true,
  linkify: true,
  breaks: false,
  highlight(code: string, language: string): string {
    if (language && hljs.getLanguage(language)) {
      try {
        const highlighted = hljs.highlight(code, { language, ignoreIllegals: true }).value;
        return `<pre class="hljs"><code>${highlighted}</code></pre>`;
      } catch {
        // 回退到纯文本转义。
      }
    }
    return `<pre class="hljs"><code>${escapeHtml(code)}</code></pre>`;
  },
});
markdown.use(katexPlugin, { throwOnError: false });

const PURIFY_OPTIONS = {
  FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'link', 'meta', 'base'],
  ADD_TAGS: [
    'math',
    'semantics',
    'annotation',
    'mrow',
    'mi',
    'mo',
    'mn',
    'ms',
    'mtext',
    'msup',
    'msub',
    'msubsup',
    'mfrac',
    'msqrt',
    'mroot',
    'mspace',
    'mtable',
    'mtr',
    'mtd',
    'munder',
    'mover',
    'munderover',
    'mstyle',
    'mpadded',
    'mphantom',
    'menclose',
    'mglyph',
    'mmultiscripts',
    'mprescripts',
    'none',
  ],
  ADD_ATTR: [
    'encoding',
    'xmlns',
    'columnalign',
    'rowalign',
    'columnspacing',
    'rowspacing',
    'columnlines',
    'rowlines',
    'frame',
    'framespacing',
    'equalrows',
    'equalcolumns',
    'displaystyle',
    'scriptlevel',
    'mathvariant',
    'mathsize',
    'mathcolor',
    'mathbackground',
    'linethickness',
    'stretchy',
    'symmetric',
    'maxsize',
    'minsize',
    'movablelimits',
    'accent',
    'accentunder',
    'lspace',
    'rspace',
    'voffset',
    'width',
    'height',
    'depth',
    'justification',
  ],
};

export function renderMarkdown(source: string): string {
  const rendered = markdown.render(source || '');
  return DOMPurify.sanitize(rendered, PURIFY_OPTIONS) as string;
}