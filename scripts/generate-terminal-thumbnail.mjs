#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import sharp from 'sharp';

const WIDTH = 1200;
const HEIGHT = 630;
const DEFAULT_PRESET = 'toc';

const PRESETS = {
  toc: {
    output: 'docs/post/document-directory-as-table-of-contents/thumbnail.png',
    title: '문서 구조는|AI의 목차다',
    subtitle: '필요한 문서로 이동하는 가장 짧은 경로',
    label: 'PROJECT MEMORY / 01',
    command: '$ docs --table-of-contents',
    lines: [
      [178, 0, '', 'docs/', '#f7faf8', 700],
      [216, 1, '├──', 'README.md', '#aab4ae'],
      [254, 1, '├──', 'spec/', '#56d986', 700],
      [292, 2, '│   ├──', 'PROJECT_INITIALIZER.md', '#c7d0cb'],
      [330, 2, '│   └──', 'cli/', '#63a9ff', 700],
      [368, 3, '│       ├──', 'README.md', '#aab4ae'],
      [406, 3, '│       └──', 'CONFIG_COMMAND.md', '#f5c451', 700],
      [444, 1, '├──', 'arch/', '#b995ff', 700],
      [482, 2, '│   └──', 'DOCS_STRUCTURE.md', '#c7d0cb'],
      [520, 1, '└──', 'test/', '#ff817a', 700],
      [558, 2, '    └──', 'CLI_INTERFACE.md', '#c7d0cb'],
    ],
    footer: [
      ['Directory', '#56d986'],
      ['README', '#63a9ff'],
      ['Document', '#f5c451'],
    ],
  },
  'docs-first': {
    output: 'docs/post/docs-first-project-memory/thumbnail.png',
    title: 'Docs-first|프로젝트 메모리',
    subtitle: '문서는 지식을 보존하고 검색은 읽을 경로를 찾는다',
    label: 'PROJECT MEMORY / DOCS-FIRST',
    command: '$ find docs -name "*.md"',
    lines: [
      [194, 0, '', 'maintained sources', '#f7faf8', 700],
      [238, 1, '├─', 'docs/spec/', '#56d986', 700],
      [282, 1, '├─', 'docs/arch/', '#63a9ff', 700],
      [326, 1, '└─', 'docs/test/', '#f5c451', 700],
      [390, 0, '', 'derived routes', '#f7faf8', 700],
      [434, 1, '├─', 'graph index', '#b995ff', 700],
      [478, 1, '├─', 'vector cache', '#ff817a', 700],
      [522, 1, '└─', 'session context', '#aab4ae'],
    ],
    footer: [
      ['Source', '#56d986'],
      ['Route', '#63a9ff'],
      ['Read', '#f5c451'],
    ],
  },
  load: {
    output: 'docs/post/how-load-keeps-ai-context-fresh/thumbnail.png',
    title: '문서 목차에서|짧은 읽기 경로로',
    subtitle: '질문에 필요한 원문까지 탐색 범위를 줄인다',
    label: 'PROJECT MEMORY / LOAD',
    command: '$ /dd:load command routing',
    lines: [
      [190, 0, '', 'project entry points', '#f7faf8', 700],
      [234, 1, '├─', 'AGENTS.md', '#56d986', 700],
      [278, 1, '└─', 'docs/README.md', '#63a9ff', 700],
      [342, 0, '', 'reading route', '#f7faf8', 700],
      [386, 1, '├─', 'depth-bounded docs map', '#56d986', 700],
      [430, 1, '├─', 'focused query routes', '#63a9ff', 700],
      [474, 1, '└─', 'selected source sections', '#f5c451', 700],
      [528, 0, '', 'plan + archive: on demand', '#aab4ae'],
    ],
    footer: [
      ['Map', '#56d986'],
      ['Route', '#63a9ff'],
      ['Read', '#f5c451'],
    ],
  },
  'maintain-toc': {
    output: 'docs/post/how-dotdotgod-maintains-document-toc/thumbnail.png',
    title: '문서 목차는|작업 흐름에서|유지된다',
    subtitle: '만들고·검증하고·연결하고·분리한다',
    label: 'PROJECT MEMORY / TOC',
    command: '$ dotdotgod validate . --check-index',
    lines: [
      [196, 0, '', 'docs/', '#f7faf8', 700],
      [244, 1, '├─', 'initialize structure', '#56d986', 700],
      [292, 1, '├─', 'update README indexes', '#63a9ff', 700],
      [340, 1, '├─', 'validate names + links', '#f5c451', 700],
      [388, 1, '├─', 'trace spec → code → test', '#b995ff', 700],
      [436, 1, '└─', 'archive completed plans', '#ff817a', 700],
      [510, 0, '', 'docs status: current', '#56d986'],
    ],
    footer: [
      ['Create', '#56d986'],
      ['Validate', '#63a9ff'],
      ['Maintain', '#f5c451'],
    ],
  },
  query: {
    output: 'docs/post/how-query-finds-related-docs/thumbnail.png',
    title: '자연어 질문에서|관련 문서까지',
    subtitle: '표현과 언어가 달라도 관리 원문을 찾는다',
    label: 'PROJECT MEMORY / QUERY',
    command: '$ dotdotgod query . "context routing"',
    lines: [
      [190, 0, '', 'natural-language question', '#f7faf8', 700],
      [234, 1, '└─', 'multilingual E5', '#56d986', 700],
      [300, 0, '', 'semantic comparison', '#f7faf8', 700],
      [344, 1, '├─', 'matching heading + path', '#63a9ff', 700],
      [388, 1, '├─', 'one result per document', '#b995ff', 700],
      [432, 1, '└─', 'maintained source path', '#f5c451', 700],
      [506, 0, '', 'embed: changed passages only', '#aab4ae'],
    ],
    footer: [
      ['Ask', '#56d986'],
      ['Compare', '#63a9ff'],
      ['Read', '#f5c451'],
    ],
  },
  impact: {
    output: 'docs/post/how-graph-impact-finds-related-docs/thumbnail.png',
    title: '변경 파일은|역방향 목차의|시작점이다',
    subtitle: '관리되는 관계에서 다음 검토 경로를 찾는다',
    label: 'PROJECT MEMORY / IMPACT',
    command: '$ dotdotgod graph impact . --changed ...',
    lines: [
      [206, 0, '', 'changed file', '#f7faf8', 700],
      [264, 1, '├─', 'spec', '#56d986', 700],
      [322, 1, '├─', 'architecture', '#b995ff', 700],
      [380, 1, '├─', 'test', '#ff817a', 700],
      [438, 1, '└─', 'verification command', '#f5c451', 700],
      [510, 0, '', 'recommended: review → test → validate', '#7f8b84'],
    ],
    footer: [
      ['Change', '#56d986'],
      ['Impact', '#63a9ff'],
      ['Review', '#f5c451'],
    ],
  },
  practice: {
    output: 'docs/post/what-to-practice-when-ai-writes-code/thumbnail.png',
    title: 'AI가 코드를 쓸 때|무엇을 훈련할까',
    subtitle: '타이핑은 줄이고 판단은 더 깊게',
    label: 'AI PRACTICE / CODE',
    command: '$ ai code --review',
    lines: [
      [198, 0, '', 'generated code', '#f7faf8', 700],
      [252, 1, '├─', 'problem framing', '#56d986', 700],
      [306, 1, '├─', 'code evaluation', '#63a9ff', 700],
      [360, 1, '├─', 'design judgment', '#b995ff', 700],
      [414, 1, '└─', 'complexity management', '#f5c451', 700],
      [500, 0, '', 'type less → judge more deeply', '#aab4ae'],
    ],
    footer: [
      ['Frame', '#56d986'],
      ['Review', '#63a9ff'],
      ['Design', '#f5c451'],
    ],
  },
  'purpose-memory': {
    output: 'docs/post/designing-project-memory-for-purpose/thumbnail.png',
    title: '목적에 맞게|프로젝트 메모리를|설계한다',
    subtitle: '지식의 역할과 관계가 다음 행동을 만든다',
    label: 'PROJECT MEMORY / PURPOSE',
    command: '$ dotdotgod config . --json',
    lines: [
      [190, 0, '', 'project purpose', '#f7faf8', 700],
      [236, 1, '├─', 'memory areas', '#56d986', 700],
      [282, 1, '├─', 'traceability keys', '#63a9ff', 700],
      [328, 1, '├─', 'knowledge gaps', '#b995ff', 700],
      [374, 1, '└─', 'next action', '#f5c451', 700],
      [448, 0, '', 'book · stock · roof claim', '#aab4ae'],
      [506, 0, '', 'purpose → memory → relation', '#56d986'],
    ],
    footer: [
      ['Purpose', '#56d986'],
      ['Memory', '#63a9ff'],
      ['Action', '#f5c451'],
    ],
  },
  'connected-cognition': {
    output: 'docs/post/how-connected-memory-expands-project-cognition/thumbnail.png',
    title: '연결된 메모리는|프로젝트 감각을|확장한다',
    subtitle: '질문·판단 기준·다음 행동이 선명해진다',
    label: 'PROJECT MEMORY / COGNITION',
    command: '$ dotdotgod query . "what comes next?"',
    lines: [
      [190, 0, '', 'new knowledge', '#f7faf8', 700],
      [236, 1, '└─', 'existing memory', '#56d986', 700],
      [300, 0, '', 'missing relation', '#f7faf8', 700],
      [346, 1, '└─', 'better question', '#63a9ff', 700],
      [410, 0, '', 'purposeful action', '#f7faf8', 700],
      [456, 1, '└─', 'updated memory', '#f5c451', 700],
      [520, 0, '', 'learn → connect → act', '#b995ff'],
    ],
    footer: [
      ['Learn', '#56d986'],
      ['Connect', '#63a9ff'],
      ['Act', '#f5c451'],
    ],
  },
};

