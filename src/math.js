import katex from 'katex';

const escaped = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = text => String(text).replace(/[&<>"']/g, character => escaped[character]);

const sourceCommands = {
  mOhm: 'mΩ', milliOhm: 'mΩ', kiloOhm: 'kΩ', glqq: '„',
};

export function renderText(text) {
  // A few source commands occur in prose outside math delimiters.
  const normalized = text.replace(/\\(milliOhm|mOhm|kiloOhm|glqq)\b/g, (_, name) => sourceCommands[name]);
  return normalized.split(/(\$[^$]+\$)/g).map((fragment, index) => {
    if (index % 2 === 0) return escape(fragment);
    return katex.renderToString(fragment.slice(1, -1), { strict: 'ignore', throwOnError: false });
  }).join('');
}
