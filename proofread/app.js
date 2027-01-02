"use strict";

const PACK_SCHEMA = "regional-exams-mobile-pack-v1";
const RESULT_SCHEMA = "regional-exams-mobile-result-v1";
const APP_VERSION = "v37";
const DB_NAME = "proofread-mobile-v1";
const DB_VERSION = 1;
const ALL_LETTERS = "ABCDEFGHIJ";
const CIRCLED_NUMS = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
const CHOICE_LABEL_JA = { 2: "二択", 3: "三択", 4: "四択", 5: "五択" };
const KANA_SUGGESTIONS = "アイウエオカキクケコ";
const QNUM_RE = /(?:問題|問|Q|q|No\.?)\s*([0-9０-９]+)/;
const TRAILING_SCORE_RE = /[\s　]*[（(]\s*(?:各)?[0-9０-９]+点\s*[）)][\s　]*$/gm;
const ESCAPED_MARKUP_RE = /\\([\\｜《》【】])/g;
const INLINE_LEGACY_RE = /\\([\\｜《》【】])|｜((?:\\.|[^｜《》【】\n])+)《((?:\\.|[^｜《》【】\n])+)》|【((?:\\.|[^【】\n])+)】/gu;
const BRACKET_SYMBOL_RE = /[［\[（(「『〔【]([A-JＡ-Ｊ])[］\]）)」』〕】]/g;
const LINE_HEAD_FW_RE = /^[\s　]*([Ａ-Ｊ])(?:[\s　．.・：:）)])/gm;
const LINE_HEAD_HW_RE = /^[\s　]*([A-J])(?:[．.・：:）)]|[\s　]+(?=\S))/gm;
const RANGE_SYMBOL_RE = /(?<![A-Za-zＡ-Ｚ])([A-JＡ-Ｊ])(?![A-Za-zＡ-Ｚ])[\s　]*[〜～\-－ー・、,と][\s　]*([A-JＡ-Ｊ])(?![A-Za-zＡ-Ｚ])/g;
const STANDALONE_FW_RE = /(?<![Ａ-Ｚ])([Ａ-Ｊ])(?![Ａ-Ｚ])/g;
const MAX_CUSTOM_SNIPPETS = 24;
const MAX_SNIPPET_LEN = 40;
const MANUAL_ANS_START = "〔問題解答・手動入力〕";
const MANUAL_ANS_END = "〔/問題解答・手動入力〕";
const MANUAL_ANS_SET_KEY = "proofread:manualAnsSet";
const PAT_SHODO_ANS_RE = /^(?:10|１０|[1-9１-９①-⑩ア-コA-Ja-jＡ-Ｊａ-ｊ]|-)$/;
const MANUAL_SYMBOL_SETS = {
  circled: { label: "①〜⑤", items: ["①", "②", "③", "④", "⑤"] },
  digit:   { label: "1〜5",   items: ["1", "2", "3", "4", "5"] },
  kana:    { label: "ア〜オ", items: ["ア", "イ", "ウ", "エ", "オ"] },
  alpha:   { label: "A〜E",   items: ["A", "B", "C", "D", "E"] }
};
const BRACKET_PAIRS = [
  ["（", "）"], ["(", ")"], ["「", "」"], ["『", "』"],
  ["［", "］"], ["[", "]"], ["〔", "〕"], ["〈", "〉"],
  ["《", "》"], ["｛", "｝"], ["{", "}"], ["【", "】"],
  ["＜", "＞"], ["<", ">"], ["“", "”"], ["‘", "’"]
];

const CHOICE_RE = /^- ([^\s　]+)[　 ]+(.+)$/;
const IMAGE_CHOICE_RE = /^[①②③④⑤⑥⑦⑧⑨⑩](?:[\s　]+[①②③④⑤⑥⑦⑧⑨⑩])+$/;
const FIGURE_NOTE_RE = /^〔図版[^〕]*〕$/;
const TAG_RE = /^(?:(?:図版必須|図版不要|非設問除外|前問参照|\[media:required\]|\[media:optional\]|\[exclude\]|\[type:written\]|\[context:required\]|テキスト単独不可|テキスト単独可|設問外|前問依存)(?:[：:\s　]+)?|(?:記述式|記述問題)(?:$|[：:\s　]+))/;
const HIGHLIGHT_RE = /(誤っている|正しくない|適切でない|当てはまらない|該当しない|含まれない|ではない|でない|以外|除く|正しいもの|最も適切)|([0-9０-９]+(?:[\.,][0-9０-９]+)?(?:年|月|日|世紀|回|人|m|km|cm|%|％)?)|([「」『』（）()【】])|(　)/gu;
const TTS_RATES = [1.0, 1.2, 1.4, 0.85];

const $ = id => document.getElementById(id);

const state = {
  pack: null,
  edits: {},       // { [bookId]: { [unitId]: { body, status, note, edited_at } } }
  bookId: null,
  unitId: null,
  full: false,
  scale: 100,
  imgScrollX: {},  // { [`${bookId}:${"full"|"crop"}`]: ratio (0..1) }
  layout: "split", // "split" | "image" | "text"
  splitPct: 45,
  filter: "すべて",
  lastExportAt: null,
  lastExportMs: 0,
  lastExportCount: 0,
  exportHistory: [],
  dismissedDoneFor: null,
  dirtyEdit: false,
  hlMode: false,
  rulerMode: false,
  rulerPct: 38,
  ttsRate: 1.2,
  promptViewMode: false,
  simulateRelabel: false,
  snippets: [],
  managingSnippets: false,
  manualAnsOpen: false,
  manualQnum: 1,
  manualSymSet: "circled",
  manualSymSetUserChosen: false,
  manualUndoStack: []
};
let ttsActive = false;
let ttsSeq = 0;
let copyRefTimer = null;
let capturedBodySelection = "";
let imgRenderSeq = 0;
let restoringImgScroll = false;
let imgScrollSaveTimer = null;
let restoreReleaseRaf = 0;

// ---------------- IndexedDB ----------------
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) {
        db.createObjectStore("kv");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function dbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readonly");
    const req = tx.objectStore("kv").get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}