function readOption(args, name, fallback) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

function escapeXml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function terminalLine(y, indent, branch, name, color, weight = 500) {
  const x = 104 + indent * 30;
  const branchText = branch ? `<tspan fill="#65706a">${escapeXml(branch)} </tspan>` : '';
  return `<text x="${x}" y="${y}" fill="${color}" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="20" font-weight="${weight}">${branchText}${escapeXml(name)}</text>`;
}

function footerMarkup(items) {
  const positions = [714, 850, 1010];
  return items.map(([text, color], index) => {
    const arrow = index === 0 ? '' : `<text x="${positions[index] - 33}" y="552" fill="#65706a" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="17">→</text>`;
    return `${arrow}<text x="${positions[index]}" y="552" fill="${color}" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="17">${escapeXml(text)}</text>`;
  }).join('\n');
}

function buildSvg({ title, subtitle, label, preset }) {
  const titleLines = title.split('|').map((line) => line.trim()).filter(Boolean).slice(0, 3);
  const titleMarkup = titleLines
    .map((line, index) => `<text x="714" y="${244 + index * 72}" fill="#f7faf8" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, sans-serif" font-size="58" font-weight="760" letter-spacing="-1.5">${escapeXml(line)}</text>`)
    .join('\n');
  const tree = preset.lines.map((line) => terminalLine(...line)).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(title.replaceAll('|', ' '))}">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#080b0a"/>
  <circle cx="1140" cy="62" r="230" fill="#56d986" opacity="0.07"/>
  <circle cx="678" cy="620" r="170" fill="#63a9ff" opacity="0.045"/>

  <rect x="58" y="48" width="588" height="534" rx="14" fill="#111613" stroke="#344139" stroke-width="2"/>
  <rect x="58" y="48" width="588" height="70" rx="14" fill="#171d19"/>
  <rect x="58" y="103" width="588" height="15" fill="#171d19"/>
  <circle cx="92" cy="83" r="7" fill="#ff817a"/>
  <circle cx="116" cy="83" r="7" fill="#f5c451"/>
  <circle cx="140" cy="83" r="7" fill="#56d986"/>
  <text x="174" y="90" fill="#7f8b84" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="15">~/dotdotgod</text>
  <text x="96" y="146" fill="#56d986" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="16">${escapeXml(preset.command)}</text>
  ${tree}

  <rect x="714" y="96" width="92" height="5" rx="2.5" fill="#56d986"/>
  <text x="714" y="146" fill="#8f9b94" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="17">${escapeXml(label)}</text>
  ${titleMarkup}
  <text x="714" y="${270 + titleLines.length * 72}" fill="#aeb8b2" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, sans-serif" font-size="22" font-weight="500">${escapeXml(subtitle)}</text>

  <line x1="714" y1="514" x2="1132" y2="514" stroke="#2b342f" stroke-width="1"/>
  ${footerMarkup(preset.footer)}
  <text x="1132" y="592" fill="#65706a" text-anchor="end" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="15">dotdotgod</text>
