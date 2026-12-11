#!/usr/bin/env node
// outputs/*.md 초안이 저장될 때마다 CLAUDE.md의 형식 규칙을 검사합니다.
// 틀린 곳이 있으면 exit 2 로 끝나고, 클로드에게 고칠 목록을 알려 줍니다.
// 직접 돌릴 때: node .claude/hooks/check-draft.js outputs/파일이름.md

const fs = require("fs");
const path = require("path");

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function targetFile() {
  if (process.argv[2]) return path.resolve(process.argv[2]);
  const raw = readStdin();
  if (!raw.trim()) return null;
  try {
    const input = JSON.parse(raw);
    const p = input.tool_input && input.tool_input.file_path;
    return p ? path.resolve(input.cwd || process.cwd(), p) : null;
  } catch {
    return null;
  }
}

// "## 제목" 아래부터 다음 "## " 전까지
function section(lines, title) {
  const start = lines.findIndex((l) => l.startsWith("## ") && l.includes(title));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end);
}

function check(text) {
  const errors = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const titleOnly = /제목만\s*\d+\s*개/.test(text);

  if (!lines[0] || !lines[0].startsWith("# ")) errors.push("첫 줄이 `# (고른 제목)` 이 아닙니다.");
  for (const meta of ["- 타겟 고객:", "- 입력:", "- 작성일:"]) {
    if (!lines.some((l) => l.startsWith(meta))) errors.push(`머리 정보 \`${meta}\` 줄이 없습니다.`);
  }

  // 제목 후보
  const titles = section(lines, "제목 후보");
  if (!titles) {
    errors.push("`## 제목 후보` 섹션이 없습니다.");
  } else {
    const n = titles.filter((l) => /^\d+\.\s/.test(l)).length;
    if (!titleOnly && n !== 5) errors.push(`제목 후보가 ${n}개입니다. 5개여야 합니다.`);
    if (titleOnly && n === 0) errors.push("제목 후보가 하나도 없습니다.");
  }

  // 금지어 (파일 전체)
  for (const word of ["인생 맛집", "인생맛집", "무조건"]) {
    if (text.includes(word)) errors.push(`금지 표현 "${word}" 이 들어 있습니다.`);
  }

  if (titleOnly) return errors;

  // 본문
  const body = section(lines, "본문 초안");
  if (!body) {
    errors.push("`## 본문 초안` 섹션이 없습니다.");
  } else {
    const headings = body
      .map((l, i) => ({ l, i }))
      .filter((x) => x.l.startsWith("### "));
    if (headings.length < 3 || headings.length > 5) {
      errors.push(`소제목(###)이 ${headings.length}개입니다. 3~5개여야 합니다.`);
    }

    // 소제목 덩어리마다 [사진: ...] 과 바로 아래 설명 글
    headings.forEach((h, k) => {
      const end = k + 1 < headings.length ? headings[k + 1].i : body.length;
      const chunk = body.slice(h.i, end);
      const p = chunk.findIndex((l) => l.startsWith("[사진:"));
      if (p < 0) {
        errors.push(`「${h.l.slice(4)}」 덩어리에 [사진: ...] 자리가 없습니다.`);
      } else if (!chunk[p + 1] || !chunk[p + 1].trim()) {
        errors.push(`「${h.l.slice(4)}」 의 [사진: ...] 바로 아래에 설명 글이 없습니다.`);
      }
    });

    // 덩어리 사이 빈 줄 2줄: 각 소제목 앞은 빈 줄이 정확히 2줄
    headings.forEach((h) => {
      let blanks = 0;
      for (let i = h.i - 1; i >= 0 && !body[i].trim(); i--) blanks++;
      if (h.i - blanks > 0 && blanks !== 2) {
        errors.push(`「${h.l.slice(4)}」 앞의 빈 줄이 ${blanks}줄입니다. 2줄이어야 합니다.`);
      }
    });
  }

  // 빈 줄 3줄 이상
  let run = 0;
  lines.forEach((l, i) => {
    run = l.trim() ? 0 : run + 1;
    if (run === 3) errors.push(`${i + 1}번째 줄 근처에 빈 줄이 3줄 이상입니다.`);
  });

  // 해시태그 8~10개
  const tags = section(lines, "해시태그");
  if (!tags) {
    errors.push("`## 해시태그` 섹션이 없습니다.");
  } else {
    const n = (tags.join(" ").match(/#[^\s#]+/g) || []).length;
    if (n < 8 || n > 10) errors.push(`해시태그가 ${n}개입니다. 8~10개여야 합니다.`);
  }

  // 확인할 것
  const todo = section(lines, "확인할 것");
  if (!todo) {
    errors.push("`## 확인할 것` 섹션이 없습니다.");
  } else if (text.includes("[확인 필요") && !todo.some((l) => l.startsWith("- [ ]"))) {
    errors.push("본문에 [확인 필요] 가 있는데 「확인할 것」 체크리스트(- [ ])가 비어 있습니다.");
  }

  return errors;
}

const file = targetFile();
if (!file) process.exit(0);

const rel = path.relative(process.env.CLAUDE_PROJECT_DIR || process.cwd(), file).split(path.sep).join("/");
if (!/^outputs\/[^/]+\.md$/.test(rel) || !fs.existsSync(file)) process.exit(0);

const errors = check(fs.readFileSync(file, "utf8"));
if (errors.length === 0) {
  if (process.argv[2]) console.log(`OK: ${rel}`);
  process.exit(0);
}

console.error(`[형식 검사] ${rel} 에서 CLAUDE.md 규칙과 다른 곳이 있습니다. 고쳐 주세요:`);
for (const e of errors) console.error(`- ${e}`);
process.exit(2);