async function dbSet(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function dbDelete(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function dbClearPackData() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    const store = tx.objectStore("kv");
    store.delete("pack");
    store.delete("edits");
    store.delete("meta");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---------------- ユーティリティ ----------------
let toastTimer = null;
function showToast(msg, isError = false) {
  const el = $("toast");
  clearTimeout(toastTimer);
  if (!msg) {
    el.classList.remove("is-open");
    el.setAttribute("aria-hidden", "true");
    return;
  }
  el.textContent = msg;
  el.classList.toggle("is-error", isError);
  el.classList.add("is-open");
  el.setAttribute("aria-hidden", "false");
  if (!isError) {
    toastTimer = setTimeout(() => {
      el.classList.remove("is-open");
      el.setAttribute("aria-hidden", "true");
    }, 1800);
  }
}

function nowIso() {
  const d = new Date();
  const pad = n => String(n).padStart(2, "0");
  const tz = -d.getTimezoneOffset();
  const sign = tz >= 0 ? "+" : "-";
  const hh = pad(Math.floor(Math.abs(tz) / 60));
  const mm = pad(Math.abs(tz) % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${hh}:${mm}`;
}

function labelOf(u) {
  return (u.title || u.id).split("　[PDF ")[0];
}

function unitRefText(bookObj = currentBook(), unitObj = currentBaseUnit()) {
  if (!bookObj || !unitObj) return "";
  return `${bookObj.book} / ${unitObj.id}（${labelOf(unitObj)}）`;
}

function renderRefButton(copied = false) {
  const btn = $("copy-ref-btn");
  if (!btn) return;
  const b = currentBook();
  const u = currentBaseUnit();
  if (!b || !u) {
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  btn.classList.toggle("copied", copied);
  btn.textContent = copied ? "✓ 済" : "📋 ID";
  const ref = unitRefText(b, u);
  btn.title = `AI相談用に参照IDをコピー (${ref})`;
  btn.setAttribute("aria-label", `参照IDをコピー: ${ref}`);
}

async function writeClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {}
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.readOnly = true;
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.left = "0";
  ta.style.opacity = "0";
  ta.style.fontSize = "16px";
  document.body.append(ta);
  ta.focus();
  ta.select();
  try { ta.setSelectionRange(0, text.length); } catch {}
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("clipboard copy failed");
}

async function copyRef() {
  const text = unitRefText();
  if (!text) return;
  clearTimeout(copyRefTimer);
  try {
    await writeClipboard(text);
    renderRefButton(true);
    showToast("参照IDをコピーしました: " + text);
    copyRefTimer = setTimeout(() => renderRefButton(false), 1400);
  } catch {
    renderRefButton(false);
    showToast("クリップボードへのコピーに失敗しました: " + text, true);
  }
}

function currentBook() {
  if (!state.pack) return null;
  return state.pack.books.find(b => b.book === state.bookId) || state.pack.books[0] || null;
}

function expectedChoicesOf(bookObj) {
  if (!bookObj) return 4;
  if (Number.isInteger(bookObj.expected_choices) && bookObj.expected_choices >= 2 && bookObj.expected_choices <= 10) {
    return bookObj.expected_choices;
  }
  const counts = new Map();
  let qTotal = 0;
  for (const u of (bookObj.units || [])) {
    if (u.kind !== "question") continue;
    qTotal++;
    let n = 0;
    for (const line of (u.body || "").split("\n")) {
      if (CHOICE_RE.test(line)) n++;
    }
    if (n >= 2 && n <= 10) counts.set(n, (counts.get(n) || 0) + 1);
  }
  if (!counts.size || qTotal < 3) return 4;
  let topN = 4, topCnt = -1;
  for (const [n, cnt] of counts.entries()) {
    if (cnt > topCnt || (cnt === topCnt && n === 4)) {
      topN = n;
      topCnt = cnt;
    }
  }
  return topCnt * 2 >= qTotal ? topN : 4;
}

function getEffectiveUnit(bookObj, baseUnit) {
  const ed = state.edits[bookObj.book]?.[baseUnit.id];
  const merged = ed
    ? { ...baseUnit, body: ed.body, status: ed.status, note: ed.note, edited_at: ed.edited_at }
    : { ...baseUnit };
  merged.base_body = baseUnit.body;
  merged.body_edited = !!(ed && ed.body !== baseUnit.body);
  if (merged.body_edited) merged.parsed_answers = null;
  const inspected = inspectUnitWarnings(merged, !!bookObj.strip_trailing_explanation, expectedChoicesOf(bookObj), bookObj);
  merged.warnings = inspected.warnings;
  merged.media_tag = inspected.media_tag;
  return merged;
}

function currentBaseUnit() {
  const b = currentBook();
  if (!b) return null;
  return b.units.find(u => u.id === state.unitId) || b.units[0] || null;
}

function currentEffectiveUnit() {
  const b = currentBook();
  const u = currentBaseUnit();
  if (!b || !u) return null;
  return getEffectiveUnit(b, u);
}

function detectNoteTag(note) {
  const s = (note || "").trim();
  if (/非設問除外|\[exclude\]|設問外/.test(s)) return "非設問除外";
  if (/\[type:written\]|(?:^|[／/\s　])(?:記述式|記述問題)(?:$|[：:\s　／/])/.test(s)) return "記述式";
  if (/前問参照|\[context:required\]|前問依存/.test(s)) return "前問参照";
  if (/図版必須|\[media:required\]|テキスト単独不可/.test(s)) return "図版必須";
  if (/図版不要|\[media:optional\]|テキスト単独可/.test(s)) return "図版不要";
  return null;
}

function inspectUnitWarnings(unit, stripExp, expectedChoices = 4, bookObj = null) {
  const tag = detectNoteTag(unit.note);
  const hasMediaTag = tag === "図版必須" || tag === "図版不要" || tag === "非設問除外" || tag === "記述式";
  const media_tag = tag === "非設問除外" ? "excluded" : tag === "記述式" ? "written" : tag === "前問参照" ? "context_required" : tag === "図版必須" ? "required" : tag === "図版不要" ? "optional" : null;
  if (unit.kind !== "question") return { warnings: [], media_tag };

  const choices = [];
  let inChoices = false;
  let hasImageChoices = false;
  const textLines = [];
  for (const line of unit.body.split("\n")) {
    if (FIGURE_NOTE_RE.test(line.trim())) continue;
    const m = CHOICE_RE.exec(line);
    if (m) {
      inChoices = true;
      choices.push({ label: m[1].trim(), text: m[2].trim() });
    } else if (inChoices && choices.length && line.trim()) {
      if (!stripExp) choices[choices.length - 1].text += "\n" + line.trim();
    } else if (!inChoices) {
      textLines.push(line);
    }
  }
  if (!choices.length) {
    for (const line of textLines) {
      if (IMAGE_CHOICE_RE.test(line.trim())) {
        hasImageChoices = true;
        break;
      }
    }
  }
  const warnings = [];
  if (hasImageChoices) {
    warnings.push({ code: "image_choices", label: "図版選択肢" });
  } else if (unit.body.includes("〔図版") && !hasMediaTag) {
    warnings.push({ code: "figure_unmarked", label: "図版未判定" });
  }
  if (choices.some(c => c.text.includes("解説") || c.text.includes("正解") || c.text.includes("\n"))) {
    warnings.push({ code: "choice_mix", label: "選択肢混入疑い" });
  }
  if (!hasImageChoices && choices.length !== expectedChoices && media_tag !== "excluded" && media_tag !== "written") {
    warnings.push({ code: "choice_count", label: `${choices.length}択（${expectedChoices}択以外）` });
  }
  if (media_tag !== "excluded" && media_tag !== "written") {
    const pv = buildPromptPreviewJs(bookObj, unit, unit.body, unit.note, unit.status);
    if (pv.symbol_conflict && pv.symbol_conflict.has_conflict) {
      const symbols = pv.symbol_conflict.symbols.join("/");
      warnings.push({ code: "symbol_conflict", label: `記号衝突疑い (${symbols})`, shortLabel: `記号 ${symbols}` });
    }
  }
  if (unit.audit && unit.audit.level === "warn" && !unit.body_edited) {
    const firstHi = (unit.audit.findings || []).find(f => f.severity === "high");
    let shortLabel;
    if (firstHi?.code === "ocr_diff") {
      const m = /(\d+)/.exec(firstHi.label || "");
      shortLabel = m ? `OCR ${m[1]}件` : "OCR差分";
    }
    warnings.push({ code: "audit_warn", label: firstHi ? firstHi.label : "第二の目要確認", shortLabel });
  }
  return { warnings, media_tag };
}

// ---------------- 本番 LLM 出題プロンプト変換（オフライン汎用プレビュー） ----------------
function escapeRegexJs(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractQnumJs(title) {
  const head = (title || "").split("　p.")[0].trim();
  const norm = head.normalize("NFKC");
  const m = QNUM_RE.exec(norm);
  if (m) return { qnum: Number(m[1]), label: head };
  const m2 = /([0-9]+)/.exec(norm);
  if (m2) return { qnum: Number(m2[1]), label: head };
  return { qnum: null, label: head };
}

function unescapeMarkupJs(text) {
  return text.replace(ESCAPED_MARKUP_RE, "$1");
}

function convertInlineMarkupJs(text) {
  const convertedUnderlines = [];
  const convertedRubies = [];
  const out = (text || "").replace(INLINE_LEGACY_RE, (_, esc, rParent, rReading, uInner) => {
    if (esc !== undefined) return esc;
    if (rParent !== undefined) {
      const parent = unescapeMarkupJs(rParent);
      const reading = unescapeMarkupJs(rReading);
      convertedRubies.push([parent, reading]);
      return `<ruby>${parent}<rt>${reading}</rt></ruby>`;
    }
    const sub = convertInlineMarkupJs(uInner);
    if (sub.convertedRubies.length) convertedRubies.push(...sub.convertedRubies);
    if (sub.convertedUnderlines.length) convertedUnderlines.push(...sub.convertedUnderlines);
    convertedUnderlines.push(sub.text);
    return `<u>${sub.text}</u>`;
  });
  return { text: out, convertedUnderlines, convertedRubies };
}

function stripTrailingScoreJs(text) {
  const found = [];
  const cleaned = text.replace(TRAILING_SCORE_RE, m => {
    found.push(m.trim());
    return "";
  }).trim();
  if (!found.length) return { text, stripped: null };
  return { text: cleaned, stripped: found[found.length - 1] };
}

function choiceLabelRegexJs(label) {
  let s = (label || "").trim().replace(/[.．、:：]+$/, "");
  if (!s) return null;
  if (s.length >= 2 && (s.endsWith(")") || s.endsWith("）")) && !(s.startsWith("(") || s.startsWith("（"))) {
    s = s.slice(0, -1);
  }
  if (!s) return null;
  const wrapped = s.length >= 3 && (s.startsWith("(") || s.startsWith("（")) && (s.endsWith(")") || s.endsWith("）"));
  const core = wrapped ? s.slice(1, -1).trim() : s;
  if (!core) return null;
  const parts = [];
  for (const ch of Array.from(core)) {
    const code = ch.charCodeAt(0);
    if (CIRCLED_NUMS.includes(ch)) {
      parts.push(escapeRegexJs(ch));
    } else if (code < 128 && /[0-9A-Za-z]/.test(ch)) {
      const fw = String.fromCharCode(code + 0xFEE0);
      parts.push(`[${escapeRegexJs(ch)}${escapeRegexJs(fw)}]`);
    } else if ((code >= 0xFF10 && code <= 0xFF19) || (code >= 0xFF21 && code <= 0xFF3A) || (code >= 0xFF41 && code <= 0xFF5A)) {
      const hw = String.fromCharCode(code - 0xFEE0);
      parts.push(`[${escapeRegexJs(hw)}${escapeRegexJs(ch)}]`);
    } else {
      parts.push(escapeRegexJs(ch));
    }
  }
  const corePat = parts.join("");
  return wrapped ? `[（(][\\s　]*${corePat}[\\s　]*[）)]` : corePat;
}

function choiceLabelFamilyJs(choices) {
  if (!Array.isArray(choices) || choices.length < 2) return null;
  const fams = new Set();
  for (const ch of choices) {
    let s = (ch.label || "").trim().replace(/[.．、:：]+$/, "");
    if (s.length >= 2 && (s.endsWith(")") || s.endsWith("）")) && !(s.startsWith("(") || s.startsWith("（"))) {
      s = s.slice(0, -1);
    }
    if (s.length >= 3 && (s.startsWith("(") || s.startsWith("（")) && (s.endsWith(")") || s.endsWith("）"))) {
      s = s.slice(1, -1).trim();
    }
    if (!s) return null;
    const sNorm = s.normalize("NFKC");
    if (Array.from(s).every(c => CIRCLED_NUMS.includes(c)) || /^[0-9]+$/.test(sNorm)) {
      fams.add("numeric");
    } else if (
      sNorm.length === 1 &&
      (KANA_SUGGESTIONS.includes(sNorm) ||
        ALL_LETTERS.includes(sNorm.toUpperCase()) ||
        "いろはにほへとちりぬイロハニホヘトチリヌ".includes(sNorm))
    ) {
      fams.add("symbol");
    } else {
      return null;
    }
  }
  return fams.size === 1 ? [...fams][0] : null;
}

const MULTI_SELECT_QUANTIFIER_PAT =
  "(?:" +
  "(?:[2-9２-９二三四五六七八九十]|[1-9１-９][0-9０-９])(?:つ|個|問|点)(?:以上|まで|以内|ずつ|とも)?" +
  "|(?:ふたつ|みっつ|よっつ|いつつ|むっつ|ななつ|やっつ|ここのつ)(?:以上|まで|以内|ずつ|とも)?" +
  "|(?:[1１一]|ひと)(?:つ|個)以上" +
  "|(?:複数|両方|双方|すべて|全て|全部|いずれも)" +
  ")";
const MULTI_SELECT_BEFORE_VERB_RE = new RegExp(`${MULTI_SELECT_QUANTIFIER_PAT}を?$`);
const MULTI_SELECT_SENTENCE_RE = new RegExp(`${MULTI_SELECT_QUANTIFIER_PAT}を?選`);

function stripInlineMarkupAndWsJs(text) {
  return text
    .replace(/<rt>[\s\S]*?<\/rt>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/[\s　]+/g, "");
}

function lastSentenceFragmentJs(text) {
  const m = /[^。？！?!\n]*$/.exec(text);
  return m ? m[0] : text;
}

function normalizeChoiceSymbolRefsJs(text, choices) {
  if (choices.length < 2) return { text, records: [] };
  const records = [];
  let cleaned = text;
  const firstPat = choiceLabelRegexJs(choices[0].label);
  const lastPat = choiceLabelRegexJs(choices[choices.length - 1].label);
  if (firstPat && lastPat && firstPat !== lastPat) {
    const pat = new RegExp(
      "(次[\\s　]*の|下[\\s　]*の|以[\\s　]*下[\\s　]*の|選[\\s　]*択[\\s　]*肢(?:[\\s　]*の)?)" +
      "[\\s　]*" + firstPat + "[\\s　]*[〜～\\-－ー・][\\s　]*" + lastPat +
      "([\\s　]*の[\\s　]*う[\\s　]*ち[\\s　]*か[\\s　]*ら|[\\s　]*の[\\s　]*中[\\s　]*か[\\s　]*ら|[\\s　]*か[\\s　]*ら|[\\s　]*の[\\s　]*う[\\s　]*ち|[\\s　]*の[\\s　]*中)",
      "g"
    );
    cleaned = cleaned.replace(pat, (full, prefix, suffix) => {
      const prefixRaw = prefix.replace(/[\s　]+/g, "");
      const prefixHead = prefixRaw.endsWith("の") ? prefixRaw.slice(0, -1) : prefixRaw;
      const suffixRaw = suffix.replace(/[\s　]+/g, "");
      let normalized;
      if (suffixRaw === "のうちから" || suffixRaw === "の中から" || suffixRaw === "から") {
        normalized = `${prefixHead}の中から`;
      } else if (suffixRaw === "のうち") {
        normalized = `${prefixHead}のうち`;
      } else {
        normalized = `${prefixHead}の中`;
      }
      records.push({ original: full, normalized });
      return normalized;
    });
  }

  const fam = choiceLabelFamilyJs(choices);
  if (fam !== null) {
    const kindPat = fam === "numeric" ? "(?:数字|番号)" : "(?:記号|カタカナ|アルファベット|ローマ字)";
    const patJoined = new RegExp(
      `(選び|選んで)[、，,\\s　]*(?:その)?(${kindPat})で(?:お?答え|解答|回答|記入)(なさい|ください|して下さい|してください|せよ)[。．]?[\\s　]*$`
    );
    const mJ = patJoined.exec(cleaned);
    if (mJ) {
      const prefixClean = stripInlineMarkupAndWsJs(lastSentenceFragmentJs(cleaned.slice(0, mJ.index)));
      if (!MULTI_SELECT_BEFORE_VERB_RE.test(prefixClean)) {
        const endTok = mJ[3];
        let replStr;
        if (endTok === "なさい") replStr = "選びなさい。";
        else if (endTok === "せよ") replStr = "選べ。";
        else replStr = "選んでください。";
        records.push({
          original: mJ[0].trim(),
          normalized: replStr,
          kind: "answer_format_instruction",
        });
        cleaned = cleaned.slice(0, mJ.index) + replStr;
      }
    } else {
      const patStandalone = new RegExp(
        `(?<=[。？！?!\\n])[\\s　]*(?:答えは)?(?:その)?(${kindPat})で(?:お?答え|解答|回答|記入)(?:なさい|ください|して下さい|してください|せよ)[。．]?[\\s　]*$`
      );
      const mS = patStandalone.exec(cleaned);
      if (mS) {
        const prevSentence = stripInlineMarkupAndWsJs(
          lastSentenceFragmentJs(cleaned.slice(0, mS.index).replace(/[。？！?!\n \t　]+$/, ""))
        );
        if (!MULTI_SELECT_SENTENCE_RE.test(prevSentence)) {
          records.push({
            original: mS[0].trim(),
            normalized: "",
            kind: "answer_format_instruction",
          });
          cleaned = cleaned.slice(0, mS.index).trimEnd();
        }
      }
    }
  }

  return { text: cleaned, records };
}

function relabelItemSymbolsJs(text, choices, qid, promptCfg) {
  const relabelSpec = promptCfg?.relabel_item_symbols;
  if (!relabelSpec || typeof relabelSpec !== "object" || !Object.hasOwn(relabelSpec, qid)) {
    return { text, choices, records: [], error: null };
  }
  const entry = relabelSpec[qid];
  if (!entry || typeof entry !== "object" || !entry.mapping || typeof entry.mapping !== "object") {
    return { text, choices, records: [], error: `${qid}: relabel_item_symbols の mapping 定義が不正です` };
  }
  const keys = Object.keys(entry.mapping);
  if (!keys.length) {
    return { text, choices, records: [], error: `${qid}: relabel_item_symbols の mapping 定義が空です` };
  }
  const mapping = {};
  for (const k of keys) {
    const v = entry.mapping[k];
    if (typeof k !== "string" || typeof v !== "string" || !k || !v) {
      return { text, choices, records: [], error: `${qid}: relabel_item_symbols の記号ペアが不正です` };
    }
    mapping[k] = v;
  }
  const sortedKeys = [...keys].sort((a, b) => b.length - a.length);
  const parts = sortedKeys.map(k => (
    k.length === 1 && /^[A-Za-z]$/.test(k)
      ? `(?<![A-Za-z])${escapeRegexJs(k)}(?![A-Za-z])`
      : escapeRegexJs(k)
  ));
  const pat = new RegExp(parts.join("|"), "g");
  let count = 0;
  const sub = s => s.replace(pat, m => { count++; return mapping[m]; });
  const newText = sub(text);
  const newChoices = choices.map(ch => ({ label: ch.label, text: sub(ch.text) }));
  if (count === 0) {
    return { text, choices, records: [], error: `${qid}: relabel_item_symbols が指定されていますが置換対象が見つかりません` };
  }
  const rec = {
    original: keys.join("/"),
    normalized: keys.map(k => mapping[k]).join("/"),
    kind: "item_symbol_relabel",
    reason: typeof entry.reason === "string" ? entry.reason.trim() : "",
  };
  return { text: newText, choices: newChoices, records: [rec], error: null };
}

function splitQuestionBodyJs(body, stripExp) {
  const lines = (body || "").split("\n");
  let textLines = [];
  let choices = [];
  let inChoices = false;
  let hasImageChoices = false;
  for (const line of lines) {
    if (FIGURE_NOTE_RE.test(line.trim())) continue;
    const m = CHOICE_RE.exec(line);
    if (m) {
      inChoices = true;
      choices.push({ label: m[1].trim(), text: m[2].trim() });
    } else if (inChoices && choices.length && line.trim()) {
      if (!stripExp) choices[choices.length - 1].text += "\n" + line.trim();
    } else {
      if (!inChoices) textLines.push(line);
      else if (line.trim() && !stripExp) textLines.push(line);
    }
  }
  if (!choices.length) {
    const filtered = [];
    for (const line of textLines) {
      const stripped = line.trim();
      if (!choices.length && IMAGE_CHOICE_RE.test(stripped)) {
        const labels = stripped.split(/[\s　]+/);
        choices = labels.map(lbl => ({ label: lbl, text: "[図版選択肢]" }));
        hasImageChoices = true;
      } else {
        filtered.push(line);
      }
    }
    if (hasImageChoices) textLines = filtered;
  }
  const stemConv = convertInlineMarkupJs(textLines.join("\n").trim());
  const qText = stemConv.text;
  const convertedUnderlines = [...stemConv.convertedUnderlines];
  const convertedRubies = [...stemConv.convertedRubies];
  for (const ch of choices) {
    const chConv = convertInlineMarkupJs(ch.text);
    ch.text = chConv.text;
    if (chConv.convertedUnderlines.length) convertedUnderlines.push(...chConv.convertedUnderlines);
    if (chConv.convertedRubies.length) convertedRubies.push(...chConv.convertedRubies);
  }
  return { qText, choices, hasImageChoices, convertedUnderlines, convertedRubies };
}

function detectSymbolConflictsJs(qText, choices, nChoices) {
  const n = Number.isInteger(nChoices) && nChoices >= 2 && nChoices <= 10
    ? nChoices
    : (choices.length >= 2 && choices.length <= 10 ? choices.length : 4);
  const targetHw = new Set(ALL_LETTERS.slice(0, n).split(""));
  const combined = [qText, ...choices.map(c => c.text || "")].join("\n");
  const foundSymbols = [];
  const matches = [];
  const addSym = (rawSym, snippet) => {
    const norm = rawSym.normalize("NFKC");
    if (!targetHw.has(norm)) return;
    if (!foundSymbols.includes(rawSym)) foundSymbols.push(rawSym);
    const clean = (snippet || "").trim();
    if (clean && !matches.includes(clean) && matches.length < 8) matches.push(clean);
  };
  for (const m of combined.matchAll(BRACKET_SYMBOL_RE)) addSym(m[1], m[0]);
  for (const m of combined.matchAll(LINE_HEAD_FW_RE)) addSym(m[1], m[0]);
  const hwHeads = [];
  for (const m of combined.matchAll(LINE_HEAD_HW_RE)) {
    if (targetHw.has(m[1])) hwHeads.push([m[1], m[0]]);
  }
  if (new Set(hwHeads.map(x => x[0])).size >= 2) {
    for (const [sym, snip] of hwHeads) addSym(sym, snip);
  }
  for (const m of combined.matchAll(RANGE_SYMBOL_RE)) {
    const n1 = m[1].normalize("NFKC");
    const n2 = m[2].normalize("NFKC");
    if (targetHw.has(n1) && targetHw.has(n2) && n1 !== n2) {
      addSym(m[1], m[0]);
      addSym(m[2], m[0]);
    }
  }
  const fwStandalone = [];
  for (const m of combined.matchAll(STANDALONE_FW_RE)) {
    if (targetHw.has(m[1].normalize("NFKC"))) fwStandalone.push(m[1]);
  }
  if (new Set(fwStandalone).size >= 2) {
    for (const sym of fwStandalone) addSym(sym, sym);
  }
  foundSymbols.sort((a, b) => {
    const ia = ALL_LETTERS.indexOf(a.normalize("NFKC"));
    const ib = ALL_LETTERS.indexOf(b.normalize("NFKC"));
    return ia !== ib ? ia - ib : (a < b ? -1 : a > b ? 1 : 0);
  });
  const suggestedMapping = {};
  for (const sym of foundSymbols) {
    const idx = ALL_LETTERS.indexOf(sym.normalize("NFKC"));
    suggestedMapping[sym] = KANA_SUGGESTIONS[idx];
  }
  return {
    has_conflict: foundSymbols.length > 0,
    symbols: foundSymbols,
    matches,
    choice_letters: ALL_LETTERS.slice(0, n),
    suggested_mapping: suggestedMapping,
  };
}

function systemPromptJs(region, nChoices = 4) {
  if (nChoices === 4) {
    return (
      `以下は、${region}のご当地検定で出題された四択問題です。\n` +
      "回答する前に、問題文と選択肢を分析してください。どのように推論しても構いません。" +
      "ただし、最終回答は必ず <answer>A/B/C/D</answer> の形式で、タグ内に選択した記号1文字だけを出力してください。" +
      "回答タグと同じ行には、ほかの文字を含めないでください。"
    );
  }
  const letters = ALL_LETTERS.slice(0, nChoices);
  const slash = letters.split("").join("/");
  const kind = CHOICE_LABEL_JA[nChoices] || `${nChoices}択`;
  return (
    `以下は、${region}のご当地検定で出題された${kind}問題です。\n` +
    "回答する前に、問題文と選択肢を分析してください。どのように推論しても構いません。" +
    `ただし、最終回答は必ず <answer>${slash}</answer> の形式で、タグ内に選択した記号1文字だけを出力してください。` +
    "回答タグと同じ行には、ほかの文字を含めないでください。"
  );
}

function buildPromptPreviewJs(bookObj, unitObj, draftBody, draftNote, draftStatus, simulateRelabel = false) {
  const cfg = bookObj?.prompt_config || {};
  const region = cfg.region || "（地域名未設定）";
  const manifestMatched = !!cfg.manifest_matched;
  const manifestName = cfg.manifest_name || null;
  const stripExp = !!(cfg.strip_trailing_explanation ?? bookObj?.strip_trailing_explanation);
  const res = {
    applicable: unitObj?.kind === "question",
    question_id: null,
    exam_id: cfg.exam_id || bookObj?.book || "",
    region,
    manifest_matched: manifestMatched,
    manifest_name: manifestName,
    status_kind: "not_question",
    status_label: "設問以外",
    skip_reason: null,
    transforms: [],
    errors: [],
    warnings: [],
    symbol_conflict: { has_conflict: false, symbols: [], matches: [], choice_letters: "ABCD", suggested_mapping: {} },
    simulated_relabel: false,
    simulated_mapping: {},
    original_conflict: null,
    n_choices: 0,
    original_labels: {},
    system_prompt: null,
    user_prompt: null,
    messages: null,
  };
  if (!unitObj || unitObj.kind !== "question") return res;

  const cleanNote = (draftNote || "").trim() === "＿＿" ? "" : (draftNote || "").trim();
  const exclIds = Array.isArray(cfg.exclude_unit_ids) ? cfg.exclude_unit_ids : [];
  if (exclIds.includes(unitObj.id) || /非設問除外|\[exclude\]|設問外/.test(cleanNote)) {
    res.status_kind = "excluded";
    res.status_label = "非設問除外（対象外）";
    res.skip_reason = cleanNote || "非設問除外";
    return res;
  }
  const writtenIds = Array.isArray(cfg.written_unit_ids) ? cfg.written_unit_ids : [];
  if (writtenIds.includes(unitObj.id) || /\[type:written\]|(?:^|[／/\s　])(?:記述式|記述問題)(?:$|[：:\s　／/])/.test(cleanNote)) {
    res.status_kind = "written";
    res.status_label = "記述式（択一評価対象外）";
    res.skip_reason = cleanNote || "記述式";
    return res;
  }

  const { qnum } = extractQnumJs(unitObj.title || unitObj.id);
  const errors = [];
  const warnings = [];
  const qid = qnum !== null ? `q${String(qnum).padStart(3, "0")}` : "q000";
  if (qnum === null) errors.push(`${unitObj.id}: 問番号を抽出できません`);
  res.question_id = qid;

  const body = draftBody ?? unitObj.body ?? "";
  const figCount = body.split("\n").filter(ln => FIGURE_NOTE_RE.test(ln.trim())).length;
  const rawSplit = splitQuestionBodyJs(body, false);
  const sp = splitQuestionBodyJs(body, stripExp);
  const stripExpApplied = stripExp && (
    sp.qText !== rawSplit.qText ||
    JSON.stringify(sp.choices) !== JSON.stringify(rawSplit.choices)
  );
  let qText = sp.qText;
  let choices = sp.choices;
  const hasImageChoices = sp.hasImageChoices;
  const convertedUnderlines = sp.convertedUnderlines || [];
  const convertedRubies = sp.convertedRubies || [];

  const sc = stripTrailingScoreJs(qText);
  qText = sc.text;
  const nr = normalizeChoiceSymbolRefsJs(qText, choices);
  qText = nr.text;
  const rl = relabelItemSymbolsJs(qText, choices, qid, cfg);
  qText = rl.text;
  choices = rl.choices;
  if (rl.error) errors.push(rl.error);

  let conflict = detectSymbolConflictsJs(qText, choices, choices.length || expectedChoicesOf(bookObj) || 4);
  let simRecords = [];
  if (simulateRelabel && conflict.has_conflict && Object.keys(conflict.suggested_mapping).length > 0) {
    const simMap = { ...conflict.suggested_mapping };
    const simCfg = { relabel_item_symbols: { [qid]: { mapping: simMap, reason: "仮置換プレビュー" } } };
    const simRl = relabelItemSymbolsJs(qText, choices, qid, simCfg);
    if (!simRl.error) {
      res.original_conflict = conflict;
      res.simulated_relabel = true;
      res.simulated_mapping = simMap;
      qText = simRl.text;
      choices = simRl.choices;
      simRecords = simRl.records;
      conflict = detectSymbolConflictsJs(qText, choices, choices.length || expectedChoicesOf(bookObj) || 4);
    }
  }

  const transforms = [];
  for (const rec of rl.records) {
    transforms.push({ kind: "relabel", label: "項目記号置換", detail: `${rec.original} → ${rec.normalized}`, reason: rec.reason || "" });
  }
  for (const rec of simRecords) {
    transforms.push({ kind: "relabel_sim", label: "項目記号の仮置換（プレビューのみ）", detail: `${rec.original} → ${rec.normalized}`, reason: "" });
  }
  for (const rec of nr.records) {
    transforms.push({
      kind: "choice_ref",
      label: rec.kind === "answer_format_instruction" ? "解答形式指定の中立化" : "選択肢範囲の中立化",
      detail: rec.normalized ? `「${rec.original}」→「${rec.normalized}」` : `「${rec.original}」を除去`,
    });
  }
  if (convertedUnderlines.length > 0) {
    transforms.push({
      kind: "underline",
      label: "下線記法を <u> タグへ変換",
      detail: convertedUnderlines.map(s => `【${s}】→<u>${s}</u>`).join(" / "),
    });
  }
  if (convertedRubies.length > 0) {
    transforms.push({
      kind: "ruby",
      label: "ルビ記法を <ruby> タグへ変換",
      detail: convertedRubies.map(([p, r]) => `｜${p}《${r}》→<ruby>${p}<rt>${r}</rt></ruby>`).join(" / "),
    });
  }
  if (sc.stripped) {
    transforms.push({ kind: "score", label: "配点表記を自動除去", detail: sc.stripped });
  }
  if (figCount > 0) {
    transforms.push({ kind: "figure_note", label: "図版注記行を自動除去", detail: `${figCount}行` });
  }
  if (stripExpApplied) {
    transforms.push({ kind: "strip_explanation", label: "後続解説行を自動除去", detail: "strip_trailing_explanation" });
  }

  const reqSpec = cfg.media_required_questions;
  const optSpec = cfg.media_optional_questions;
  const ctxSpec = cfg.context_dependent_questions;
  let mediaDecision = null;
  if ((Array.isArray(reqSpec) && reqSpec.includes(qid)) || (reqSpec && typeof reqSpec === "object" && Object.hasOwn(reqSpec, qid))) {
    mediaDecision = "required";
  } else if (Array.isArray(optSpec) && optSpec.includes(qid)) {
    mediaDecision = "optional";
  } else if (/図版必須|\[media:required\]|テキスト単独不可/.test(cleanNote)) {
    mediaDecision = "required";
  } else if (/図版不要|\[media:optional\]|テキスト単独可/.test(cleanNote)) {
    mediaDecision = "optional";
  }
  const hasContextDep = (
    (Array.isArray(ctxSpec) && ctxSpec.includes(qid)) ||
    (ctxSpec && typeof ctxSpec === "object" && Object.hasOwn(ctxSpec, qid)) ||
    /前問参照|\[context:required\]|前問依存/.test(cleanNote)
  );

  if (hasImageChoices) warnings.push("図版選択肢のためテキスト単独出題から自動除外されます");
  else if (body.includes("〔図版") && mediaDecision !== "required" && mediaDecision !== "optional") {
    warnings.push("図版注記あり（図版必須／図版不要の判定が必要）");
  }
  if (choices.some(c => c.text.includes("解説") || c.text.includes("正解") || c.text.includes("\n"))) {
    warnings.push("選択肢に改行・解説・正解混入の疑いがあります");
  }
  if (!qText) errors.push("問題文が空です");
  if (choices.length < 2 || choices.length > 10) errors.push(`選択肢が2〜10択の範囲外です (${choices.length}件)`);

  const seenLbl = new Set();
  for (const ch of choices) {
    if (!ch.label || !ch.text) errors.push("空の選択肢または記号があります");
    else if (seenLbl.has(ch.label)) errors.push(`選択肢記号が重複しています (${ch.label})`);
    seenLbl.add(ch.label);
  }

  res.symbol_conflict = conflict;
  res.transforms = transforms;
  res.n_choices = choices.length;
  res.warnings = warnings;
  res.errors = errors;

  if (qText && choices.length >= 2 && choices.length <= 10) {
    const letters = ALL_LETTERS.slice(0, choices.length);
    const lines = [qText];
    const labels = {};
    for (let i = 0; i < choices.length; i++) {
      const l = letters[i];
      labels[l] = choices[i].label;
      lines.push(`${l}. ${choices[i].text}`);
    }
    const sysP = systemPromptJs(region, choices.length);
    const usrP = [...lines, "Answer:"].join("\n");
    res.original_labels = labels;
    res.system_prompt = sysP;
    res.user_prompt = usrP;
    res.messages = [
      { role: "system", content: sysP },
      { role: "user", content: usrP },
    ];
  }

  if (errors.length) {
    res.status_kind = "error";
    res.status_label = `エラー (${errors.length}件)`;
  } else if (hasImageChoices) {
    res.status_kind = "skipped";
    res.skip_reason = "image_choices";
    res.status_label = "単独評価スキップ（図版選択肢）";
  } else if (mediaDecision === "required") {
    res.status_kind = "skipped";
    res.skip_reason = "media_required";
    res.status_label = "単独評価スキップ（図版必須）";
  } else if (hasContextDep) {
    res.status_kind = "skipped";
    res.skip_reason = "context_dependent";
    res.status_label = "単独評価スキップ（前問参照）";
  } else {
    res.status_kind = "evaluable";
    res.status_label = `出題対象 (${choices.length}択)`;
  }
  return res;
}

function renderMobilePromptPreview(res) {
  const box = $("prompt-preview");
  box.replaceChildren();
  const makeBadge = (txt, cls) => {
    const sp = document.createElement("span");
    sp.className = "pp-badge " + cls;
    sp.textContent = txt;
    return sp;
  };

  const head = document.createElement("div");
  head.className = "pp-head";
  const stCls = res.status_kind === "evaluable"
    ? "is-ok"
    : res.status_kind === "skipped" || res.status_kind === "written"
      ? "is-skip"
      : res.status_kind === "excluded" || res.status_kind === "not_question"
        ? "is-excl"
        : "is-err";
  head.append(makeBadge(res.status_label, stCls));
  if (res.question_id) head.append(makeBadge(res.question_id, "is-muted"));
  if (res.manifest_matched && res.manifest_name) {
    head.append(makeBadge(res.manifest_name, "is-muted"));
  } else if (res.applicable) {
    head.append(makeBadge("マニフェスト未同梱（仮メタ）", "is-warn"));
  }
  if (res.user_prompt) {
    const cpBtn = document.createElement("button");
    cpBtn.type = "button";
    cpBtn.className = "mini-btn";
    cpBtn.style.marginLeft = "auto";
    cpBtn.textContent = "コピー";
    cpBtn.onclick = async () => {
      try {
        await writeClipboard(res.user_prompt);
        showToast("出題本文をコピーしました");
      } catch {
        showToast("コピーに失敗しました", true);
      }
    };
    head.append(cpBtn);
  }
  box.append(head);

  if (res.status_kind === "excluded") {
    const b = document.createElement("div");
    b.className = "pp-box";
    b.textContent = `非設問除外（理由: ${res.skip_reason || "非設問除外"}）のためデータセット対象外です。`;
    box.append(b);
    return;
  }

  if (res.status_kind === "written") {
    const b = document.createElement("div");
    b.className = "pp-box";
    b.textContent = `記述式（理由: ${res.skip_reason || "記述式"}）のため現行の択一本評価からは除外されます（原文は転記原稿に照合済みで保持）。`;
    box.append(b);
    return;
  }

  if (res.errors.length) {
    const eb = document.createElement("div");
    eb.className = "pp-box is-error";
    const t = document.createElement("div");
    t.className = "pp-box-title";
    t.textContent = "❌ 変換・検証エラー";
    const ul = document.createElement("ul");
    ul.className = "pp-list";
    for (const e of res.errors) {
      const li = document.createElement("li");
      li.textContent = e;
      ul.append(li);
    }
    eb.append(t, ul);
    box.append(eb);
  }

  const hasRelabelMemo = $("note").value.includes("記号置換要");
  const makeRelabelMemoBtn = () => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini-btn";
    btn.textContent = hasRelabelMemo ? "✓ 記号置換要メモ済" : "＋「記号置換要」をメモ";
    btn.disabled = hasRelabelMemo;
    btn.onclick = () => appendTemplateSilent("記号置換要");
    return btn;
  };

  if (res.simulated_relabel) {
    const sb = document.createElement("div");
    sb.className = "pp-box is-transform";
    const pairs = Object.entries(res.simulated_mapping || {}).map(([k, v]) => `${k}→${v}`).join(" / ");
    const t = document.createElement("div");
    t.className = "pp-box-title";
    t.textContent = `✨ ア/イ仮置換プレビュー中（原稿未変更）：${pairs}`;
    const act = document.createElement("div");
    act.className = "pp-actions";
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "mini-btn";
    backBtn.textContent = "元の表示へ戻す";
    backBtn.onclick = () => {
      state.simulateRelabel = false;
      renderLiveMeta();
    };
    act.append(backBtn, makeRelabelMemoBtn());
    sb.append(t, act);
    box.append(sb);
  }

  if (res.symbol_conflict?.has_conflict) {
    const cf = res.symbol_conflict;
    const cb = document.createElement("div");
    cb.className = "pp-box is-conflict";
    const t = document.createElement("div");
    t.className = "pp-box-title";
    t.textContent = `⚠ 記号衝突アラート：${cf.symbols.join(" / ")} が残存（選択肢 ${cf.choice_letters} と衝突注意）`;
    cb.append(t);
    if (cf.matches.length) {
      const d = document.createElement("div");
      d.textContent = `検出例: ${cf.matches.join(" , ")}`;
      cb.append(d);
    }
    const act = document.createElement("div");
    act.className = "pp-actions";
    if (cf.suggested_mapping && Object.keys(cf.suggested_mapping).length) {
      const simBtn = document.createElement("button");
      simBtn.type = "button";
      simBtn.className = "mini-btn accent";
      simBtn.textContent = "ア/イ仮置換で確認";
      simBtn.onclick = () => {
        state.simulateRelabel = true;
        renderLiveMeta();
      };
      act.append(simBtn);
    }
    act.append(makeRelabelMemoBtn());
    cb.append(act);
    box.append(cb);
  }

  if (res.transforms.length) {
    const tb = document.createElement("div");
    tb.className = "pp-box is-transform";
    const t = document.createElement("div");
    t.className = "pp-box-title";
    t.textContent = `✓ 自動変換（${res.transforms.length}件）`;
    const ul = document.createElement("ul");
    ul.className = "pp-list";
    for (const tr of res.transforms) {
      const li = document.createElement("li");
      li.textContent = `${tr.label}：${tr.detail}`;
      ul.append(li);
    }
    tb.append(t, ul);
    box.append(tb);
  }

  if (res.warnings.length) {
    const wb = document.createElement("div");
    wb.className = "pp-box is-conflict";
    const ul = document.createElement("ul");
    ul.className = "pp-list";
    for (const w of res.warnings) {
      const li = document.createElement("li");
      li.textContent = "⚠ " + w;
      ul.append(li);
    }
    wb.append(ul);
    box.append(wb);
  }

  if (res.user_prompt) {
    const card = document.createElement("div");
    card.className = "pp-user-card";
    const uh = document.createElement("div");
    uh.className = "pp-user-head";
    uh.textContent = res.status_kind === "skipped"
      ? "user メッセージ（参考：単独評価スキップ対象）"
      : "user メッセージ（本番 LLM 入力）";
    const pre = document.createElement("pre");
    pre.className = "pp-user-pre";
    pre.textContent = res.user_prompt;
    card.append(uh, pre);
    const keys = Object.keys(res.original_labels || {});
    if (keys.length) {
      const mapRow = document.createElement("div");
      mapRow.className = "pp-label-map";
      for (const k of keys) {
        const chip = document.createElement("span");
        chip.className = "pp-label-chip";
        chip.textContent = `${k} ← ${res.original_labels[k]}`;
        mapRow.append(chip);
      }
      card.append(mapRow);
    }
    box.append(card);
  }

  if (res.system_prompt) {
    const det = document.createElement("details");
    det.className = "pp-details";
    const sum = document.createElement("summary");
    sum.textContent = `system プロンプト（${res.region} / ${res.n_choices}択）`;
    const pre = document.createElement("pre");
    pre.textContent = res.system_prompt;
    det.append(sum, pre);
    box.append(det);
  }
}

function validateBeforeSave(body, note, status, kind) {
  if (!body.trim() || body !== body.replace(/^\n+|\n+$/g, "")) {
    throw new Error("本文が空か、先頭・末尾に空行があります。");
  }
  if (body.includes("\r") || note.includes("\r") || note.includes("\n")) {
    throw new Error("本文・メモに不正な改行が含まれています。");
  }
  if (note === "＿＿") {
    throw new Error("メモに「＿＿」単独は指定できません。");
  }
  if (/^(?:#{1,3} |<!--|> (?:原典照合|メモ))/m.test(body)) {
    throw new Error("見出し・目印・確認記録は本文に含められません。");
  }
  const allowedTags = new Set(["<u>", "</u>", "<ruby>", "</ruby>", "<rt>", "</rt>", "<sup>", "</sup>", "<sub>", "</sub>"]);
  for (const mTag of body.matchAll(/<\/?(?:u|ruby|rt|rp|sup|sub)(?:\s[^>\n]*)?>/gi)) {
    if (!allowedTags.has(mTag[0])) {
      throw new Error("インライン記法タグ（<ruby>親<rt>よみ</rt></ruby> / <u> / <sup> / <sub>）の書式を確認してください（大文字・属性・<rp>は不可）。");
    }
  }
  const plain = body
    .replace(/\\[\\｜《》【】]/g, "字")
    .replace(/<ruby>(?:(?!<\/?(?:u|ruby|rt|rp|sup|sub)>)[^\n])+<rt>(?:(?!<\/?(?:u|ruby|rt|rp|sup|sub)>)[^\n])+<\/rt><\/ruby>/g, "字")
    .replace(/｜(?:(?!<\/?(?:u|ruby|rt|rp|sup|sub)>)[^｜《》【】\n])+《(?:(?!<\/?(?:u|ruby|rt|rp|sup|sub)>)[^｜《》【】\n])+》/g, "字")
    .replace(/<sup>(?:(?!<\/?(?:u|ruby|rt|rp|sup|sub)>)[^\n])+<\/sup>/g, "字")
    .replace(/<sub>(?:(?!<\/?(?:u|ruby|rt|rp|sup|sub)>)[^\n])+<\/sub>/g, "字")
    .replace(/【(?:(?!<\/?(?:u|ruby|rt|rp|sup|sub)>)[^【】\n])+】/g, "字")
    .replace(/<u>(?:(?!<\/?(?:u|ruby|rt|rp|sup|sub)>)[^\n])+<\/u>/g, "字");
  if (/[｜《》【】]|<\/?(?:u|ruby|rt|rp|sup|sub)>/.test(plain)) {
    throw new Error("ルビ・下線・上付き・下付きの記法（<ruby>親<rt>よみ</rt></ruby> / <u> / <sup> / <sub> / 旧｜《》・【】）に過不足があります。記号自体は直前に \\ を付けます。");
  }
  if (kind === "key") {
    const lines = body.split("\n");
    const cells = lines.map(l => l.slice(1, -1).split("|"));
    if (
      lines.length < 3 ||
      cells[0].length < 2 ||
      lines.some(l => !/^\|.+\|$/.test(l)) ||
      cells.some(r => r.length !== cells[0].length) ||
      cells[1].some(v => !/^:?-{3,}:?$/.test(v.trim()))
    ) {
      throw new Error("解答表の行・列数・区切り行（|---|---|）を確認してください。");
    }
  }
  if ((status === "保留" || status === "修正要") && !note.trim()) {
    throw new Error("保留・修正要にはメモ欄へ理由を入力してください。");
  }
}

// ---------------- 折り返し結合 ----------------
const UNWRAP_ITEM_HEAD_RE = /^(?:[Ａ-ＺA-Z][　 \s.．・:：）)]|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ][　 \s.．・:：）)]|[アイウエオカキクケコ][.．・:：）)]|[（(][0-9０-９ア-ンa-zA-Zａ-ｚＡ-Ｚ][）)]|[①-⑳]|[0-9０-９]{1,2}(?:[　 \s]+[ぁ-んァ-ヶ一-龥「『（(A-Za-zＡ-Ｚ]|[．.・:：]))/;
const UNWRAP_SENTENCE_END_RE = /[。．？！?!：:]$/;
function joinLinePair(prev, next) {
  return /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(next)
    ? prev + " " + next
    : prev + next;
}
function isStructuralLine(line) {
  if (/^　/.test(line)) return true;
  const s = line.trim();
  if (!s) return true;
  if (CHOICE_RE.test(line)) return true;
  if (/^\|/.test(s) || /^〔/.test(s)) return true;
  if (/^[-*+・●◆■□▶▷※]/.test(s)) return true;
  if (IMAGE_CHOICE_RE.test(s)) return true;
  if (/^(?:正解|解説|解答|【|《|＜)/.test(s)) return true;
  if (UNWRAP_ITEM_HEAD_RE.test(s)) return true;
  return false;
}
function unwrapLines(body, stripExp) {
  const out = [];
  let inChoices = false;
  let lastWasChoice = false;
  let joinedAny = false;
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line.trim()) {
      out.push("");
      lastWasChoice = false;
      continue;
    }
    if (CHOICE_RE.test(line)) {
      inChoices = true;
      lastWasChoice = true;
      out.push(line);
      continue;
    }
    if (inChoices) {
      if (!stripExp && lastWasChoice && out.length && !isStructuralLine(line) && !UNWRAP_SENTENCE_END_RE.test(out[out.length - 1])) {
        out[out.length - 1] = joinLinePair(out[out.length - 1], line.trim());
        joinedAny = true;
      } else {
        out.push(line);
        lastWasChoice = false;
      }
      continue;
    }
    if (out.length && out[out.length - 1] !== "" && !UNWRAP_SENTENCE_END_RE.test(out[out.length - 1]) && !isStructuralLine(line) && !isStructuralLine(out[out.length - 1])) {
      out[out.length - 1] = joinLinePair(out[out.length - 1], line.trim());
      joinedAny = true;
    } else {
      out.push(line);
    }
  }
  return joinedAny ? out.join("\n") : body;
}

// ---------------- プレビュー描画・第二の目・TTS・視覚補助 ----------------
function activeDiffInfoOf(unitObj, rawText) {
  const auditBase = unitObj ? (unitObj.base_body ?? unitObj.body) : null;
  if (!unitObj || rawText !== auditBase) return null;
  const diffs = unitObj.audit?.ocr_diffs || [];
  const spans = [];
  const inserts = [];
  for (const d of diffs) {
    if (d.severity !== "high") continue;
    if (typeof d.body_start !== "number" || typeof d.body_end !== "number") continue;
    if (d.kind === "insert" || d.body_start === d.body_end) {
      inserts.push({ pos: d.body_start, ocr: d.ocr || "" });
    } else if (d.body_end > d.body_start) {
      spans.push({ start: d.body_start, end: d.body_end, ocr: d.ocr || "", kind: d.kind });
    }
  }
  if (!spans.length && !inserts.length) return null;
  return { spans, inserts, usedInserts: new Set() };
}

function makeInsBadge(ocrText) {
  const sp = document.createElement("span");
  sp.className = "hl-ins";
  sp.textContent = `+${ocrText}`;
  return sp;
}

function appendStyledText(node, text, baseOffset, diffInfo) {
  if (!text) return;
  const segStart = typeof baseOffset === "number" ? baseOffset : -1;
  const segEnd = segStart >= 0 ? segStart + text.length : -1;

  const localSpans = [];
  const localIns = [];
  if (diffInfo && segStart >= 0) {
    for (const sp of diffInfo.spans) {
      if (sp.end <= segStart || sp.start >= segEnd) continue;
      localSpans.push([
        Math.max(0, sp.start - segStart),
        Math.min(text.length, sp.end - segStart),
        "hl-diff",
      ]);
    }
    diffInfo.inserts.forEach((ins, idx) => {
      if (diffInfo.usedInserts.has(idx)) return;
      if (ins.pos >= segStart && ins.pos <= segEnd) {
        diffInfo.usedInserts.add(idx);
        localIns.push({ at: ins.pos - segStart, ocr: ins.ocr });
      }
    });
  }

  if (!state.hlMode && !localSpans.length && !localIns.length) {
    node.append(text);
    return;
  }

  const tokens = [...localSpans];
  if (state.hlMode) {
    for (const m of text.matchAll(HIGHLIGHT_RE)) {
      const cls = m[1] ? "hl-neg" : m[2] ? "hl-num" : m[3] ? "hl-brk" : "hl-ws";
      tokens.push([m.index, m.index + m[0].length, cls]);
    }
  }
  tokens.sort((a, b) => a[0] - b[0] || (a[2] === "hl-diff" ? -1 : 1));
  localIns.sort((a, b) => a.at - b.at);

  const emitPlainWithIns = (from, to) => {
    let cur = from;
    for (const ins of localIns) {
      if (ins.at < cur || ins.at > to) continue;
      if (ins.at > cur) node.append(text.slice(cur, ins.at));
      node.append(makeInsBadge(ins.ocr));
      cur = ins.at;
    }
    if (cur < to) node.append(text.slice(cur, to));
  };

  let pos = 0;
  for (const [start, end, cls] of tokens) {
    if (start < pos) continue;
    if (start > pos) emitPlainWithIns(pos, start);
    for (const ins of localIns) {
      if (ins.at === start && start === pos) {
        node.append(makeInsBadge(ins.ocr));
        ins.at = -1;
      }
    }
    const span = document.createElement("span");
    span.className = cls;
    span.textContent = cls === "hl-ws" ? "␣" : text.slice(start, end);
    node.append(span);
    pos = end;
  }
  emitPlainWithIns(pos, text.length);
  for (const ins of localIns) {
    if (ins.at === text.length && pos === text.length) {
      node.append(makeInsBadge(ins.ocr));
      ins.at = -1;
    }
  }
}

function inline(node, text, baseOffset = -1, diffInfo = null) {
  const parts = /\\([\\｜《》【】])|｜([^｜《》【】\n]+)《([^｜《》【】\n]+)》|<ruby>((?:(?!<\/?(?:ruby|rt)\b)[^\n])+)<rt>((?:(?!<\/?(?:ruby|rt)\b)[^\n])*)<\/rt><\/ruby>|<sup>((?:(?!<\/?sup\b)[^\n])+)<\/sup>|<sub>((?:(?!<\/?sub\b)[^\n])+)<\/sub>|【((?:\\.|[^【】\n])+)】|<u>((?:(?!<\/?u\b)[^\n])+)<\/u>/gu;
  let offset = 0;
  let prevWasRuby = false;
  let rubyParity = 0;
  const hasOff = typeof baseOffset === "number" && baseOffset >= 0;
  for (const m of text.matchAll(parts)) {
    const gap = text.slice(offset, m.index);
    if (gap) {
      appendStyledText(node, gap, hasOff ? baseOffset + offset : -1, diffInfo);
      prevWasRuby = false;
      rubyParity = 0;
    }
    if (m[1]) {
      appendStyledText(node, m[1], hasOff ? baseOffset + m.index : -1, diffInfo);
      prevWasRuby = false;
      rubyParity = 0;
    } else if (m[2] !== undefined || m[4] !== undefined) {
      const isLegacy = m[2] !== undefined;
      const baseText = isLegacy ? m[2] : m[4];
      const rtText = isLegacy ? m[3] : m[5];
      const innerShift = isLegacy ? 1 : 6;
      const isAdj = prevWasRuby;
      rubyParity = isAdj ? (1 - rubyParity) : 0;
      const ruby = document.createElement("ruby");
      const rt = document.createElement("rt");
      ruby.className = "ruby-pair " + (rubyParity === 0 ? "ruby-a" : "ruby-b") + (isAdj ? " ruby-adj" : "");
      rt.textContent = rtText;
      appendStyledText(ruby, baseText, hasOff ? baseOffset + m.index + innerShift : -1, diffInfo);
      ruby.append(rt);
      node.append(ruby);
      prevWasRuby = true;
    } else if (m[6] !== undefined) {
      const sup = document.createElement("sup");
      inline(sup, m[6], hasOff ? baseOffset + m.index + 5 : -1, diffInfo);
      node.append(sup);
      prevWasRuby = false;
      rubyParity = 0;
    } else if (m[7] !== undefined) {
      const sub = document.createElement("sub");
      inline(sub, m[7], hasOff ? baseOffset + m.index + 5 : -1, diffInfo);
      node.append(sub);
      prevWasRuby = false;
      rubyParity = 0;
    } else if (m[8] !== undefined) {
      const u = document.createElement("u");
      inline(u, m[8], hasOff ? baseOffset + m.index + 1 : -1, diffInfo);
      node.append(u);
      prevWasRuby = false;
      rubyParity = 0;
    } else {
      const u = document.createElement("u");
      inline(u, m[9], hasOff ? baseOffset + m.index + 3 : -1, diffInfo);
      node.append(u);
      prevWasRuby = false;
      rubyParity = 0;
    }
    offset = m.index + m[0].length;
  }
  appendStyledText(node, text.slice(offset), hasOff ? baseOffset + offset : -1, diffInfo);
}

function renderAuditBox(unitObj) {
  const box = $("audit-box");
  box.replaceChildren();
  const au = unitObj?.audit;
  if (!au || (!au.badges?.length && !au.findings?.length)) {
    box.hidden = true;
    return;
  }
  box.className = "audit-box" + (au.level && au.level !== "none" ? " level-" + au.level : "");
  const row = document.createElement("div");
  row.className = "audit-badges";
  for (const b of (au.badges || [])) {
    const sp = document.createElement("span");
    sp.className = "audit-pill is-" + (b.level || "muted");
    sp.textContent = (b.level === "ok" ? "✓ " : b.level === "warn" ? "⚠ " : "") + b.label;
    row.append(sp);
  }
  if (au.has_ocr && typeof au.ocr_cer === "number") {
    const sc = document.createElement("span");
    sc.style.marginLeft = "auto";
    sc.style.fontSize = "11px";
    sc.style.color = "var(--muted)";
    sc.textContent = `一致 ${((1 - Math.min(1, au.ocr_cer)) * 100).toFixed(1)}%`;
    row.append(sc);
  }
  box.append(row);

  const editedBody = !!unitObj.body_edited;
  const notable = (au.findings || []).filter(f => (!editedBody || f.layer === 1) && (f.code !== "ocr_diff" || !au.ocr_diffs?.length));
  if (editedBody) {
    const noteDiv = document.createElement("div");
    noteDiv.className = "sub-info";
    noteDiv.textContent = "※ 本文を編集済みのため、第二の目の再照合はPC取り込み時に自動更新されます。";
    box.append(noteDiv);
  }
  if (notable.length) {
    const ul = document.createElement("ul");
    ul.className = "audit-findings";
    for (const f of notable) {
      const li = document.createElement("li");
      li.textContent = `${f.label}：${f.detail}`;
      ul.append(li);
    }
    box.append(ul);
  }

  const diffs = editedBody ? [] : (au.ocr_diffs || []).slice(0, 8);
  if (diffs.length) {
    const list = document.createElement("div");
    list.className = "audit-diffs";
    for (const d of diffs) {
      const item = document.createElement("div");
      item.className = "audit-diff-item" + (d.severity === "low" ? " is-low" : "");
      const tag = document.createElement("span");
      if (d.kind === "insert") {
        tag.className = "audit-diff-tag is-ins";
        tag.textContent = "欠落疑い";
        item.append(tag, `${d.before} ⟪OCR: ${d.ocr}⟫ ${d.after}`);
      } else if (d.kind === "replace") {
        tag.className = "audit-diff-tag is-rep";
        tag.textContent = "不一致";
        item.append(tag, `${d.before} [MD:${d.md} ↔ OCR:${d.ocr}] ${d.after}`);
      } else {
        tag.className = "audit-diff-tag is-del";
        tag.textContent = "余剰疑い";
        item.append(tag, `${d.before} [MDのみ:${d.md}] ${d.after}`);
      }
      list.append(item);
    }
    box.append(list);
  }

  if (au.has_ocr && au.ocr_text) {
    const det = document.createElement("details");
    det.className = "audit-ocr-details";
    const sum = document.createElement("summary");
    sum.textContent = `第二の目（${au.ocr_engine || "OCR"}）の読み取り全文`;
    const pre = document.createElement("pre");
    pre.textContent = au.ocr_text;
    det.append(sum, pre);
    box.append(det);
  }
  box.hidden = false;
}

function stopTTS() {
  ttsSeq++;
  ttsActive = false;
  try { window.speechSynthesis?.cancel(); } catch {}
  document.querySelectorAll(".tts-speaking").forEach(el => el.classList.remove("tts-speaking"));
  const btn = $("tts-btn");
  if (btn) {
    btn.setAttribute("aria-pressed", "false");
    btn.textContent = "🔊";
  }
}

function extractSpeechText(node) {
  if (!node) return "";
  if (node.nodeType === 3) return node.nodeValue || "";
  if (node.nodeType !== 1) return "";
  const tag = (node.tagName || "").toUpperCase();
  if (tag === "RUBY") {
    const rt = node.querySelector ? node.querySelector("rt") : null;
    const rtText = rt ? (rt.textContent || "").trim() : "";
    if (rtText) return rtText;
    let base = "";
    for (const child of (node.childNodes || [])) {
      if (child.nodeType === 1 && (child.tagName || "").toUpperCase() === "RT") continue;
      base += extractSpeechText(child);
    }
    return base;
  }
  let out = "";
  for (const child of (node.childNodes || [])) out += extractSpeechText(child);
  return out;
}

function cleanForSpeech(raw) {
  return raw
    .replace(/<ruby>((?:(?!<\/?(?:ruby|rt)\b)[^\n])*)<rt>((?:(?!<\/?(?:ruby|rt)\b)[^\n])*)<\/rt><\/ruby>/g, (_, base, rt) => (rt.trim() ? rt : base))
    .replace(/｜([^｜《》\n]+)《([^｜《》\n]*)》/g, (_, base, rt) => (rt.trim() ? rt : base))
    .replace(/\\([\\｜《》【】])/g, "$1")
    .replace(/<\/?(?:u|ruby|rt|rp|sup|sub)>/gi, "")
    .replace(/[【】]/g, "")
    .replace(/^〔図版[^〕]*〕$/gm, "")
    .trim();
}

function toggleTTS() {
  if (ttsActive) {
    stopTTS();
    return;
  }
  if (!("speechSynthesis" in window)) {
    showToast("この端末では音声読み上げに対応していません", true);
    return;
  }
  const nodes = [...$("preview").querySelectorAll("[data-speak-idx]")];
  const queue = nodes.map(el => {
    if (el.dataset.speakText) return { el, text: el.dataset.speakText };
    const lbl = el.querySelector(".choice-label")?.textContent?.trim();
    const txt = lbl
      ? `${lbl}、${cleanForSpeech(extractSpeechText(el.querySelector(".choice-body")))}`
      : cleanForSpeech(extractSpeechText(el));
    return { el, text: txt };
  }).filter(item => item.text);
  if (!queue.length) return;

  stopTTS();
  const seq = ++ttsSeq;
  ttsActive = true;
  $("tts-btn").setAttribute("aria-pressed", "true");
  $("tts-btn").textContent = "⏹";

  const speakNext = idx => {
    if (seq !== ttsSeq || !ttsActive || idx >= queue.length) {
      if (seq === ttsSeq) stopTTS();
      return;
    }
    const item = queue[idx];
    document.querySelectorAll(".tts-speaking").forEach(el => el.classList.remove("tts-speaking"));
    item.el.classList.add("tts-speaking");
    item.el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const utt = new SpeechSynthesisUtterance(item.text);
    utt.lang = "ja-JP";
    utt.rate = state.ttsRate;
    utt.onend = () => speakNext(idx + 1);
    utt.onerror = () => { if (seq === ttsSeq) stopTTS(); };
    window.speechSynthesis.speak(utt);
  };
  speakNext(0);
}

function applyVisualAids() {
  $("hl-btn").setAttribute("aria-pressed", String(state.hlMode));
  $("preview").classList.toggle("hl-active", state.hlMode);
  $("ruler-btn").setAttribute("aria-pressed", String(state.rulerMode));
  $("pdf-ruler").hidden = !state.rulerMode;
  $("pdf-ruler").style.top = state.rulerPct + "%";
  $("tts-rate").textContent = state.ttsRate + "x";
}

function setupPdfRuler() {
  const ruler = $("pdf-ruler");
  const wrap = ruler.parentElement;
  let dragging = false;
  const moveToY = clientY => {
    const rect = wrap.getBoundingClientRect();
    if (!rect.height) return;
    state.rulerPct = Math.max(4, Math.min(92, Math.round(((clientY - rect.top) / rect.height) * 100)));
    ruler.style.top = state.rulerPct + "%";
  };
  ruler.addEventListener("pointerdown", e => {
    dragging = true;
    ruler.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  ruler.addEventListener("pointermove", e => {
    if (dragging) moveToY(e.clientY);
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    saveMeta();
  };
  ruler.addEventListener("pointerup", end);
  ruler.addEventListener("pointercancel", end);
}

function sortAnswerRows(rows) {
  return (rows || [])
    .map((r, idx) => ({ r, idx }))
    .sort((a, b) => (Number(a.r.qnum) - Number(b.r.qnum)) || (a.idx - b.idx))
    .map(x => x.r);
}

function parseAnswersLive(text, u) {
  if (u && !u.body_edited && text === u.body && u.parsed_answers && u.parsed_answers.count > 0) return u.parsed_answers;
  if (!u) return null;
  const head200 = text.slice(0, 200);
  const isCand = u.kind === "key" || u.source === "key" ||
    (u.kind === "context" && head200.includes("解答") && (head200.includes("問題") || head200.includes("設問")));
  if (!isCand) return null;
  const rows = [];
  const seen = new Set();
  const manualQnums = new Set();
  const dups = new Set();
  const add = (qn, raw, snippet, fromManual = false) => {
    const val = raw.trim();
    const snip = snippet.slice(0, 48);
    if (!fromManual && manualQnums.has(qn)) return;
    if (fromManual) {
      if (seen.has(qn) && !manualQnums.has(qn)) {
        const idx = rows.findIndex(r => r.qnum === qn);
        if (idx >= 0) {
          rows[idx] = { qnum: qn, raw: val, snippet: snip };
          manualQnums.add(qn);
          return;
        }
      }
      if (manualQnums.has(qn)) dups.add(qn);
      manualQnums.add(qn);
    } else if (seen.has(qn)) {
      dups.add(qn);
    }
    seen.add(qn);
    rows.push({ qnum: qn, raw: val, snippet: snip });
  };
  if (u.kind === "key") {
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    for (const ln of lines.slice(2)) {
      if (!ln.startsWith("|") || !ln.endsWith("|")) continue;
      const cols = ln.slice(1, -1).split("|").map(c => c.trim());
      for (let ci = 0; ci < cols.length - 1; ci += 2) {
        const m = cols[ci].normalize("NFKC").match(/([0-9]+)/);
        if (m && cols[ci + 1]) add(Number(m[1]), cols[ci + 1], `${cols[ci]} | ${cols[ci + 1]}`);
      }
    }
  } else {
    const has1Col = /問題[ 　]解答|設問[ 　]解答/.test(text);
    const qnumTokRe = /^(?:[（(]\s*([0-9０-９]+)\s*[）)]|問\s*([0-9０-９]+))$/;
    const ansTokRe = /^(?:10|１０|[1-9１-９①-⑩ア-コA-Ja-jＡ-Ｊａ-ｊ])$/;
    const parseQnumRow = line => {
      const compacted = line.replace(/([（(])\s*([0-9０-９]+)\s*([）)])/g, "$1$2$3");
      const toks = compacted.split(/\s+/).filter(Boolean);
      if (toks.length < 2) return null;
      const out = [];
      for (const tok of toks) {
        const mt = qnumTokRe.exec(tok);
        if (!mt) return null;
        out.push(Number((mt[1] || mt[2]).normalize("NFKC")));
      }
      return out;
    };
    let pendingQnums = null;
    let inManual = false;
    for (const rawLn of text.split("\n")) {
      const ln = rawLn.trim();
      if (!ln) continue;
      if (ln === MANUAL_ANS_START) { inManual = true; pendingQnums = null; continue; }
      if (ln === MANUAL_ANS_END) { inManual = false; pendingQnums = null; continue; }
      const qrow = parseQnumRow(ln);
      if (qrow) { pendingQnums = qrow; continue; }
      if (pendingQnums) {
        const rawToks = ln.split(/\s+/).filter(Boolean);
        if (rawToks.length === pendingQnums.length && rawToks.every(t => ansTokRe.test(t))) {
          for (let i = 0; i < pendingQnums.length; i++) {
            add(pendingQnums[i], rawToks[i], `(${pendingQnums[i]}) ${rawToks[i]}`, inManual);
          }
          pendingQnums = null;
          continue;
        }
      }
      const norm = ln.normalize("NFKC");
      let m = /^問([0-9０-９]+)\s+(?:(10|１０|[1-9１-９①-⑩ア-コA-Ja-jＡ-Ｊａ-ｊ])(?:\s|$)|(-)\s*$)/.exec(ln);
      if (m) { add(Number(m[1].normalize("NFKC")), m[2] || m[3], ln, inManual); continue; }
      if (/^(?:(?:第[0-9]+問|問?[0-9]+[.)]?|\([0-9]+\))\s+(?:10|[1-9①-⑩ア-コA-Ja-j])\s+){1,}(?:第[0-9]+問|問?[0-9]+[.)]?|\([0-9]+\))\s+(?:10|[1-9①-⑩ア-コA-Ja-j])$/.test(norm)) {
        const toks = norm.split(/\s+/);
        const rawToks = ln.split(/\s+/);
        const srcToks = rawToks.length === toks.length ? rawToks : toks;
        for (let i = 0; i < toks.length; i += 2) {
          const qm = /([0-9]+)/.exec(toks[i]);
          if (qm) add(Number(qm[1]), srcToks[i + 1], `${srcToks[i]} ${srcToks[i + 1]}`, inManual);
        }
        continue;
      }
      m = /^([0-9０-９]+)\s+.*?([①②③④⑤⑥⑦⑧⑨⑩])\s*$/.exec(ln);
      if (m) { add(Number(m[1].normalize("NFKC")), m[2], ln, inManual); continue; }
      if (has1Col && (m = /^(?:第([0-9０-９]+)問|([0-9０-９]+)[.．)）]?)\s+(10|１０|[1-9１-９①-⑩ア-コA-Ja-jＡ-Ｊａ-ｊ])\s*$/.exec(ln))) {
        add(Number((m[1] || m[2]).normalize("NFKC")), m[3], ln, inManual);
      }
    }
  }
  if (!rows.length && u.kind !== "key" && u.source !== "key") return null;
  const sortedRows = sortAnswerRows(rows);
  const qnums = sortedRows.map(r => r.qnum);
  const minQ = qnums.length ? Math.min(...qnums) : null;
  const maxQ = qnums.length ? Math.max(...qnums) : null;
  const missing = [];
  if (minQ !== null && maxQ !== null) {
    for (let q = minQ; q <= maxQ; q++) if (!seen.has(q)) missing.push(q);
  }
  return { is_answer_sheet: true, count: sortedRows.length, min_q: minQ, max_q: maxQ, missing, duplicates: [...dups].sort((a, b) => a - b), rows: sortedRows };
}

function isAnswerInputTarget(u, text) {
  if (!u) return false;
  if (u.kind === "key" || u.source === "key") return true;
  const parsed = parseAnswersLive(text, u);
  return !!(parsed && parsed.is_answer_sheet);
}

function collectBookAnswerQnums(bookObj, currentUnitId = null, currentDraftBody = null, currentDraftNote = null) {
  const used = new Set();
  if (!bookObj || !Array.isArray(bookObj.units)) return used;
  for (const baseU of bookObj.units) {
    let eff = getEffectiveUnit(bookObj, baseU);
    if (currentUnitId && baseU.id === currentUnitId && currentDraftBody !== null) {
      const edited = currentDraftBody !== (eff.base_body ?? baseU.body);
      eff = {
        ...eff,
        body: currentDraftBody,
        note: currentDraftNote !== null ? currentDraftNote : eff.note,
        body_edited: edited,
        parsed_answers: edited ? null : eff.parsed_answers
      };
    }
    if (detectNoteTag(eff.note) === "非設問除外") continue;
    if (!isAnswerInputTarget(eff, eff.body)) continue;
    const parsed = parseAnswersLive(eff.body, eff);
    if (!parsed || !Array.isArray(parsed.rows)) continue;
    for (const r of parsed.rows) {
      const qn = Number(r.qnum);
      if (Number.isInteger(qn) && qn >= 1 && qn <= 999) used.add(qn);
    }
  }
  return used;
}

function smallestMissingQnum(usedSet) {
  let q = 1;
  while (usedSet && usedSet.has(q) && q < 999) q += 1;
  return q;
}

function detectInitialManualQnum(bookObj, unitObj, draftBody, draftNote) {
  const used = collectBookAnswerQnums(bookObj, unitObj?.id ?? null, draftBody ?? null, draftNote ?? null);
  return smallestMissingQnum(used);
}

function detectSymbolSetFromRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const raw = String(rows[0].raw || "").trim();
  if (!raw) return null;
  if (/^[①-⑩]$/.test(raw)) return "circled";
  if (/^(?:10|１０|[1-9１-９])$/.test(raw)) return "digit";
  if (/^[ア-コ]$/.test(raw)) return "kana";
  if (/^[A-Ja-jＡ-Ｊａ-ｊ]$/.test(raw)) return "alpha";
  return null;
}

function parseManualAnswerBlock(body) {
  const src = String(body || "");
  const lines = src.split("\n");
  const startIdx = lines.findIndex(l => l.trim() === MANUAL_ANS_START);
  if (startIdx < 0) return { hasBlock: false, entries: new Map(), restBody: src };
  const endIdx = lines.findIndex((l, i) => i > startIdx && l.trim() === MANUAL_ANS_END);
  if (endIdx < 0) return { hasBlock: false, entries: new Map(), restBody: src };
  const entries = new Map();
  for (let i = startIdx + 1; i < endIdx; i++) {
    const m = /^問([0-9０-９]+)\s+(\S.*)$/.exec(lines[i].trim());
    if (m) {
      const qn = Number(m[1].normalize("NFKC"));
      if (qn >= 1 && qn <= 999) entries.set(qn, m[2].trim());
    }
  }
  const before = lines.slice(0, startIdx);
  const after = lines.slice(endIdx + 1);
  while (before.length && !before[before.length - 1].trim()) before.pop();
  while (after.length && !after[0].trim()) after.shift();
  const restParts = [];
  if (before.length) restParts.push(before.join("\n"));
  if (after.length) restParts.push(after.join("\n"));
  return { hasBlock: true, entries, restBody: restParts.join("\n\n") };
}

function formatManualAnswerBlock(entries) {
  const keys = [...entries.keys()].sort((a, b) => a - b);
  return [MANUAL_ANS_START, ...keys.map(q => `問${q} ${entries.get(q)}`), MANUAL_ANS_END].join("\n");
}

function upsertManualAnswer(body, kind, qnum, rawSymbol) {
  const qn = Number(qnum);
  const symbol = String(rawSymbol || "").trim();
  const src = String(body || "");
  if (!Number.isInteger(qn) || qn < 1 || qn > 999 || !symbol || /[\r\n]/.test(symbol)) return src;
  if (kind === "key") {
    const lines = src.split("\n");
    if (lines.length < 3) return src;
    const header = lines[0];
    const sep = lines[1];
    const headerCols = header.slice(1, -1).split("|");
    const colCount = headerCols.length;
    if (colCount < 2 || colCount % 2 !== 0) return src;
    const dataRows = lines.slice(2).map(ln => ln.slice(1, -1).split("|").map(c => c.trim()));
    let updated = false;
    for (const cols of dataRows) {
      for (let ci = 0; ci < cols.length - 1; ci += 2) {
        const m = cols[ci].normalize("NFKC").match(/([0-9]+)/);
        if (m && Number(m[1]) === qn) {
          cols[ci + 1] = symbol;
          updated = true;
          break;
        }
      }
      if (updated) break;
    }
    if (!updated) {
      if (colCount >= 4 && dataRows.length > 0) {
        const last = dataRows[dataRows.length - 1];
        for (let ci = 0; ci < last.length - 1; ci += 2) {
          if (!last[ci] && !last[ci + 1]) {
            last[ci] = String(qn);
            last[ci + 1] = symbol;
            updated = true;
            break;
          }
        }
      }
      if (!updated) {
        const row = Array(colCount).fill("");
        row[0] = String(qn);
        row[1] = symbol;
        dataRows.push(row);
      }
    }
    const serialized = dataRows.map(r => "| " + r.join(" | ") + " |");
    return [header, sep, ...serialized].join("\n");
  }
  const parsed = parseManualAnswerBlock(src);
  const soloLineRe = new RegExp(`^問0*${qn}\\s+(?:10|１０|[1-9１-９①-⑩ア-コA-Ja-jＡ-Ｊａ-ｊ]|-)\\s*$`);
  if (!parsed.hasBlock) {
    const restLines = parsed.restBody.split("\n");
    const hitIdx = restLines.findIndex(ln => soloLineRe.test(ln.trim()));
    if (hitIdx >= 0) {
      restLines[hitIdx] = `問${qn} ${symbol}`;
      return restLines.join("\n");
    }
  }
  parsed.entries.set(qn, symbol);
  const block = formatManualAnswerBlock(parsed.entries);
  return parsed.restBody ? `${block}\n\n${parsed.restBody}` : block;
}

function deleteManualAnswer(body, kind, qnum) {
  const qn = Number(qnum);
  const src = String(body || "");
  if (!Number.isInteger(qn) || qn < 1 || qn > 999) return src;
  if (kind === "key") {
    const lines = src.split("\n");
    if (lines.length < 3) return src;
    const header = lines[0];
    const sep = lines[1];
    const colCount = header.slice(1, -1).split("|").length;
    if (colCount < 2 || colCount % 2 !== 0) return src;
    let dataRows = lines.slice(2).map(ln => ln.slice(1, -1).split("|").map(c => c.trim()));
    let changed = false;
    dataRows = dataRows.map(cols => {
      const next = [...cols];
      for (let ci = 0; ci < next.length - 1; ci += 2) {
        const m = next[ci].normalize("NFKC").match(/([0-9]+)/);
        if (m && Number(m[1]) === qn) {
          next[ci] = "";
          next[ci + 1] = "";
          changed = true;
        }
      }
      return next;
    }).filter(cols => cols.some(c => c !== ""));
    if (!changed) return src;
    if (!dataRows.length) dataRows.push(Array(colCount).fill(""));
    const serialized = dataRows.map(r => "| " + r.join(" | ") + " |");
    return [header, sep, ...serialized].join("\n");
  }
  const parsed = parseManualAnswerBlock(src);
  if (parsed.hasBlock && parsed.entries.has(qn)) {
    parsed.entries.delete(qn);
    if (parsed.entries.size > 0) {
      const block = formatManualAnswerBlock(parsed.entries);
      return parsed.restBody ? `${block}\n\n${parsed.restBody}` : block;
    }
    return parsed.restBody ? parsed.restBody : src;
  }
  const soloLineRe = new RegExp(`^問0*${qn}\\s+(?:10|１０|[1-9１-９①-⑩ア-コA-Ja-jＡ-Ｊａ-ｊ]|-)\\s*$`);
  const lines = src.split("\n");
  const idx = lines.findIndex(ln => soloLineRe.test(ln.trim()));
  if (idx < 0) return src;
  lines.splice(idx, 1);
  const cleaned = lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
  return cleaned.trim() ? cleaned : src;
}

function renderManualAnsPanel(u, draftBody, parsedAns) {
  const wrap = $("manual-ans-wrap");
  if (!wrap) return;
  if (!isAnswerInputTarget(u, draftBody)) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  const toggle = $("manual-ans-toggle");
  const bodyEl = $("manual-ans-body");
  const statusEl = $("manual-ans-status");
  const caretEl = $("manual-ans-caret");
  const open = !!state.manualAnsOpen;
  toggle.setAttribute("aria-expanded", String(open));
  bodyEl.hidden = !open;
  caretEl.textContent = open ? "▴" : "▾";

  const count = parsedAns ? parsedAns.count : 0;
  const suggested = count === 0;
  toggle.classList.toggle("is-suggested", suggested);
  statusEl.textContent = suggested ? "抽出0件・連打入力" : `抽出 ${count}件`;

  const qnum = Math.max(1, Math.min(999, Number(state.manualQnum) || 1));
  state.manualQnum = qnum;
  const qInput = $("manual-qnum");
  if (document.activeElement !== qInput) qInput.value = String(qnum);

  const curRow = parsedAns?.rows?.find(r => Number(r.qnum) === qnum) || null;
  const curBadge = $("manual-qnum-cur");
  if (curRow) {
    curBadge.hidden = false;
    curBadge.textContent = `現在: ${curRow.raw}`;
  } else {
    curBadge.hidden = true;
    curBadge.textContent = "";
  }
  $("manual-del-btn").disabled = !curRow;
  $("manual-undo-btn").disabled = state.manualUndoStack.length === 0;

  document.querySelectorAll("[data-sym-set]").forEach(btn => {
    btn.setAttribute("aria-pressed", String(btn.dataset.symSet === state.manualSymSet));
  });
  const pad = $("manual-sym-pad");
  pad.replaceChildren();
  const symSet = MANUAL_SYMBOL_SETS[state.manualSymSet] || MANUAL_SYMBOL_SETS.circled;
  symSet.items.forEach((sym, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "manual-sym-btn" + (idx === 4 ? " is-fifth" : "") + (curRow && curRow.raw === sym ? " is-current" : "");
    btn.textContent = sym;
    btn.title = `問${qnum} を「${sym}」として入力`;
    btn.setAttribute("aria-label", `問${qnum} 正解 ${sym}`);
    btn.onclick = () => applyManualAnswer(sym);
    pad.append(btn);
  });
  const noneBtn = document.createElement("button");
  noneBtn.type = "button";
  noneBtn.className = "manual-sym-btn is-none" + (curRow && curRow.raw === "-" ? " is-current" : "");
  noneBtn.textContent = "-";
  noneBtn.title = `問${qnum} を解答なし（-）として入力（記述式・全員加点など）`;
  noneBtn.setAttribute("aria-label", `問${qnum} 解答なし ハイフン`);
  noneBtn.onclick = () => applyManualAnswer("-");
  pad.append(noneBtn);
}

function applyManualAnswer(rawSymbol, fromCustom = false) {
  const u = currentEffectiveUnit();
  if (!u) return;
  const sym = String(rawSymbol || "").trim();
  if (!sym) return;
  const qnum = Math.max(1, Math.min(999, Number($("manual-qnum").value || state.manualQnum) || 1));
  const before = $("body").value;
  const after = upsertManualAnswer(before, u.kind, qnum, sym);
  if (after === before) {
    if (fromCustom) showToast("記号を入力できませんでした", true);
    return;
  }
  state.manualUndoStack.push({ body: before, qnum });
  if (state.manualUndoStack.length > 50) state.manualUndoStack.shift();
  $("body").value = after;
  state.manualQnum = detectInitialManualQnum(currentBook(), u, after, $("note").value);
  if (fromCustom && !PAT_SHODO_ANS_RE.test(sym)) {
    showToast("本文へ記録しました（択一記号外のため自動抽出対象外）");
  }
  renderLiveMeta();
}

function removeManualAnswerByQnum(qnum) {
  const u = currentEffectiveUnit();
  if (!u) return;
  const qn = Math.max(1, Math.min(999, Number(qnum) || 1));
  const before = $("body").value;
  const after = deleteManualAnswer(before, u.kind, qn);
  if (after === before) {
    showToast("これ以上削除すると本文が空になるため中止しました", true);
    return;
  }
  state.manualUndoStack.push({ body: before, qnum: qn });
  if (state.manualUndoStack.length > 50) state.manualUndoStack.shift();
  $("body").value = after;
  state.manualQnum = qn;
  renderLiveMeta();
}

function undoManualAnswer() {
  if (!state.manualUndoStack.length) return;
  const prev = state.manualUndoStack.pop();
  $("body").value = prev.body;
  state.manualQnum = prev.qnum;
  renderLiveMeta();
}

function renderAnswerView(root, ans, rawText) {
  const wrap = document.createElement("div");
  wrap.className = "ans-view";
  const head = document.createElement("div");
  head.className = "ans-head";
  const strong = document.createElement("strong");
  strong.textContent = "📋 解答抽出ビュー";
  const badge = document.createElement("span");
  const ok = ans.count > 0 && !ans.missing.length && !ans.duplicates.length;
  badge.className = "audit-pill " + (ok ? "is-ok" : "is-warn");
  if (ans.count === 0) badge.textContent = "⚠ 抽出0件";
  else if (ok) badge.textContent = `✓ ${ans.count}件 (問${ans.min_q}〜${ans.max_q})`;
  else {
    const errs = [];
    if (ans.missing.length) errs.push(`抜け:${ans.missing.slice(0, 6).join(",")}`);
    if (ans.duplicates.length) errs.push(`重複:${ans.duplicates.slice(0, 6).join(",")}`);
    badge.textContent = `⚠ ${ans.count}件 (${errs.join(" / ")})`;
  }
  head.append(strong, badge);
  wrap.append(head);

  const note = document.createElement("p");
  note.className = "ans-note";
  note.textContent = "採点には下の「問番号・正解」のみ使われます（解説文は除外）。🔊で番号と正解だけを読み上げます。行をタップすると上の手動入力で修正できます。";
  wrap.append(note);

  const sortedRows = sortAnswerRows(ans.rows);
  if (sortedRows.length) {
    const showDel = !!state.manualAnsOpen;
    const tbl = document.createElement("table");
    tbl.className = "ans-table";
    const thead = tbl.createTHead().insertRow();
    for (const h of showDel ? ["問番号", "正解", "元の該当行", ""] : ["問番号", "正解", "元の該当行"]) {
      const th = document.createElement("th");
      th.textContent = h;
      thead.append(th);
    }
    const tb = tbl.createTBody();
    sortedRows.forEach((r, idx) => {
      const tr = tb.insertRow();
      tr.dataset.speakIdx = String(idx);
      tr.dataset.speakText = r.raw === "-" ? `問${r.qnum}、解答なし` : `問${r.qnum}、${r.raw}`;
      tr.dataset.qnum = String(r.qnum);
      const clsList = [];
      if (r.qnum % 5 === 0) clsList.push("ans-anchor");
      if (showDel && Number(r.qnum) === Number(state.manualQnum)) clsList.push("is-editing-q");
      if (clsList.length) tr.className = clsList.join(" ");
      tr.onclick = () => {
        state.manualAnsOpen = true;
        state.manualQnum = Number(r.qnum);
        renderLiveMeta();
      };
      const tdQ = tr.insertCell();
      tdQ.className = "ans-q";
      tdQ.textContent = `問${r.qnum}`;
      const tdV = tr.insertCell();
      tdV.className = "ans-v";
      tdV.textContent = r.raw;
      const tdS = tr.insertCell();
      tdS.className = "ans-s";
      tdS.textContent = r.snippet;
      if (showDel) {
        const tdA = tr.insertCell();
        tdA.className = "ans-act";
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "ans-row-del";
        delBtn.textContent = "×";
        delBtn.setAttribute("aria-label", `問${r.qnum}を削除`);
        delBtn.onclick = ev => {
          ev.stopPropagation();
          removeManualAnswerByQnum(r.qnum);
        };
        tdA.append(delBtn);
      }
    });
    wrap.append(tbl);
  }

  const det = document.createElement("details");
  det.className = "key-raw-details";
  const sum = document.createElement("summary");
  sum.textContent = "元の抽出テキスト全文（解説文など）を表示";
  const pre = document.createElement("pre");
  pre.textContent = rawText;
  det.append(sum, pre);
  wrap.append(det);
  root.append(wrap);
}

function renderPreview(text, unitObj, stripExp) {
  const root = $("preview");
  root.replaceChildren();
  const parsedAns = parseAnswersLive(text, unitObj);
  if (parsedAns && parsedAns.is_answer_sheet) {
    renderAnswerView(root, parsedAns, text);
    return;
  }
  const diffInfo = activeDiffInfoOf(unitObj, text);
  if (unitObj.kind === "key") {
    const table = document.createElement("table");
    text.split("\n").forEach((line, i) => {
      if (i === 1 && /^\|[-: |]+\|$/.test(line)) return;
      const tr = table.insertRow();
      for (const val of line.replace(/^\||\|$/g, "").split("|")) {
        const cell = document.createElement(i ? "td" : "th");
        inline(cell, val.trim(), -1, null);
        tr.append(cell);
      }
    });
    root.append(table);
    return;
  }

  let para = [];
  let choiceList = null;
  let lastChoiceBody = null;
  let seenChoices = false;
  let speakIdx = 0;

  const flushPara = () => {
    if (!para.length) return;
    const p = document.createElement("p");
    p.dataset.speakIdx = String(speakIdx++);
    para.forEach((seg, idx) => {
      if (idx > 0) p.append("\n");
      inline(p, seg.text, seg.offset, diffInfo);
    });
    root.append(p);
    para = [];
  };
  const appendAutoStrip = (tagText, bodyText, container) => {
    const box = document.createElement("div");
    box.className = "auto-strip";
    const tag = document.createElement("span");
    tag.className = "auto-strip-tag";
    tag.textContent = tagText;
    const content = document.createElement("span");
    inline(content, bodyText, -1, null);
    box.append(tag, " ", content);
    container.append(box);
  };

  const rawLines = text.split("\n");
  let lineOffset = 0;
  for (let li = 0; li < rawLines.length; li++) {
    const line = rawLines[li];
    const curStart = lineOffset;
    lineOffset += line.length + 1;
    const trimmed = line.trim();
    if (unitObj.kind === "question" && FIGURE_NOTE_RE.test(trimmed)) {
      flushPara();
      choiceList = null;
      lastChoiceBody = null;
      appendAutoStrip("自動除去", trimmed, root);
      continue;
    }
    const m = CHOICE_RE.exec(line);
    if (m) {
      flushPara();
      seenChoices = true;
      if (!choiceList) {
        choiceList = document.createElement("div");
        choiceList.className = "choice-list";
        root.append(choiceList);
      }
      const item = document.createElement("div");
      item.className = "choice-item";
      item.dataset.speakIdx = String(speakIdx++);
      const lbl = document.createElement("span");
      lbl.className = "choice-label";
      appendStyledText(lbl, m[1], curStart + 2, diffInfo);
      const body = document.createElement("div");
      body.className = "choice-body";
      const bodyIdx = line.indexOf(m[2], 2 + m[1].length);
      inline(body, m[2], curStart + bodyIdx, diffInfo);
      item.append(lbl, body);
      choiceList.append(item);
      lastChoiceBody = body;
    } else if (!trimmed) {
      flushPara();
      choiceList = null;
      lastChoiceBody = null;
    } else if (seenChoices && stripExp) {
      flushPara();
      appendAutoStrip("自動除去（解説・後続）", trimmed, lastChoiceBody || root);
    } else if (lastChoiceBody) {
      const extra = document.createElement("div");
      extra.className = "choice-cont";
      extra.append("↳ 継続行: ");
      const lead = line.indexOf(trimmed);
      inline(extra, trimmed, curStart + lead, diffInfo);
      lastChoiceBody.append(extra);
    } else {
      para.push({ text: line, offset: curStart });
    }
  }
  flushPara();
}

function renderDiff(baseBody, draftBody) {
  const changed = baseBody !== draftBody;
  $("diff").hidden = !changed;
  $("reset-body").hidden = !changed;
  if (!changed) return;
  const a = Array.from(baseBody);
  const b = Array.from(draftBody);
  let left = 0, right = 0;
  while (left < Math.min(a.length, b.length) && a[left] === b[left]) left++;
  while (right < Math.min(a.length, b.length) - left && a[a.length - right - 1] === b[b.length - right - 1]) right++;
  const paint = (node, chars) => {
    const mark = document.createElement("mark");
    mark.textContent = chars.slice(left, chars.length - right).join("") || "∅";
    node.replaceChildren(chars.slice(0, left).join(""), mark, chars.slice(chars.length - right).join(""));
  };
  paint($("diff-before"), a);
  paint($("diff-after"), b);
}

// ---------------- 画像表示 ----------------
function normalizeImgScrollXMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k === "string" && k && Number.isFinite(v) && v >= 0 && v <= 1) {
      out[k] = v;
    }
  }
  return out;
}

function imgScrollKey(bookId = state.bookId, full = state.full) {
  if (!bookId) return "";
  return `${bookId}:${full ? "full" : "crop"}`;
}

function computeSavedScrollLeft(ratio, scrollWidth, clientWidth) {
  const maxLeft = Math.max(0, (scrollWidth || 0) - (clientWidth || 0));
  if (maxLeft <= 0 || !Number.isFinite(ratio) || ratio <= 0) return 0;
  return Math.min(maxLeft, Math.max(0, Math.round(ratio * scrollWidth)));
}

function computeScrollXRatio(scrollLeft, scrollWidth, clientWidth) {
  const maxLeft = Math.max(0, (scrollWidth || 0) - (clientWidth || 0));
  if (maxLeft <= 1 || !scrollWidth) return null;
  return Math.min(1, Math.max(0, scrollLeft / scrollWidth));
}

function scheduleSaveMeta() {
  if (imgScrollSaveTimer) clearTimeout(imgScrollSaveTimer);
  imgScrollSaveTimer = setTimeout(() => {
    imgScrollSaveTimer = null;
    saveMeta();
  }, 250);
}

function getSavedScrollX(key = imgScrollKey()) {
  if (!key) return 0;
  const v = state.imgScrollX[key];
  return Number.isFinite(v) && v > 0 ? Math.min(1, v) : 0;
}

function setSavedScrollX(ratio, key = imgScrollKey()) {
  if (!key) return;
  if (!Number.isFinite(ratio) || ratio <= 0) {
    delete state.imgScrollX[key];
  } else {
    state.imgScrollX[key] = Math.min(1, ratio);
  }
  scheduleSaveMeta();
}

function releaseRestoreGuardSoon(seq) {
  if (restoreReleaseRaf) cancelAnimationFrame(restoreReleaseRaf);
  restoreReleaseRaf = requestAnimationFrame(() => {
    restoreReleaseRaf = 0;
    if (seq === imgRenderSeq) restoringImgScroll = false;
  });
}

function applySavedScrollX(box, seq, key, resetTop = true) {
  if (seq !== imgRenderSeq) return false;
  const ratio = getSavedScrollX(key);
  const targetLeft = computeSavedScrollLeft(ratio, box.scrollWidth, box.clientWidth);
  const targetTop = resetTop ? 0 : box.scrollTop;
  box.scrollTo(targetLeft, targetTop);
  return ratio <= 0 || box.scrollWidth > box.clientWidth + 1;
}

function applyZoom(val, opts = {}) {
  const { resetScrollX = false, persist = true } = opts;
  const box = $("pages");
  const key = imgScrollKey();
  if (resetScrollX && key) {
    setSavedScrollX(0, key);
  }
  state.scale = Math.max(60, Math.min(300, val));
  $("zoom-reset").textContent = state.scale + "%";
  const seq = ++imgRenderSeq;
  restoringImgScroll = true;
  for (const img of box.querySelectorAll("img")) {
    img.style.width = state.scale + "%";
  }
  applySavedScrollX(box, seq, key, false);
  requestAnimationFrame(() => {
    if (seq !== imgRenderSeq) return;
    applySavedScrollX(box, seq, key, false);
    releaseRestoreGuardSoon(seq);
  });
  if (persist) scheduleSaveMeta();
}

function renderImages(bookObj, unitObj) {
  const box = $("pages");
  const seq = ++imgRenderSeq;
  restoringImgScroll = true;
  box.replaceChildren();
  const hasCrop = !!(unitObj.crop_image && bookObj.images[unitObj.crop_image]);
  const pageKeys = (unitObj.page_images || []).filter(k => !!bookObj.images[k]);
  const canToggle = hasCrop && pageKeys.length > 0;
  if (!hasCrop) state.full = true;
  if (!pageKeys.length) state.full = false;

  $("full-btn").hidden = !canToggle;
  $("full-btn").textContent = state.full ? "該当箇所" : "全体";
  $("page-label").textContent = `PDF p.${unitObj.page}` + (state.full ? " (全体)" : " (抜粋)");

  const keys = state.full ? pageKeys : (hasCrop ? [unitObj.crop_image] : pageKeys);
  const mime = state.pack.image_mime || "image/webp";

  if (!keys.length) {
    const msg = document.createElement("div");
    msg.className = "pages-empty";
    msg.textContent = "この設問の紙面画像がパックに含まれていません。";
    box.append(msg);
    box.scrollTo(0, 0);
    releaseRestoreGuardSoon(seq);
    return;
  }

  let firstImg = null;
  for (const k of keys) {
    const img = document.createElement("img");
    img.alt = `原資料 ${unitObj.page}ページ`;
    img.src = `data:${mime};base64,${bookObj.images[k]}`;
    img.style.width = state.scale + "%";
    let lastTap = 0;
    img.addEventListener("click", () => {
      const now = Date.now();
      if (now - lastTap < 320) {
        if (state.scale > 120) {
          applyZoom(100, { resetScrollX: true });
        } else {
          applyZoom(175);
        }
      }
      lastTap = now;
    });
    if (!firstImg) firstImg = img;
    box.append(img);
  }

  const key = imgScrollKey(bookObj.book, state.full);
  box.scrollTo(0, 0);
  applySavedScrollX(box, seq, key, true);
  requestAnimationFrame(() => {
    if (seq !== imgRenderSeq) return;
    const applied = applySavedScrollX(box, seq, key, true);
    if (applied && firstImg && firstImg.complete && firstImg.naturalWidth > 0) {
      releaseRestoreGuardSoon(seq);
    }
  });
  if (firstImg) {
    const onImgReady = () => {
      if (seq !== imgRenderSeq) return;
      requestAnimationFrame(() => {
        if (seq !== imgRenderSeq) return;
        applySavedScrollX(box, seq, key, true);
        releaseRestoreGuardSoon(seq);
      });
    };
    firstImg.addEventListener("load", onImgReady, { once: true });
    firstImg.addEventListener("error", () => releaseRestoreGuardSoon(seq), { once: true });
    if (typeof firstImg.decode === "function") {
      firstImg.decode().then(onImgReady, () => {});
    } else if (firstImg.complete && firstImg.naturalWidth > 0) {
      onImgReady();
    }
  }
  setTimeout(() => {
    if (seq === imgRenderSeq) restoringImgScroll = false;
  }, 600);
}

// ---------------- 画面全体の更新 ----------------
function visibleUnits(bookObj) {
  const list = bookObj.units.map(u => getEffectiveUnit(bookObj, u));
  if (state.filter === "すべて") return list;
  if (state.filter === "警告あり") return list.filter(u => u.warnings.length > 0);
  return list.filter(u => u.status === state.filter);
}

function countAllEdits() {
  let n = 0;
  for (const map of Object.values(state.edits)) {
    n += Object.keys(map).length;
  }
  return n;
}

function countUnexportedEdits() {
  const expMs = state.lastExportMs || (state.lastExportAt ? Date.parse(state.lastExportAt) : 0);
  let n = 0;
  for (const map of Object.values(state.edits)) {
    for (const ed of Object.values(map)) {
      if (!state.lastExportAt && !state.lastExportMs) {
        n++;
        continue;
      }
      const edMs = ed.edited_ms || (ed.edited_at ? Date.parse(ed.edited_at) : 0);
      if (edMs > expMs || (ed.edited_at && state.lastExportAt && ed.edited_at > state.lastExportAt)) {
        n++;
      }
    }
  }
  return n;
}

function summarizeEditsBreakdown() {
  const res = { total: 0, verified: 0, hold: 0, fix: 0, draft: 0 };
  for (const map of Object.values(state.edits)) {
    for (const ed of Object.values(map)) {
      res.total++;
      if (ed.status === "照合済み") res.verified++;
      else if (ed.status === "保留") res.hold++;
      else if (ed.status === "修正要") res.fix++;
      else res.draft++;
    }
  }
  return res;
}

function renderDoneBanner() {
  const banner = $("done-banner");
  const b = currentBook();
  if (!state.pack || !b) {
    banner.hidden = true;
    return;
  }
  const unexported = countUnexportedEdits();
  if (unexported === 0 || state.dismissedDoneFor === b.book) {
    banner.hidden = true;
    return;
  }
  const bookDone = b.units.every(u => getEffectiveUnit(b, u).status === "照合済み");
  if (!bookDone) {
    banner.hidden = true;
    return;
  }
  const packDone = state.pack.books.every(bk => bk.units.every(u => getEffectiveUnit(bk, u).status === "照合済み"));
  $("done-banner-text").textContent = packDone
    ? `パック全件を照合済み（未書き出し ${unexported}件）`
    : `この冊子は全件照合済み（未書き出し ${unexported}件）`;
  banner.hidden = false;
}

function updateTopBadge() {
  const dot = $("unsaved-dot");
  const unexported = countUnexportedEdits();
  dot.hidden = unexported === 0;
  dot.textContent = unexported > 99 ? "99+" : String(unexported);
  renderDoneBanner();
}

function fitSheetWarnings() {
  const toggle = $("sheet-warning-toggle");
  if (toggle.hidden) return;
  const warningWidth = $("sheet-warning-short").getBoundingClientRect().width;
  const availWidth = toggle.getBoundingClientRect().width;
  if (availWidth <= 0) return;
  toggle.classList.toggle("is-overflowing", warningWidth > availWidth + 0.5);
}

function setSheetInspectPanel(open) {
  const panel = $("sheet-inspect-panel");
  const toggle = $("sheet-warning-toggle");
  const canOpen = !toggle.hidden && (!$("sheet-warning-details").hidden || !$("audit-box").hidden);
  const nextOpen = !!(open && canOpen);
  panel.hidden = !nextOpen;
  toggle.setAttribute("aria-expanded", String(nextOpen));
}

function shortAuditFindingLabel(f) {
  if (!f) return "参考情報";
  const code = f.code || "";
  const raw = String(f.label || "");
  const numMatch = raw.match(/(\d+)/);
  if (code === "ruby_small_chars") return "ルビ候補";
  if (code === "ocr_minor_diff") return numMatch ? `軽微OCR差 ${numMatch[1]}` : "軽微OCR差";
  if (code === "isolated_space") return numMatch ? `全角空白 ${numMatch[1]}` : "全角空白";
  return raw.length > 12 ? raw.slice(0, 12) + "…" : (raw || "参考情報");
}

function summarizeAuditHeader(au, bodyEdited) {
  if (bodyEdited) {
    return {
      pills: [{ text: "✎ 再照合待 ▾", cls: "pill pill-muted" }],
      compactText: "✎ 再照合待 ▾",
      compactCls: "pill pill-muted",
      ariaLabel: "本文編集済み・再照合待ち（タップで診断詳細を開閉）"
    };
  }
  const pct = (au && typeof au.ocr_cer === "number")
    ? `${((1 - Math.min(1, au.ocr_cer)) * 100).toFixed(0)}%`
    : "一致";
  if (au && au.level === "warn") {
    const highs = (au.findings || []).filter(f => f.severity === "high");
    const lbl = highs.length ? `⚠ ${shortAuditFindingLabel(highs[0])} ▾` : "⚠ 要確認 ▾";
    return {
      pills: [{ text: lbl, cls: "pill pill-warn" }],
      compactText: lbl,
      compactCls: "pill pill-warn",
      ariaLabel: `${lbl}（タップで診断詳細を開閉）`
    };
  }
  if (au && au.level === "info") {
    const priority = { ocr_minor_diff: 0, isolated_space: 1, ruby_small_chars: 2 };
    const lows = (au.findings || [])
      .filter(f => f.severity === "low")
      .sort((a, b) => (priority[a.code] ?? 9) - (priority[b.code] ?? 9));
    const pills = [];
    if (au.has_ocr) {
      pills.push({ text: `✓ 一致 ${pct}`, cls: "pill pill-ok" });
    }
    const lowLabels = lows.map(shortAuditFindingLabel);
    if (lowLabels.length) {
      for (const lbl of lowLabels) {
        pills.push({ text: `ℹ ${lbl}`, cls: "pill pill-info" });
      }
    } else {
      pills.push({ text: "ℹ 参考情報 ▾", cls: "pill pill-info" });
    }
    const compactText = lowLabels.length === 1
      ? `ℹ ${lowLabels[0]} ▾`
      : lowLabels.length >= 2
        ? `ℹ ${lowLabels[0]} 他${lowLabels.length - 1} ▾`
        : "ℹ 参考情報 ▾";
    return {
      pills,
      compactText,
      compactCls: "pill pill-info",
      ariaLabel: `${pills.map(p => p.text).join(" / ")}（タップで診断詳細を開閉）`
    };
  }
  if (au && au.level === "ok" && au.has_ocr) {
    const text = `✓ 一致 ${pct}`;
    return {
      pills: [{ text, cls: "pill pill-ok" }],
      compactText: text,
      compactCls: "pill pill-ok",
      ariaLabel: `${text}（タップで診断詳細を開閉）`
    };
  }
  if (au && au.has_ocr) {
    return {
      pills: [{ text: "✓ OCR済", cls: "pill pill-ok" }],
      compactText: "✓ OCR済",
      compactCls: "pill pill-ok",
      ariaLabel: "第二の目OCR済み（タップで診断詳細を開閉）"
    };
  }
  const hasOcrNone = !!(au && (au.badges || []).some(b => b.code === "ocr_none"));
  const fallback = hasOcrNone ? "OCR未診断 ▾" : "診断詳細 ▾";
  return {
    pills: [{ text: fallback, cls: "pill pill-muted" }],
    compactText: fallback,
    compactCls: "pill pill-muted",
    ariaLabel: `${fallback}（タップで診断詳細を開閉）`
  };
}

function renderSheetInspectHeader(warnings, unitObj) {
  const toggle = $("sheet-warning-toggle");
  const badges = $("sheet-warning-short");
  const details = $("sheet-warning-details");
  const auditBox = $("audit-box");
  badges.replaceChildren();
  details.replaceChildren();

  const au = unitObj?.audit;
  const hasAuditDetail = !auditBox.hidden && !!(
    au && (
      au.has_ocr ||
      (au.findings && au.findings.length > 0) ||
      (au.ocr_diffs && au.ocr_diffs.length > 0) ||
      unitObj.body_edited
    )
  );
  if (!hasAuditDetail) {
    auditBox.hidden = true;
  }

  // パネル内の警告リスト（audit_warn は直下の #audit-box と重複するため、#audit-box がある時は省略）
  const detailWarnings = hasAuditDetail
    ? warnings.filter(w => w.code !== "audit_warn")
    : warnings;
  for (const w of detailWarnings) {
    const li = document.createElement("li");
    li.textContent = w.label;
    details.append(li);
  }
  const hasSymConflictWarn = warnings.some(w => w.code === "symbol_conflict");
  if (hasSymConflictWarn && unitObj?.kind === "question") {
    const actLi = document.createElement("li");
    actLi.className = "sheet-warn-actions";
    const simBtn = document.createElement("button");
    simBtn.type = "button";
    simBtn.className = "mini-btn accent";
    simBtn.textContent = "🤖 ア/イ仮置換で確認";
    simBtn.onclick = () => {
      state.promptViewMode = true;
      state.simulateRelabel = true;
      setSheetInspectPanel(false);
      renderLiveMeta();
    };
    const hasMemo = $("note").value.includes("記号置換要");
    const memoBtn = document.createElement("button");
    memoBtn.type = "button";
    memoBtn.className = "mini-btn";
    memoBtn.textContent = hasMemo ? "✓ 記号置換要メモ済" : "＋「記号置換要」をメモ";
    memoBtn.disabled = hasMemo;
    memoBtn.onclick = () => appendTemplateSilent("記号置換要");
    actLi.append(simBtn, memoBtn);
    details.append(actLi);
  }
  details.hidden = detailWarnings.length === 0 && !(hasSymConflictWarn && unitObj?.kind === "question");

  if (!warnings.length && !hasAuditDetail) {
    toggle.hidden = true;
    setSheetInspectPanel(false);
    return;
  }

  toggle.hidden = false;
  const countEl = $("sheet-warning-count");
  if (warnings.length) {
    const countLabel = `警告 ${warnings.length}件`;
    toggle.setAttribute("aria-label", `${countLabel}（タップで詳細を開閉）`);
    countEl.className = "sheet-warning-count pill pill-warn";
    countEl.textContent = `⚠ ${countLabel} ▾`;
    for (const warning of warnings) {
      const badge = document.createElement("span");
      badge.className = "pill pill-warn";
      badge.textContent = `⚠ ${warning.shortLabel || warning.label}`;
      badges.append(badge);
    }
  } else {
    // 警告0件かつ第二の目データあり：中身の種類が一目で分かるピルを表示する
    const summary = summarizeAuditHeader(au, !!unitObj.body_edited);
    toggle.setAttribute("aria-label", summary.ariaLabel);
    countEl.className = `sheet-warning-count ${summary.compactCls}`;
    countEl.textContent = summary.compactText;
    for (const item of summary.pills) {
      const badge = document.createElement("span");
      badge.className = item.cls;
      badge.textContent = item.text;
      badges.append(badge);
    }
  }

  // 既に開いていた場合も、中身が空になったら閉じる
  const isOpen = !$("sheet-inspect-panel").hidden;
  setSheetInspectPanel(isOpen);
  fitSheetWarnings();
  requestAnimationFrame(fitSheetWarnings);
}

function renderLiveMeta() {
  const b = currentBook();
  const u = currentEffectiveUnit();
  if (!b || !u) return;

  const draftBody = $("body").value;
  const draftNote = $("note").value;
  const liveUnit = { ...u, body: draftBody, note: draftNote, body_edited: draftBody !== (u.base_body ?? u.body) };
  const inspected = inspectUnitWarnings(liveUnit, !!b.strip_trailing_explanation, expectedChoicesOf(b), b);
  const liveTag = detectNoteTag(draftNote);
  const hasMediaTag = liveTag === "図版必須" || liveTag === "図版不要" || liveTag === "非設問除外" || liveTag === "記述式";
  const needsFigureTag = u.kind === "question" && draftBody.includes("〔図版") && !hasMediaTag;

  const isQuestion = u.kind === "question";
  const showPrompt = isQuestion && state.promptViewMode;
  $("sheet-mode-bar").hidden = !isQuestion;
  $("mode-orig-btn").setAttribute("aria-selected", String(!showPrompt));
  $("mode-prompt-btn").setAttribute("aria-selected", String(showPrompt));

  renderAuditBox(liveUnit);
  const parsedAnsForManual = parseAnswersLive(draftBody, liveUnit);
  renderManualAnsPanel(liveUnit, draftBody, parsedAnsForManual);
  if (showPrompt) {
    $("preview").hidden = true;
    $("prompt-preview").hidden = false;
    renderMobilePromptPreview(buildPromptPreviewJs(b, liveUnit, draftBody, draftNote, liveUnit.status, state.simulateRelabel));
  } else {
    $("preview").hidden = false;
    $("prompt-preview").hidden = true;
    renderPreview(draftBody, liveUnit, !!b.strip_trailing_explanation);
  }
  renderDiff(u.body, draftBody);

  $("sheet").classList.toggle("needs-figure-tag", needsFigureTag);
  $("tag-group").classList.toggle("needs-figure-tag", needsFigureTag);
  $("ok-btn").classList.toggle("needs-figure-tag", needsFigureTag);

  document.querySelectorAll("[data-tag]").forEach(btn => {
    btn.setAttribute("aria-pressed", String(btn.dataset.tag === liveTag));
  });

  const pills = $("tag-pills");
  pills.replaceChildren();
  const tagMap = {
    "図版必須": ["pill pill-req", "図版必須"],
    "図版不要": ["pill pill-opt", "図版不要"],
    "非設問除外": ["pill pill-excl", "非設問除外"],
    "記述式": ["pill pill-written", "記述式"],
    "前問参照": ["pill pill-ctx", "前問参照"]
  };
  if (liveTag && tagMap[liveTag]) {
    const sp = document.createElement("span");
    sp.className = tagMap[liveTag][0];
    sp.textContent = tagMap[liveTag][1];
    pills.append(sp);
  }
  renderSheetInspectHeader(inspected.warnings, liveUnit);
  $("sheet-heading").hidden = !isQuestion && $("sheet-warning-toggle").hidden;
  $("unit-warn").hidden = inspected.warnings.length === 0;

  const liveStatus = draftBody !== u.body ? "未確認" : u.status;
  $("workspace").dataset.status = liveStatus;
  $("status-dot").dataset.state = liveStatus;
  const base = currentBaseUnit();
  const hasStoredEdit = !!(base && state.edits[b.book]?.[base.id]);
  state.dirtyEdit = draftBody !== u.body || draftNote !== u.note;
  $("discard-unit-btn").hidden = !(state.dirtyEdit || hasStoredEdit);
  $("sheet-meta-bar").hidden = pills.childElementCount === 0 && $("discard-unit-btn").hidden;
}

function renderTopProgressMap(bookObj, allUnits, activeId) {
  const bar = $("top-prog");
  bar.replaceChildren();
  if (!bookObj || !allUnits || !allUnits.length) {
    bar.classList.remove("is-dense");
    return;
  }
  bar.classList.toggle("is-dense", allUnits.length > 75);
  const frag = document.createDocumentFragment();
  for (const u of allUnits) {
    const seg = document.createElement("span");
    let cls = "top-prog-seg";
    const hasWarn = !!(u.warnings && u.warnings.length);
    if (u.status === "修正要") {
      cls += " is-fix";
    } else if (u.status === "保留") {
      cls += " is-hold";
    } else if (u.status === "照合済み") {
      cls += hasWarn ? " is-verified-warn" : " is-verified";
    } else if (hasWarn) {
      cls += " is-warn";
    }
    if (u.id === activeId) cls += " is-current";
    seg.className = cls;
    frag.append(seg);
  }
  bar.append(frag);
}

function renderCurrentUnit(resetScroll = true) {
  stopTTS();
  clearTimeout(copyRefTimer);
  state.simulateRelabel = false;
  setSheetInspectPanel(false);
  const b = currentBook();
  const u = currentEffectiveUnit();
  if (!b || !u) {
    $("welcome").hidden = false;
    $("workspace").hidden = true;
    $("actionbar").hidden = true;
    $("unit-title").textContent = "原典照合モバイル";
    $("unit-sub").textContent = "パック未読込";
    $("unit-warn").hidden = true;
    renderRefButton(false);
    renderTopProgressMap(null, [], null);
    updateTopBadge();
    return;
  }

  $("welcome").hidden = true;
  $("workspace").hidden = false;
  $("actionbar").hidden = false;

  const idx = b.units.findIndex(x => x.id === u.id);
  const allUnits = b.units.map(x => getEffectiveUnit(b, x));
  const verifiedCount = allUnits.filter(x => x.status === "照合済み").length;
  renderTopProgressMap(b, allUnits, u.id);

  $("unit-title").textContent = labelOf(u);
  $("unit-sub").textContent = `${b.short_label} · ${idx + 1}/${b.units.length} (済 ${verifiedCount})`;
  renderRefButton(false);

  const kindLabels = { question: "問題", context: "共通文", key: "解答表" };
  $("kind-pill").dataset.kind = u.kind;
  $("kind-pill").textContent = kindLabels[u.kind] || u.kind;
  $("workspace").dataset.kind = u.kind;
  $("unwrap-btn").disabled = u.kind === "key";

  $("body").value = u.body;
  $("note").value = u.note;
  $("editor").hidden = true;
  $("edit-btn").textContent = "編集";
  state.manualUndoStack = [];
  if (isAnswerInputTarget(u, u.body)) {
    const initAns = parseAnswersLive(u.body, u);
    state.manualQnum = detectInitialManualQnum(b, u, u.body, u.note);
    if (!state.manualSymSetUserChosen) {
      const detectedSet = detectSymbolSetFromRows(initAns?.rows);
      if (detectedSet) state.manualSymSet = detectedSet;
    }
  }
  closeCustomAddForm();
  if (state.managingSnippets) {
    state.managingSnippets = false;
    renderCustomSnippets();
  }

  state.full = !u.crop;
  renderImages(b, u);
  renderLiveMeta();

  const vis = visibleUnits(b);
  const vIdx = vis.findIndex(x => x.id === u.id);
  $("prev-btn").disabled = !vis.length || vIdx === 0;
  $("next-btn").disabled = !vis.length || vIdx === vis.length - 1;

  if (resetScroll) $("sheet").scrollTo(0, 0);
  updateTopBadge();
  saveMeta();
}

function shortToken(label) {
  let s = (label || "").trim();
  s = s.replace(/^\d+(?:-解答)?\.\s*/, "");
  s = s.replace(/[（(][^）)]*[）)]/g, "").trim();
  s = s.replace(/[\\/:*?"<>|\s]+/g, "");
  return s.slice(0, 14) || "book";
}

function summarizeUnits(units) {
  const s = { total: units.length, verified: 0, unverified: 0, hold: 0, fix: 0, warnings: 0 };
  for (const u of units) {
    if (u.status === "照合済み") s.verified++;
    else if (u.status === "保留") s.hold++;
    else if (u.status === "修正要") s.fix++;
    else s.unverified++;
    if (u.warnings && u.warnings.length) s.warnings++;
  }
  return s;
}

function summarizeBookOcr(bookObj) {
  let questionTotal = 0;
  let ocrDone = 0;
  for (const u of (bookObj?.units || [])) {
    if (u.kind !== "question") continue;
    questionTotal++;
    if (u.audit && u.audit.has_ocr) ocrDone++;
  }
  return { questionTotal, ocrDone };
}

function summarizePackOcr(pack) {
  let questionTotal = 0;
  let ocrDone = 0;
  let missingBooks = 0;
  for (const b of (pack?.books || [])) {
    const s = summarizeBookOcr(b);
    questionTotal += s.questionTotal;
    ocrDone += s.ocrDone;
    if (s.questionTotal > 0 && s.ocrDone < s.questionTotal) missingBooks++;
  }
  return { questionTotal, ocrDone, missingBooks };
}

function renderDrawer() {
  if (!state.pack) return;
  const totalEdits = countAllEdits();
  const unexported = countUnexportedEdits();
  const editedBooks = Object.keys(state.edits).filter(k => Object.keys(state.edits[k] || {}).length > 0).length;

  // パック全体の進捗バー・内訳チップ
  const allEffUnits = [];
  for (const b of state.pack.books) {
    for (const u of b.units) allEffUnits.push(getEffectiveUnit(b, u));
  }
  const overall = summarizeUnits(allEffUnits);
  const overallPct = overall.total ? Math.round((overall.verified / overall.total) * 100) : 0;
  $("pack-prog-text").textContent = `${overall.verified} / ${overall.total} (${overallPct}%)`;
  $("pack-prog-fill").style.width = overallPct + "%";

  const notePill = $("pack-note-pill");
  const packNote = (state.pack.note || "").trim();
  if (packNote) {
    notePill.textContent = `📝 ${packNote}`;
    notePill.hidden = false;
  } else {
    notePill.hidden = true;
  }

  const chips = $("pack-prog-chips");
  chips.replaceChildren();
  const chipSpecs = [
    [`未確認 ${overall.unverified}`, "", overall.unverified > 0],
    [`保留 ${overall.hold}`, "is-hold", overall.hold > 0],
    [`修正要 ${overall.fix}`, "is-fix", overall.fix > 0],
    [`⚠警告 ${overall.warnings}`, "is-warn", overall.warnings > 0],
    [`未書き出し ${unexported}件`, "is-unexp", unexported > 0]
  ];
  for (const [txt, cls, show] of chipSpecs) {
    if (!show) continue;
    const sp = document.createElement("span");
    sp.className = "prog-chip" + (cls ? " " + cls : "");
    sp.textContent = txt;
    chips.append(sp);
  }
  if (!chips.childElementCount && overall.total) {
    const sp = document.createElement("span");
    sp.className = "prog-chip";
    sp.textContent = "パック全件照合済み";
    chips.append(sp);
  }

  $("sync-summary").textContent = totalEdits
    ? `変更済み：${editedBooks}冊 / 合計 ${totalEdits}件（うち未書き出し ${unexported}件）`
    : "まだ変更はありません";

  const bdBox = $("sync-breakdown");
  bdBox.replaceChildren();
  const bd = summarizeEditsBreakdown();
  const bdSpecs = [
    [`照合済み ${bd.verified}件`, "", bd.verified > 0],
    [`保留 ${bd.hold}件（PCで要確認）`, "is-hold", bd.hold > 0],
    [`修正要 ${bd.fix}件（PCで要確認）`, "is-fix", bd.fix > 0],
    [`下書き ${bd.draft}件`, "", bd.draft > 0]
  ];
  for (const [txt, cls, show] of bdSpecs) {
    if (!show) continue;
    const sp = document.createElement("span");
    sp.className = "prog-chip" + (cls ? " " + cls : "");
    sp.textContent = txt;
    bdBox.append(sp);
  }

  $("export-btn").disabled = totalEdits === 0;
  $("last-export").textContent = state.lastExportAt
    ? `前回の書き出し：${state.lastExportAt.replace("T", " ").slice(0, 19)}`
    : "未書き出し";
  const histEl = $("export-history");
  histEl.replaceChildren();
  const hist = Array.isArray(state.exportHistory) ? state.exportHistory : [];
  if (hist.length) {
    for (const h of hist.slice(0, 5)) {
      const li = document.createElement("li");
      const dt = (h.time || "").replace("T", " ").slice(5, 16);
      li.textContent = `${dt} · ${h.count}件` + (h.filename ? ` (${h.filename})` : "");
      histEl.append(li);
    }
    histEl.hidden = false;
  } else {
    histEl.hidden = true;
  }

  const bookList = $("book-list");
  bookList.replaceChildren();
  for (const b of state.pack.books) {
    const eff = b.units.map(u => getEffectiveUnit(b, u));
    const st = summarizeUnits(eff);
    const pct = st.total ? Math.round((st.verified / st.total) * 100) : 0;
    const edCount = Object.keys(state.edits[b.book] || {}).length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "book-btn";
    btn.setAttribute("aria-current", String(b.book === state.bookId));

    const top = document.createElement("div");
    top.className = "book-btn-top";
    const title = document.createElement("span");
    title.textContent = b.short_label || b.title;
    const prog = document.createElement("span");
    prog.className = "book-prog";
    prog.textContent = `${st.verified}/${st.total} (${pct}%)`;
    top.append(title, prog);

    const bar = document.createElement("div");
    bar.className = "book-btn-bar";
    const fill = document.createElement("div");
    fill.className = "book-btn-fill";
    fill.style.width = pct + "%";
    bar.append(fill);

    const sub = document.createElement("div");
    sub.className = "book-btn-sub";
    const parts = [`未${st.unverified}`];
    if (st.hold) parts.push(`保${st.hold}`);
    if (st.fix) parts.push(`修${st.fix}`);
    if (st.warnings) parts.push(`⚠${st.warnings}`);
    const bOcr = summarizeBookOcr(b);
    if (bOcr.questionTotal > 0 && bOcr.ocrDone === 0) parts.push("OCRなし");
    else if (bOcr.questionTotal > 0 && bOcr.ocrDone < bOcr.questionTotal) parts.push(`OCR ${bOcr.ocrDone}/${bOcr.questionTotal}`);
    if (edCount) parts.push(`変更${edCount}`);
    sub.textContent = parts.join(" · ");

    btn.append(top, bar, sub);
    btn.onclick = () => {
      if (b.book !== state.bookId && confirmLeaveDirty()) {
        state.bookId = b.book;
        const firstUnv = b.units.find(x => getEffectiveUnit(b, x).status !== "照合済み") || b.units[0];
        state.unitId = firstUnv?.id || null;
        renderCurrentUnit();
        renderDrawer();
      }
      $("drawer").close();
    };
    bookList.append(btn);
  }

  const b = currentBook();
  const grid = $("unit-grid");
  grid.replaceChildren();
  if (b) {
    $("filter").value = state.filter;
    const allEff = b.units.map(u => getEffectiveUnit(b, u));
    const hasAnyWarn = allEff.some(u => u.warnings.length > 0);
    $("next-warn-btn").hidden = !hasAnyWarn;

    const list = visibleUnits(b);
    for (const u of list) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "u-chip" + (u.warnings.length ? " has-warn" : "");
      chip.dataset.state = u.status;
      chip.setAttribute("aria-current", String(u.id === state.unitId));
      chip.textContent = labelOf(u) + (u.warnings.length ? " ⚠" : "");
      chip.onclick = () => {
        if (u.id !== state.unitId && confirmLeaveDirty()) {
          state.unitId = u.id;
          renderCurrentUnit();
        }
        $("drawer").close();
      };
      grid.append(chip);
    }
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "sub-info";
      empty.textContent = "該当する設問がありません";
      grid.append(empty);
    }
  }
  const packOcr = summarizePackOcr(state.pack);
  const metaParts = [
    `パックID: ${state.pack.pack_id}`,
    `書き出し: ${(state.pack.exported_at || "").replace("T", " ").slice(0, 19)}`,
    `冊子: ${state.pack.books.length}冊`
  ];
  if (packOcr.questionTotal > 0) {
    metaParts.push(
      packOcr.missingBooks > 0
        ? `⚠ 第二の目OCR: ${packOcr.ocrDone}/${packOcr.questionTotal}問（未同梱あり）`
        : `第二の目OCR: ${packOcr.ocrDone}/${packOcr.questionTotal}問`
    );
  }
  if (packNote) metaParts.push(`メモ: ${packNote}`);
  $("pack-meta").textContent = metaParts.join(" / ");
}

// ---------------- 保存・移動・書き出し ----------------
function confirmLeaveDirty() {
  if (!state.dirtyEdit) return true;
  return confirm("編集内容が未保存です。保存せず移動しますか？");
}

async function saveMeta() {
  try {
    await dbSet("meta", {
      bookId: state.bookId,
      unitId: state.unitId,
      layout: state.layout,
      splitPct: state.splitPct,
      scale: state.scale,
      imgScrollX: state.imgScrollX,
      lastExportAt: state.lastExportAt,
      lastExportMs: state.lastExportMs,
      lastExportCount: state.lastExportCount,
      exportHistory: state.exportHistory,
      hlMode: state.hlMode,
      rulerMode: state.rulerMode,
      rulerPct: state.rulerPct,
      ttsRate: state.ttsRate
    });
  } catch {}
}

async function commitUnit(newStatus, advance = false) {
  const b = currentBook();
  const base = currentBaseUnit();
  if (!b || !base) return;
  const body = $("body").value;
  const note = $("note").value;

  try {
    validateBeforeSave(body, note, newStatus, base.kind);
  } catch (err) {
    showToast(err.message, true);
    if ((newStatus === "保留" || newStatus === "修正要") && !note.trim()) {
      $("note").focus();
      $("note").scrollIntoView({ block: "center" });
    }
    return;
  }

  if (!state.edits[b.book]) state.edits[b.book] = {};
  if (body === base.body && newStatus === base.status && note === base.note) {
    delete state.edits[b.book][base.id];
  } else {
    state.edits[b.book][base.id] = {
      body,
      status: newStatus,
      note,
      edited_at: nowIso(),
      edited_ms: Date.now()
    };
  }
  state.dismissedDoneFor = null;
  await dbSet("edits", state.edits);
  state.dirtyEdit = false;

  const msg = `${labelOf(base)}：${newStatus}で保存`;
  if (advance) {
    const idx = b.units.findIndex(x => x.id === base.id);
    const ordered = b.units.slice(idx + 1).concat(b.units.slice(0, idx));
    const nextUnv = ordered.find(x => getEffectiveUnit(b, x).status !== "照合済み");
    if (nextUnv) {
      state.unitId = nextUnv.id;
      renderCurrentUnit();
      showToast(msg);
    } else {
      renderCurrentUnit(false);
      showToast(`${msg}（この冊子は全件照合済み！）`);
    }
  } else {
    renderCurrentUnit(false);
    showToast(msg);
  }
}

function stepUnit(delta) {
  const b = currentBook();
  if (!b) return;
  const list = visibleUnits(b);
  if (!list.length) return;
  const idx = list.findIndex(x => x.id === state.unitId);
  let target;
  if (idx === -1) target = delta > 0 ? list[0] : list[list.length - 1];
  else target = list[idx + delta];
  if (target && target.id !== state.unitId && confirmLeaveDirty()) {
    state.unitId = target.id;
    renderCurrentUnit();
  }
}

function jumpNextPending() {
  const b = currentBook();
  if (!b) return;
  const idx = b.units.findIndex(x => x.id === state.unitId);
  const ordered = b.units.slice(idx + 1).concat(b.units.slice(0, idx));
  const next = ordered.find(x => getEffectiveUnit(b, x).status !== "照合済み");
  if (!next) {
    showToast("ほかに未照合の設問はありません");
    return;
  }
  if (confirmLeaveDirty()) {
    state.filter = "すべて";
    state.unitId = next.id;
    renderCurrentUnit();
  }
}

function jumpNextWarn() {
  const b = currentBook();
  if (!b) return;
  const idx = b.units.findIndex(x => x.id === state.unitId);
  const ordered = b.units.slice(idx + 1).concat(b.units.slice(0, idx));
  const next = ordered.find(x => getEffectiveUnit(b, x).warnings.length > 0);
  if (!next) {
    showToast("ほかに警告のある設問はありません");
    return;
  }
  if (confirmLeaveDirty()) {
    state.unitId = next.id;
    renderCurrentUnit();
  }
}

function buildResultPayload() {
  const books = {};
  for (const b of state.pack.books) {
    const map = state.edits[b.book] || {};
    const edits = [];
    for (const base of b.units) {
      const ed = map[base.id];
      if (!ed) continue;
      if (ed.body === base.body && ed.status === base.status && ed.note === base.note) continue;
      edits.push({
        id: base.id,
        base_body: base.body,
        base_status: base.status,
        base_note: base.note,
        body: ed.body,
        status: ed.status,
        note: ed.note,
        edited_at: ed.edited_at
      });
    }
    if (edits.length) {
      books[b.book] = {
        base_version: b.version,
        base_sources: b.sources,
        edits
      };
    }
  }
  return {
    schema: RESULT_SCHEMA,
    pack_id: state.pack.pack_id,
    exported_at: nowIso(),
    device: "mobile-pwa",
    books
  };
}

async function exportResults() {
  if (!state.pack) return;
  const payload = buildResultPayload();
  const total = Object.values(payload.books).reduce((s, b) => s + b.edits.length, 0);
  if (!total) {
    showToast("書き出す変更がありません", true);
    return;
  }
  const stamp = nowIso().replace(/[-:]/g, "");
  const datePart = stamp.slice(0, 8) + "_" + stamp.slice(9, 13);
  const tokens = Object.entries(payload.books).map(([bid, bdata]) => {
    const meta = state.pack.books.find(x => x.book === bid);
    return `${shortToken(meta?.short_label || bid)}${bdata.edits.length}`;
  });
  const labelPart = tokens.length <= 3
    ? tokens.join("-")
    : `${tokens.slice(0, 2).join("-")}-ほか${tokens.length - 2}冊`;
  const filename = `result_${datePart}_${labelPart}_計${total}件.json`;
  const text = JSON.stringify(payload, null, 2);
  const blob = new Blob([text], { type: "application/json" });
  const file = new File([blob], filename, { type: "application/json" });

  let shared = false;
  if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      shared = true;
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
  }
  if (!shared) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  state.lastExportAt = payload.exported_at;
  state.lastExportMs = Date.now();
  state.lastExportCount = countAllEdits();
  state.exportHistory = [
    { time: payload.exported_at, count: total, filename },
    ...(Array.isArray(state.exportHistory) ? state.exportHistory : [])
  ].slice(0, 5);
  await saveMeta();
  updateTopBadge();
  renderDrawer();
  showToast(`結果JSON（${total}件）を書き出しました`);
}

async function loadPackFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const pack = JSON.parse(text);
    if (!pack || pack.schema !== PACK_SCHEMA || !Array.isArray(pack.books) || !pack.books.length) {
      throw new Error("持ち出しパックの形式が一致しません。");
    }
    if (state.pack) {
      const totalEd = countAllEdits();
      const unexpEd = countUnexportedEdits();
      const curNote = state.pack.note ? `「${state.pack.note}」` : "";
      if (pack.pack_id && pack.pack_id === state.pack.pack_id) {
        if (!confirm(
          `同じ持ち出しパック（${state.pack.pack_id}${curNote ? " " + curNote : ""}）が既に読み込まれています。\n` +
          `読み込み直すと端末内の編集（合計 ${totalEd}件 / 未書き出し ${unexpEd}件）がリセットされます。\n\n` +
          `本当に最初から読み込み直しますか？`
        )) {
          return;
        }
      } else if (unexpEd > 0) {
        if (!confirm(
          `未書き出しの編集が ${unexpEd}件あります。\n` +
          `新しいパックを読み込むと現在の作業は失われます。書き出さずに置き換えますか？`
        )) {
          return;
        }
      } else if (totalEd > 0) {
        if (!confirm(
          `現在のパック（${state.pack.pack_id}${curNote ? " " + curNote : ""} / 編集 ${totalEd}件）を新しいパックへ置き換えます。\n` +
          `PC 側へ取り込み済みか確認のうえ続行しますか？`
        )) {
          return;
        }
      }
    }
    state.pack = pack;
    state.edits = {};
    state.lastExportAt = null;
    state.lastExportMs = 0;
    state.lastExportCount = 0;
    state.exportHistory = [];
    state.dismissedDoneFor = null;
    state.bookId = pack.books[0].book;
    const firstUnv = pack.books[0].units.find(u => u.status !== "照合済み") || pack.books[0].units[0];
    state.unitId = firstUnv?.id || null;
    state.filter = "すべて";

    await dbSet("pack", state.pack);
    await dbSet("edits", state.edits);
    await saveMeta();
    if ($("drawer").open) $("drawer").close();
    renderCurrentUnit();
    const loadedOcr = summarizePackOcr(pack);
    const ocrWarnNote = loadedOcr.missingBooks > 0 ? "・⚠ 第二の目OCR未同梱あり" : "";
    showToast(`パックを読み込みました（${pack.books.length}冊` + (pack.note ? `・${pack.note}` : "") + ocrWarnNote + "）");
  } catch (err) {
    showToast("パック読込失敗: " + err.message, true);
  }
}

// ---------------- レイアウト・スプリッター ----------------
function applyLayout() {
  const ws = $("workspace");
  ws.dataset.layout = state.layout;
  ws.style.setProperty("--split", state.splitPct + "%");
  const labels = { split: "上下", image: "紙面", text: "原稿" };
  $("layout-btn").textContent = labels[state.layout] || "上下";
}

function setupSplitter() {
  const sp = $("splitter");
  let dragging = false;
  let lastTap = 0;

  sp.addEventListener("pointerdown", e => {
    const now = Date.now();
    if (now - lastTap < 300) {
      state.splitPct = 45;
      applyLayout();
      saveMeta();
      lastTap = 0;
      return;
    }
    lastTap = now;
    dragging = true;
    sp.setPointerCapture(e.pointerId);
  });
  sp.addEventListener("pointermove", e => {
    if (!dragging) return;
    const rect = $("workspace").getBoundingClientRect();
    const isRow = getComputedStyle($("workspace")).flexDirection === "row";
    const ratio = isRow
      ? ((e.clientX - rect.left) / rect.width) * 100
      : ((e.clientY - rect.top) / rect.height) * 100;
    state.splitPct = Math.max(20, Math.min(80, Math.round(ratio)));
    $("workspace").style.setProperty("--split", state.splitPct + "%");
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    saveMeta();
  };
  sp.addEventListener("pointerup", endDrag);
  sp.addEventListener("pointercancel", endDrag);
}

// ---------------- イベント結線 ----------------
function normalizeSnippets(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    if (!item || /[\r\n]/.test(item)) continue;
    if (Array.from(item).length > MAX_SNIPPET_LEN) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= MAX_CUSTOM_SNIPPETS) break;
  }
  return out;
}

function findBracketPair(snippet) {
  const chars = Array.from(snippet);
  if (chars.length < 2) return null;
  const open = chars[0];
  const close = chars[chars.length - 1];
  const matched = BRACKET_PAIRS.some(([o, c]) => o === open && c === close);
  if (!matched) return null;
  const inner = chars.slice(1, -1).join("");
  if (!/^[ \u3000]*$/.test(inner)) return null;
  return { open, close, hasInner: chars.length > 2 };
}

function snippetDisplayLabel(snippet) {
  if (snippet === "\u3000") return "全角空白";
  if (snippet === " ") return "半角空白";
  if (/^[ \u3000]+$/.test(snippet)) {
    return snippet.replace(/\u3000/g, "␣").replace(/ /g, "␠");
  }
  return snippet;
}

async function saveSnippets() {
  try {
    await dbSet("snippets", state.snippets);
  } catch {}
}

function insertCustomSnippet(snippet) {
  const el = $("body");
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const sel = el.value.slice(start, end);
  const pair = findBracketPair(snippet);
  let text = snippet;
  let cur = start + snippet.length;
  if (pair) {
    if (sel.trim()) {
      text = pair.open + sel + pair.close;
      cur = start + text.length;
    } else if (!pair.hasInner) {
      cur = start + pair.open.length;
    }
  }
  el.setRangeText(text, start, end, "end");
  el.focus();
  el.setSelectionRange(cur, cur);
  renderLiveMeta();
}

function renderCustomSnippets() {
  const tools = $("custom-tools");
  const list = $("custom-snippet-list");
  const addBtn = $("custom-add-toggle");
  const manageBtn = $("custom-manage-btn");
  if (!tools || !list || !addBtn || !manageBtn) return;

  if (!state.snippets.length) state.managingSnippets = false;
  const hasItems = state.snippets.length > 0;
  tools.classList.toggle("is-managing", state.managingSnippets);
  addBtn.textContent = hasItems ? "＋" : "＋ よく使う文字";
  addBtn.title = hasItems ? "よく使う記号・短文を追加" : "よく使う記号・短文を登録";
  manageBtn.hidden = !hasItems;
  manageBtn.setAttribute("aria-pressed", String(state.managingSnippets));
  manageBtn.textContent = state.managingSnippets ? "完了" : "整理";

  list.replaceChildren();
  state.snippets.forEach((snip, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini-btn custom-snippet-btn";
    const lbl = snippetDisplayLabel(snip);
    btn.append(lbl);
    if (state.managingSnippets) {
      const x = document.createElement("span");
      x.className = "custom-del-x";
      x.setAttribute("aria-hidden", "true");
      x.textContent = "×";
      btn.append(x);
      btn.title = `「${lbl}」を削除`;
      btn.setAttribute("aria-label", `${lbl} を削除`);
      btn.onclick = () => removeCustomSnippet(idx);
    } else {
      const pair = findBracketPair(snip);
      btn.title = pair
        ? `「${lbl}」を挿入（選択文字があれば囲む）`
        : `「${lbl}」を挿入`;
      btn.onclick = () => insertCustomSnippet(snip);
    }
    list.append(btn);
  });
}

function readCurrentBodySelection() {
  const el = $("body");
  if (!el) return "";
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? 0;
  if (end <= start) return "";
  const sel = el.value.slice(start, end);
  if (!sel || /[\r\n]/.test(sel) || Array.from(sel).length > MAX_SNIPPET_LEN) return "";
  return sel;
}

function openCustomAddForm(prefill = "") {
  const form = $("custom-add-form");
  const input = $("custom-snippet-input");
  const toggle = $("custom-add-toggle");
  if (!form || !input || !toggle) return;
  if (state.managingSnippets) {
    state.managingSnippets = false;
    renderCustomSnippets();
  }
  form.hidden = false;
  toggle.setAttribute("aria-expanded", "true");
  input.value = prefill;
  input.focus();
  if (prefill) input.select();
}

function closeCustomAddForm() {
  const form = $("custom-add-form");
  const input = $("custom-snippet-input");
  const toggle = $("custom-add-toggle");
  if (!form || !input || !toggle) return;
  form.hidden = true;
  toggle.setAttribute("aria-expanded", "false");
  input.value = "";
  capturedBodySelection = "";
}

async function addCustomSnippet() {
  const input = $("custom-snippet-input");
  const raw = input.value;
  if (!raw) {
    showToast("登録する記号・短文を入力してください", true);
    input.focus();
    return;
  }
  if (/[\r\n]/.test(raw)) {
    showToast("改行は登録できません", true);
    input.focus();
    return;
  }
  if (Array.from(raw).length > MAX_SNIPPET_LEN) {
    showToast(`${MAX_SNIPPET_LEN}文字以内で入力してください`, true);
    input.focus();
    return;
  }
  if (state.snippets.includes(raw)) {
    showToast(`「${snippetDisplayLabel(raw)}」はすでに登録されています`);
    closeCustomAddForm();
    return;
  }
  if (state.snippets.length >= MAX_CUSTOM_SNIPPETS) {
    showToast(`登録上限（${MAX_CUSTOM_SNIPPETS}件）に達しています。不要な項目を整理してください`, true);
    return;
  }
  state.snippets.push(raw);
  await saveSnippets();
  renderCustomSnippets();
  closeCustomAddForm();
  showToast(`「${snippetDisplayLabel(raw)}」を登録しました`);
}

async function removeCustomSnippet(idx) {
  if (idx < 0 || idx >= state.snippets.length) return;
  const removed = state.snippets.splice(idx, 1)[0];
  await saveSnippets();
  renderCustomSnippets();
  showToast(`「${snippetDisplayLabel(removed)}」を削除しました`);
}

function stripRubyMarkup(text) {
  let count = 0;
  const out = String(text || "").replace(
    /\\([\\｜《》【】])|<ruby>((?:(?!<\/?(?:ruby|rt)\b)[^\n])+?)<rt>(?:(?!<\/?(?:ruby|rt)\b)[^\n])*?<\/rt><\/ruby>|｜((?:\\.|[^｜《》\n])+?)《(?:\\.|[^｜《》\n])*?》/g,
    (match, esc, htmlBase, legacyBase) => {
      if (esc !== undefined) return match;
      count += 1;
      return htmlBase !== undefined ? htmlBase : legacyBase;
    }
  );
  return { text: out, count };
}

function stripRubyInBody() {
  const el = $("body");
  if (!el) return;
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? 0;
  if (end > start) {
    const sel = el.value.slice(start, end);
    const res = stripRubyMarkup(sel);
    if (!res.count) {
      showToast("選択範囲に消去できるルビがありません");
      return;
    }
    el.setRangeText(res.text, start, end, "select");
    el.focus();
    renderLiveMeta();
    showToast(`選択範囲のルビ ${res.count} 箇所を消去しました（未保存）`);
    return;
  }
  const res = stripRubyMarkup(el.value);
  if (!res.count) {
    showToast("消去できるルビがありません");
    return;
  }
  el.value = res.text;
  el.focus();
  renderLiveMeta();
  showToast(`ルビ ${res.count} 箇所を消去しました（未保存）`);
}

function insertMarkup(kind) {
  const el = $("body");
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const sel = el.value.slice(start, end);
  let text, cur;
  if (kind === "ruby") {
    text = `<ruby>${sel}<rt></rt></ruby>`;
    cur = sel ? start + 6 + sel.length + 4 : start + 6;
  } else if (kind === "underline") {
    text = `<u>${sel}</u>`;
    cur = sel ? start + text.length : start + 3;
  } else if (kind === "blank") {
    const inner = sel.trim() ? sel : "\u3000";
    text = `［${inner}］`;
    cur = start + text.length;
  } else if (kind === "figure") {
    text = "〔図版〕";
    cur = start + text.length;
  } else {
    text = "〔判読保留〕";
    cur = start + text.length;
  }
  el.setRangeText(text, start, end, "end");
  el.focus();
  el.setSelectionRange(cur, cur);
  renderLiveMeta();
}

function toggleTag(tag) {
  const raw = $("note").value.trim();
  const active = detectNoteTag(raw);
  const rest = raw.replace(TAG_RE, "").trim();
  $("note").value = active === tag ? rest : (rest ? `${tag}：${rest}` : tag);
  renderLiveMeta();
}

function mergeNoteTemplate(cur, tpl) {
  const c = (cur || "").trim();
  const t = (tpl || "").trim();
  if (!t) return c;
  if (TAG_RE.test(t)) {
    const tplTag = detectNoteTag(t);
    const tplBody = t.replace(TAG_RE, "").trim();
    if (tplTag) {
      const rest = c.replace(TAG_RE, "").trim();
      if (tplBody && rest.includes(tplBody)) return `${tplTag}：${rest}`;
      if (!tplBody) return rest ? `${tplTag}：${rest}` : tplTag;
      return rest ? `${tplTag}：${tplBody}／${rest}` : `${tplTag}：${tplBody}`;
    }
  }
  if (c.includes(t)) return c;
  return c ? `${c}／${t}` : t;
}

function appendTemplate(tpl) {
  const cur = $("note").value.trim();
  const next = mergeNoteTemplate(cur, tpl);
  if (next !== cur) {
    $("note").value = next;
    renderLiveMeta();
  }
  $("note").focus();
}

function appendTemplateSilent(tpl) {
  const cur = $("note").value.trim();
  if (!cur.includes(tpl)) {
    $("note").value = cur ? `${cur}／${tpl}` : tpl;
    renderLiveMeta();
    showToast(`メモに「${tpl}」を追記しました`);
  }
}

function bindEvents() {
  $("toast").onclick = () => showToast("");
  const warningToggle = $("sheet-warning-toggle");
  warningToggle.onclick = () => setSheetInspectPanel($("sheet-inspect-panel").hidden);
  const warningResize = new ResizeObserver(fitSheetWarnings);
  warningResize.observe(warningToggle);
  warningResize.observe($("sheet-warning-short"));
  $("pack-input-welcome").addEventListener("change", e => {
    loadPackFile(e.target.files[0]);
    e.target.value = "";
  });
  $("pack-input-drawer").addEventListener("change", e => {
    loadPackFile(e.target.files[0]);
    e.target.value = "";
  });

  $("menu-btn").onclick = () => {
    if (!state.pack) return;
    renderDrawer();
    $("drawer").showModal();
  };
  $("unit-head").onclick = () => {
    if (!state.pack) return;
    renderDrawer();
    $("drawer").showModal();
  };
  $("top-prog").onclick = () => {
    if (!state.pack) return;
    renderDrawer();
    $("drawer").showModal();
  };
  $("close-drawer").onclick = () => $("drawer").close();
  $("drawer").addEventListener("click", e => {
    if (e.target === $("drawer")) $("drawer").close();
  });

  $("layout-btn").onclick = () => {
    const order = ["split", "image", "text"];
    state.layout = order[(order.indexOf(state.layout) + 1) % order.length];
    applyLayout();
    if (state.layout !== "text") {
      const box = $("pages");
      const key = imgScrollKey();
      const seq = ++imgRenderSeq;
      restoringImgScroll = true;
      requestAnimationFrame(() => {
        if (seq !== imgRenderSeq) return;
        applySavedScrollX(box, seq, key, false);
        releaseRestoreGuardSoon(seq);
      });
    }
    saveMeta();
  };

  const pagesBox = $("pages");
  const cancelImgRestore = () => {
    if (!restoringImgScroll) return;
    imgRenderSeq++;
    restoringImgScroll = false;
    if (restoreReleaseRaf) {
      cancelAnimationFrame(restoreReleaseRaf);
      restoreReleaseRaf = 0;
    }
  };
  pagesBox.addEventListener("pointerdown", cancelImgRestore, { passive: true });
  pagesBox.addEventListener("touchstart", cancelImgRestore, { passive: true });
  pagesBox.addEventListener("scroll", () => {
    if (restoringImgScroll) return;
    const key = imgScrollKey();
    if (!key) return;
    const ratio = computeScrollXRatio(pagesBox.scrollLeft, pagesBox.scrollWidth, pagesBox.clientWidth);
    if (ratio === null) return;
    setSavedScrollX(ratio, key);
  }, { passive: true });

  $("full-btn").onclick = () => {
    const b = currentBook();
    const u = currentEffectiveUnit();
    if (!b || !u) return;
    state.full = !state.full;
    renderImages(b, u);
  };
  $("zoom-in").onclick = () => applyZoom(state.scale + 25);
  $("zoom-out").onclick = () => applyZoom(state.scale - 25);
  $("zoom-reset").onclick = () => applyZoom(100, { resetScrollX: true });
  $("ruler-btn").onclick = () => {
    state.rulerMode = !state.rulerMode;
    applyVisualAids();
    saveMeta();
  };
  $("tts-btn").onclick = toggleTTS;
  $("copy-ref-btn").onclick = copyRef;
  $("tts-rate").onclick = () => {
    state.ttsRate = TTS_RATES[(TTS_RATES.indexOf(state.ttsRate) + 1) % TTS_RATES.length];
    applyVisualAids();
    saveMeta();
  };
  $("hl-btn").onclick = () => {
    state.hlMode = !state.hlMode;
    applyVisualAids();
    renderLiveMeta();
    saveMeta();
  };
  $("mode-orig-btn").onclick = () => {
    if (!state.promptViewMode) return;
    state.promptViewMode = false;
    state.simulateRelabel = false;
    renderLiveMeta();
  };
  $("mode-prompt-btn").onclick = () => {
    if (state.promptViewMode) return;
    state.promptViewMode = true;
    setSheetInspectPanel(false);
    renderLiveMeta();
  };

  $("discard-unit-btn").onclick = async () => {
    const b = currentBook();
    const base = currentBaseUnit();
    if (!b || !base) return;
    const hasStored = !!state.edits[b.book]?.[base.id];
    if (!state.dirtyEdit && !hasStored) return;
    const msg = hasStored
      ? `${labelOf(base)} のモバイルでの変更（本文・メモ・状態）を破棄し、パック読込時の状態に戻しますか？`
      : `${labelOf(base)} の未保存の入力を破棄しますか？`;
    if (!confirm(msg)) return;
    if (hasStored) {
      delete state.edits[b.book][base.id];
      if (!Object.keys(state.edits[b.book]).length) {
        delete state.edits[b.book];
      }
      await dbSet("edits", state.edits);
    }
    state.dirtyEdit = false;
    renderCurrentUnit(false);
    showToast(`${labelOf(base)}：変更を破棄しました`);
  };
  $("edit-btn").onclick = () => {
    const open = $("editor").hidden;
    $("editor").hidden = !open;
    $("edit-btn").textContent = open ? "閉じる" : "編集";
    if (open) {
      $("body").focus();
      $("editor").scrollIntoView({ block: "nearest" });
    } else {
      closeCustomAddForm();
      if (state.managingSnippets) {
        state.managingSnippets = false;
        renderCustomSnippets();
      }
    }
  };
  $("unwrap-btn").onclick = () => {
    const b = currentBook();
    const u = currentEffectiveUnit();
    if (!b || !u || u.kind === "key") return;
    const before = $("body").value;
    const after = unwrapLines(before, !!b.strip_trailing_explanation);
    if (after === before) {
      showToast("結合できる折り返し改行はありません");
      return;
    }
    $("body").value = after;
    renderLiveMeta();
    showToast("折り返し改行を結合しました");
  };
  $("reset-body").onclick = () => {
    const u = currentEffectiveUnit();
    if (!u) return;
    $("body").value = u.body;
    renderLiveMeta();
  };

  $("body").addEventListener("input", renderLiveMeta);
  $("note").addEventListener("input", renderLiveMeta);

  document.querySelectorAll("[data-insert]").forEach(btn => {
    btn.onclick = () => insertMarkup(btn.dataset.insert);
  });
  $("strip-ruby-btn").onclick = stripRubyInBody;
  $("custom-add-toggle").addEventListener("pointerdown", () => {
    capturedBodySelection = readCurrentBodySelection();
  });
  $("custom-add-toggle").onclick = () => {
    if ($("custom-add-form").hidden) {
      const sel = capturedBodySelection || readCurrentBodySelection();
      capturedBodySelection = "";
      openCustomAddForm(sel);
    } else {
      closeCustomAddForm();
    }
  };
  $("custom-manage-btn").onclick = () => {
    if (!state.snippets.length) return;
    closeCustomAddForm();
    state.managingSnippets = !state.managingSnippets;
    renderCustomSnippets();
  };
  $("custom-snippet-save").onclick = () => addCustomSnippet();
  $("custom-snippet-cancel").onclick = () => {
    closeCustomAddForm();
    $("body").focus();
  };
  $("custom-snippet-input").addEventListener("keydown", e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      addCustomSnippet();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeCustomAddForm();
      $("body").focus();
    }
  });
  document.querySelectorAll("[data-tag]").forEach(btn => {
    btn.onclick = () => toggleTag(btn.dataset.tag);
  });
  document.querySelectorAll("[data-tpl]").forEach(btn => {
    btn.onclick = () => appendTemplate(btn.dataset.tpl);
  });

  $("manual-ans-toggle").onclick = () => {
    state.manualAnsOpen = !state.manualAnsOpen;
    renderLiveMeta();
  };
  $("manual-qnum-dec").onclick = () => {
    state.manualQnum = Math.max(1, (Number(state.manualQnum) || 1) - 1);
    renderLiveMeta();
  };
  $("manual-qnum-inc").onclick = () => {
    state.manualQnum = Math.min(999, (Number(state.manualQnum) || 1) + 1);
    renderLiveMeta();
  };
  $("manual-qnum").addEventListener("change", () => {
    const n = Number($("manual-qnum").value);
    state.manualQnum = Number.isFinite(n) ? Math.max(1, Math.min(999, Math.round(n))) : 1;
    renderLiveMeta();
  });
  $("manual-del-btn").onclick = () => removeManualAnswerByQnum(state.manualQnum);
  $("manual-undo-btn").onclick = undoManualAnswer;
  document.querySelectorAll("[data-sym-set]").forEach(btn => {
    btn.onclick = () => {
      const key = btn.dataset.symSet;
      if (!MANUAL_SYMBOL_SETS[key]) return;
      state.manualSymSet = key;
      state.manualSymSetUserChosen = true;
      try { localStorage.setItem(MANUAL_ANS_SET_KEY, key); } catch {}
      renderLiveMeta();
    };
  });
  const submitCustomSym = () => {
    const inp = $("manual-custom-sym");
    const sym = inp.value.trim();
    if (!sym) { inp.focus(); return; }
    inp.value = "";
    applyManualAnswer(sym, true);
  };
  $("manual-custom-add").onclick = submitCustomSym;
  $("manual-custom-sym").addEventListener("keydown", e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      submitCustomSym();
    }
  });

  $("save-draft-btn").onclick = () => commitUnit("未確認", false);
  $("hold-btn").onclick = () => commitUnit("保留", false);
  $("fix-btn").onclick = () => commitUnit("修正要", false);
  $("ok-btn").onclick = () => commitUnit("照合済み", true);
  $("prev-btn").onclick = () => stepUnit(-1);
  $("next-btn").onclick = () => stepUnit(1);

  $("filter").onchange = () => {
    state.filter = $("filter").value;
    renderDrawer();
    const b = currentBook();
    if (b) {
      const vis = visibleUnits(b);
      const vIdx = vis.findIndex(x => x.id === state.unitId);
      $("prev-btn").disabled = !vis.length || vIdx === 0;
      $("next-btn").disabled = !vis.length || vIdx === vis.length - 1;
    }
  };
  $("next-pending-btn").onclick = () => {
    $("drawer").close();
    jumpNextPending();
  };
  $("next-warn-btn").onclick = () => {
    $("drawer").close();
    jumpNextWarn();
  };
  $("export-btn").onclick = exportResults;
  $("done-export-btn").onclick = exportResults;
  $("done-close-btn").onclick = () => {
    const b = currentBook();
    state.dismissedDoneFor = b ? b.book : "__closed__";
    $("done-banner").hidden = true;
  };
  $("update-app-btn").onclick = updateApp;
  $("clear-pack-btn").onclick = async () => {
    const note = state.snippets.length ? "（カスタム挿入ボタンは保持されます）" : "";
    if (!confirm(`端末内に保存されているパックと編集履歴をすべて消去しますか？${note}`)) return;
    await dbClearPackData();
    state.pack = null;
    state.edits = {};
    state.bookId = null;
    state.unitId = null;
    state.imgScrollX = {};
    state.lastExportAt = null;
    state.lastExportMs = 0;
    state.lastExportCount = 0;
    state.exportHistory = [];
    state.dismissedDoneFor = null;
    $("drawer").close();
    renderCurrentUnit();
    showToast("端末内データを消去しました");
  };

  setupSplitter();
  setupPdfRuler();
}

// ---------------- 初期化 & Service Worker ----------------
let swReg = null;
let swReloading = false;

async function updateApp() {
  if (state.dirtyEdit) {
    showToast("未保存の入力があります。保存してから更新してください。", true);
    return;
  }
  if (navigator.onLine === false) {
    showToast("オフラインのため更新できません。オンライン時に実行してください。", true);
    return;
  }
  const btn = $("update-app-btn");
  btn.disabled = true;
  btn.textContent = "確認中…";
  try {
    const probe = await fetch("./sw.js", { cache: "no-store" });
    if (!probe.ok) throw new Error(`HTTP ${probe.status}`);
    if (swReg) {
      await swReg.update().catch(() => {});
    }
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k.startsWith("proofread-mobile-")).map(k => caches.delete(k)));
    }
    showToast("最新UIを読み込みます…");
    setTimeout(() => location.reload(), 200);
  } catch (err) {
    btn.disabled = false;
    btn.textContent = "アプリを更新";
    showToast("更新確認に失敗しました（端末内データは保持されています）: " + err.message, true);
  }
}

async function registerSW() {
  $("app-version").textContent = `アプリ版: ${APP_VERSION}（端末内のパック・編集データは更新後も保持されます）`;
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (swReloading || state.dirtyEdit) return;
    swReloading = true;
    location.reload();
  });
  try {
    swReg = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
    $("pwa-status").textContent = `オフライン起動キャッシュ有効 (${APP_VERSION})`;
  } catch {
    $("pwa-status").textContent = `HTTPSで開くとホーム画面追加・オフライン起動が有効になります (${APP_VERSION})`;
  }
}

async function init() {
  try {
    const savedSet = localStorage.getItem(MANUAL_ANS_SET_KEY);
    if (savedSet && MANUAL_SYMBOL_SETS[savedSet]) {
      state.manualSymSet = savedSet;
      state.manualSymSetUserChosen = true;
    }
  } catch {}
  bindEvents();
  registerSW();
  try {
    const [pack, edits, meta, snippets] = await Promise.all([
      dbGet("pack"),
      dbGet("edits"),
      dbGet("meta"),
      dbGet("snippets")
    ]);
    state.snippets = normalizeSnippets(snippets);
    if (meta) {
      state.bookId = meta.bookId || null;
      state.unitId = meta.unitId || null;
      state.layout = meta.layout || "split";
      state.splitPct = meta.splitPct || 45;
      state.scale = meta.scale || 100;
      state.imgScrollX = normalizeImgScrollXMap(meta.imgScrollX);
      state.lastExportAt = meta.lastExportAt || null;
      state.lastExportMs = meta.lastExportMs || 0;
      state.lastExportCount = meta.lastExportCount || 0;
      state.exportHistory = Array.isArray(meta.exportHistory) ? meta.exportHistory : [];
      state.hlMode = !!meta.hlMode;
      state.rulerMode = !!meta.rulerMode;
      if (Number.isFinite(meta.rulerPct) && meta.rulerPct >= 4 && meta.rulerPct <= 92) state.rulerPct = meta.rulerPct;
      if (TTS_RATES.includes(meta.ttsRate)) state.ttsRate = meta.ttsRate;
    }
    if (pack && pack.schema === PACK_SCHEMA) {
      state.pack = pack;
      state.edits = edits || {};
    }
  } catch (err) {
    showToast("保存データの復元に失敗しました: " + err.message, true);
  }
  applyLayout();
  applyVisualAids();
  renderCustomSnippets();
  renderCurrentUnit();
}

init();
