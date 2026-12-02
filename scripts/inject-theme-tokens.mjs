import fs from 'node:fs';
import { generateThemeTokensCss } from '../public/src/shared/tokens.js';

let html = fs.readFileSync('public/index.html', 'utf8');
const tokensCss = generateThemeTokensCss();
const styleTag = '    <style id="theme-tokens">\n' + tokensCss.split('\n').map(l => '      ' + l).join('\n') + '\n    </style>\n';
if (!html.includes('id="theme-tokens"')) {
  html = html.replace('    <!-- Stylesheets split into ordered partials', styleTag + '    <!-- Stylesheets split into ordered partials');
  fs.writeFileSync('public/index.html', html, 'utf8');
  console.log('Injected theme-tokens style tag into index.html');
} else {
  console.log('Already has theme-tokens in index.html');
}
