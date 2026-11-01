import fs from 'fs';
import path from 'path';
import os from 'os';

function parseSkillMarkdown(markdown, fallbackName, filePath = '') {
  const lines = markdown.split(/\r?\n/);
  const frontmatter = {};
  const promptLines = [];
  let inFrontmatter = false;
  let frontmatterDone = false;
  let currentKey = null;
  let currentBlockValue = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '---') {
      if (!inFrontmatter && !frontmatterDone) {
        inFrontmatter = true;
        continue;
      } else if (inFrontmatter) {
        if (currentKey && currentBlockValue.length > 0) {
          frontmatter[currentKey] = currentBlockValue.join('\n').trim();
        }
        inFrontmatter = false;
        frontmatterDone = true;
        continue;
      }
    }

    if (inFrontmatter) {
      const match = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (match) {
        if (currentKey && currentBlockValue.length > 0) {
          frontmatter[currentKey] = currentBlockValue.join('\n').trim();
          currentBlockValue = [];
        }
        currentKey = match[1].trim();
        const rawVal = match[2].trim();
        if (rawVal === '|' || rawVal === '>') {
          currentBlockValue = [];
        } else {
          frontmatter[currentKey] = rawVal.replace(/^['"]|['"]$/g, '');
          currentKey = null;
        }
      } else if (currentKey && (line.startsWith('  ') || line.startsWith('\t') || line.trim() === '')) {
        currentBlockValue.push(line.replace(/^\s{2}/, ''));
      }
    } else {
      promptLines.push(line);
    }
  }

  const promptTemplate = promptLines.join('\n').trim();
  const id = (frontmatter.id || frontmatter.name || fallbackName || 'custom-skill')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-');
  const name = frontmatter.name || fallbackName || 'Custom Skill';
  let desc = frontmatter.description || '';
  if (!desc) {
    desc = promptTemplate.slice(0, 200).replace(/\r?\n/g, ' ');
  }

  return {
    id,
    name,
    category: frontmatter.category || (filePath.includes('.gemini') ? 'Global Skill' : 'Workspace'),
    icon: frontmatter.icon || '🛠️',
    description: desc.trim(),
    promptTemplate,
    filePath,
    isCustom: true
  };
}

function discoverSkillsFromDir(baseDir, source, foundMap) {
  if (!fs.existsSync(baseDir)) return;
  try {
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    for (const ent of entries) {
      const fullPath = path.join(baseDir, ent.name);
      if (ent.isDirectory()) {
        // Look for SKILL.md inside directory
        const skillMd = path.join(fullPath, 'SKILL.md');
        const lowerSkillMd = path.join(fullPath, 'skill.md');
        const targetMd = fs.existsSync(skillMd) ? skillMd : (fs.existsSync(lowerSkillMd) ? lowerSkillMd : null);
        if (targetMd) {
          try {
            const raw = fs.readFileSync(targetMd, 'utf-8');
            const skill = parseSkillMarkdown(raw, ent.name, targetMd);
            skill.source = source;
            if (!foundMap.has(skill.id) || source === 'workspace') {
              foundMap.set(skill.id, skill);
            }
          } catch (e) {}
        }
      } else if (ent.isFile()) {
        if (ent.name.endsWith('.json')) {
          try {
            const raw = fs.readFileSync(fullPath, 'utf-8');
            const data = JSON.parse(raw);
            if (data.id && data.name) {
              const skill = { ...data, isCustom: true, source, filePath: fullPath };
              if (!foundMap.has(skill.id) || source === 'workspace') {
                foundMap.set(skill.id, skill);
              }
            }
          } catch (e) {}
        } else if (ent.name.endsWith('.md') && !ent.name.toUpperCase().includes('README')) {
          try {
            const raw = fs.readFileSync(fullPath, 'utf-8');
            const skill = parseSkillMarkdown(raw, ent.name.replace(/\.md$/, ''), fullPath);
            skill.source = source;
            if (!foundMap.has(skill.id) || source === 'workspace') {
              foundMap.set(skill.id, skill);
            }
          } catch (e) {}
        }
      }
    }
  } catch (e) {}
}

const found = new Map();
const userHome = os.homedir();

console.time('discover');
// Workspace
discoverSkillsFromDir('d:\\D\\Windows Harness\\.agents\\skills', 'workspace', found);
discoverSkillsFromDir('d:\\D\\Windows Harness\\.harness\\skills', 'workspace', found);
discoverSkillsFromDir('d:\\D\\Windows Harness\\skills', 'workspace', found);
discoverSkillsFromDir('d:\\D\\Windows Harness\\.harness-data\\skills', 'global', found);

// User Config
discoverSkillsFromDir(path.join(userHome, '.gemini', 'config', 'skills'), 'global', found);
const pluginsDir = path.join(userHome, '.gemini', 'config', 'plugins');
if (fs.existsSync(pluginsDir)) {
  for (const p of fs.readdirSync(pluginsDir)) {
    discoverSkillsFromDir(path.join(pluginsDir, p, 'skills'), 'global', found);
  }
}
console.timeEnd('discover');

console.log(`Total skills discovered: ${found.size}`);
console.log('Sample skills:');
for (const [id, s] of Array.from(found.entries()).slice(0, 10)) {
  console.log(`- [${s.source}] ${s.name} (${id}) in ${s.category}`);
}
