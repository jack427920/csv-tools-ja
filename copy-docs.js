// 作ったHTMLを、公開用の docs/ に置く
import { copyFileSync, mkdirSync } from 'node:fs';
for (const t of ['list-match', 'csv-merge', 'tax-scan']) {
  mkdirSync(new URL(`docs/${t}/`, import.meta.url), { recursive: true });
  copyFileSync(new URL(`tools/${t}/dist/index.html`, import.meta.url), new URL(`docs/${t}/index.html`, import.meta.url));
}