</svg>`;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log(`Usage: node scripts/generate-terminal-thumbnail.mjs [options]\n\nOptions:\n  --preset <name>   Visual preset: toc, docs-first, maintain-toc, load, query, impact, practice, purpose-memory, connected-cognition\n  --output <path>   PNG output path\n  --svg <path>      Also save the source SVG\n  --title <text>    Use | to split title lines\n  --subtitle <text> Supporting copy\n  --label <text>    Small terminal-style label`);
    return;
  }

  const presetName = readOption(args, '--preset', DEFAULT_PRESET);
  const preset = PRESETS[presetName];
  if (!preset) throw new Error(`Unknown preset: ${presetName}. Use one of: ${Object.keys(PRESETS).join(', ')}`);

  const output = resolve(readOption(args, '--output', preset.output));
  const svgOutput = readOption(args, '--svg', null);
  const svg = buildSvg({
    title: readOption(args, '--title', preset.title),
    subtitle: readOption(args, '--subtitle', preset.subtitle),
    label: readOption(args, '--label', preset.label),
    preset,
  });

  await mkdir(dirname(output), { recursive: true });
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: false }).toFile(output);

  if (svgOutput) {
    const svgPath = resolve(svgOutput);
    await mkdir(dirname(svgPath), { recursive: true });
    await writeFile(svgPath, svg, 'utf8');
    console.log(`SVG: ${svgPath}`);
  }

  console.log(`PNG: ${output} (${WIDTH}x${HEIGHT}, preset=${presetName})`);
}

main().catch((error) => {
  console.error(`Failed to generate terminal thumbnail: ${error.message}`);
  process.exitCode = 1;
});
