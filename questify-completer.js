// @description ทำเควสต์ Discord และติดตามความคืบหน้าบนเดสก์ท็อปและมือถือ พร้อมการจัดเรียงตาม Orb, ความคืบหน้า, ETA และกระดานเควสต์
// @version 3.2.0
// @author pyoid, Toxin.Zero (อ้างอิงจาก Questify ของ Equicord โดย Etorix)
// @permissions discord http
// @enabled false

// การติดตามเควสต์ใช้คำขอแบบอ่านอย่างเดียวและยังใช้งานได้ขณะล็อกระบบอัตโนมัติ
// ระบบอัตโนมัติด้านความคืบหน้าและการรับรางวัลอัตโนมัติจะถูกปิดไว้
// จนกว่าคุณจะยอมรับความเสี่ยงของบัญชีอย่างชัดเจน

// สิทธิ์การใช้งาน:
//   discord  อ่านข้อมูลเควสต์และส่งคำสั่งดำเนินการเควสต์ผ่านเซสชันไคลเอนต์ Discord ที่ยืนยันตัวตนแล้ว
//   http     จำเป็นเฉพาะเควสต์ประเภท activity-achievement ความคืบหน้าจะถูกรายงาน
//            ไปยังเซิร์ฟเวอร์ของกิจกรรมนั้นที่ <numeric app id>.discordsays.com
//            App ID และเส้นทาง endpoint จะถูกตรวจสอบก่อนทุกคำขอ ไม่มีการใช้โฮสต์อื่นโดยพลการ
//
// ความเสี่ยง: Discord อาจเตือนหรือดำเนินการกับบัญชีที่ทำเควสต์ด้วยปลั๊กอิน
// หรือสคริปต์ การดำเนินการเควสต์อัตโนมัติอาจละเมิดกฎของ Discord
// ใช้ปลั๊กอินนี้ด้วยความเสี่ยงของคุณเอง การยอมรับระบบอัตโนมัติปิดอยู่โดยค่าเริ่มต้น

"use strict";

const VERSION = "3.2.0";
const TAG = "[questify-completer]";
const ICON = "res://ic_mana_quests_missions";
const MOBILE = phoenix.platform === "android" || phoenix.platform === "ios";
const LOCATION = MOBILE ? 12 : 11;
const MAX_BOARD_QUESTS = 100;
const MAX_RATE_LIMIT_WAIT = 600;
const RETRY_FAILED_AFTER = 60 * 60 * 1000;
const TINT_RUNNING = 0xff23a55a;
const TINT_CLAIM = 0xfff0b232;
const KINDS = {
  WATCH_VIDEO: "video",
  WATCH_VIDEO_ON_MOBILE: "video",
  PLAY_ACTIVITY: "activity",
  ACHIEVEMENT_IN_ACTIVITY: "activity",
  PLAY_ON_DESKTOP: "play",
  PLAY_ON_XBOX: "play",
  PLAY_ON_PLAYSTATION: "play",
  STREAM_ON_DESKTOP: "stream",
};
const TASK_ORDER = [
  ...(MOBILE ? ["WATCH_VIDEO_ON_MOBILE", "WATCH_VIDEO"] : ["WATCH_VIDEO", "WATCH_VIDEO_ON_MOBILE"]),
  "PLAY_ACTIVITY",
  "ACHIEVEMENT_IN_ACTIVITY",
  "PLAY_ON_DESKTOP",
  "PLAY_ON_XBOX",
  "PLAY_ON_PLAYSTATION",
  "STREAM_ON_DESKTOP",
];
const KIND_LABEL = {
  video: "🎬 วิดีโอ",
  play: "🎮 เกม",
  activity: "🕹️ กิจกรรม",
  stream: "📡 สตรีม",
  unsupported: "❓ อื่นๆ",
};
const TYPE_SETTING = { video: "วิดีโอ", play: "เกม", activity: "กิจกรรม" };
const CARD_ICON = {
  running: "▶️",
  queued: "⏳",
  waiting: "⏸️",
  stopped: "⏹️",
  failed: "⚠️",
  skipped: "▫️",
  completed: "✅",
  done: "✅",
  claimed: "☑️",
};
const SNOWFLAKE = /^[1-9]\d{4,19}$/;
const ACTIVITY_PATHS = new Set([
  "/.proxy/acf/authorize",
  "/.proxy/acf/quest/progress",
]);

const log = phoenix.log;
const ui = phoenix.ui;

// การตั้งค่า

const S = phoenix.settings.define({
  risk: {
    type: "notice",
    variant: "danger",
    title: "ความเสี่ยงของบัญชี",
    description:
      "Discord อาจเตือนหรือดำเนินการกับบัญชีที่ทำเควสต์อัตโนมัติ " +
      "การติดตามเควสต์ยังทำงานได้ขณะล็อก ระบบอัตโนมัติด้านความคืบหน้าและการรับรางวัลอัตโนมัติต้องยอมรับข้อตกลงด้านล่างก่อน",
  },
  unlocked: {
    type: "switch",
    title: "ฉันเข้าใจความเสี่ยง — เปิดใช้งานระบบอัตโนมัติ",
    description: "ปิด: Questify ติดตามเควสต์ด้วยคำขอแบบอ่านอย่างเดียว เปิด: ระบบอัตโนมัติของเควสต์และการรับรางวัลอัตโนมัติอาจทำงาน",
    default: false,
    onChange(value) {
      if (value) {
        resume();
        reingest();
      } else {
        stopAll("automation locked");
      }
    },
  },
  autoComplete: {
    type: "switch",
    title: "ทำเควสต์ที่เข้าเกณฑ์อัตโนมัติ",
    description: "เพิ่มเควสต์ที่เข้าเกณฑ์เข้าคิวอัตโนมัติเมื่อปรากฏ ปิดเพื่อเริ่มเควสต์ด้วยตนเองจากกระดาน",
    default: true,
    onChange(value) {
      if (!value) pauseQueuedForManualMode();
      else reingest();
    },
  },
  autoEnroll: {
    type: "switch",
    title: "รับเควสต์อัตโนมัติ",
    description: "รับเควสต์ที่เข้าเกณฑ์ที่ยังไม่ได้ลงทะเบียน",
    default: false,
    onChange() { reingest(); },
  },
  types: {
    type: "multiselect",
    title: "ประเภทเควสต์",
    description: "วิดีโอเป็นประเภทที่เชื่อถือได้มากที่สุด เควสต์เกมอาจนับเฉพาะเมื่อเกมกำลังทำงานจริงและ Discord รองรับอุปกรณ์นั้น เควสต์กิจกรรมจะอนุญาตแอปกิจกรรมชั่วคราวแล้วลบสิทธิ์นั้นออก เควสต์สตรีมต้องใช้เซสชัน Go Live จริงที่มีผู้ชม",
    options: [
      { value: "video", label: "วิดีโอ" },
      { value: "play", label: "เกม (เดสก์ท็อปและคอนโซล)" },
      { value: "activity", label: "กิจกรรม" },
    ],
    default: ["video"],
    onChange() { reingest(); },
  },
  rewards: {
    type: "multiselect",
    title: "ตัวกรองรางวัล",
    description: "เพิ่มเฉพาะเควสต์ที่มีรางวัลประเภทเหล่านี้เข้าคิวอัตโนมัติ ไม่เลือกเพื่ออนุญาตรางวัลทุกประเภท",
    options: [
      { value: "4", label: "Orbs" },
      { value: "3", label: "ของสะสม" },
      { value: "2", label: "ไอเทมในเกม" },
      { value: "1", label: "โค้ด" },
      { value: "5", label: "Nitro trials" },
    ],
    default: ["4", "3", "2", "1", "5"],
    onChange() { reingest(); },
  },
  questSort: {
    type: "select",
    title: "ลำดับความสำคัญของรายการเควสต์",
    description: "เวลาจัดเรียงตามวันหมดอายุที่เร็วที่สุด Orb Value จัดเรียงตามรางวัล Orb สูงสุดก่อน รายการที่เท่ากันและเควสต์ที่ไม่มี Orb จะจัดเรียงตามวันหมดอายุ",
    options: [
      { value: "time", label: "เวลาก่อน" },
      { value: "orbs", label: "มูลค่า Orb" },
    ],
    default: "time",
    onChange() {
      sortQueue();
      redraw();
      refreshButtons(true);
    },
  },
  videoPace: {
    type: "select",
    title: "จังหวะวิดีโอ",
    description: "เรียลไทม์รายงานความคืบหน้าอย่างระมัดระวัง Catch up ใช้เวลาที่ผ่านไปสำหรับเควสต์ที่รับแล้ว",
    options: [
      { value: "real", label: "เรียลไทม์" },
      { value: "catchup", label: "ตามให้ทัน" },
    ],
    default: "real",
  },
  claim: {
    type: "switch",
    title: "รับรางวัลอัตโนมัติ",
    description: "พยายามรับเควสต์หลังจาก Discord ยืนยันว่าเสร็จสิ้น ต้องจัดการ captcha ใน Discord",
    default: false,
    onChange() { reingest(); },
  },
  showClaimed: {
    type: "switch",
    title: "แสดงเควสต์ที่รับแล้ว",
    description: "รวมเควสต์ที่ Discord รายงานว่ารับแล้วในกระดาน",
    default: false,
    onChange() { redraw(); },
  },
  scanEvery: {
    type: "number",
    title: "รีเฟรชเควสต์อัตโนมัติ (นาที)",
    description: "0 ปิดการรีเฟรชอัตโนมัติเป็นระยะ รองรับค่าตั้งแต่ 5 ถึง 360 hook การตอบกลับ Quests ของ Discord ยังทำงานอยู่",
    default: 30,
    onChange() { restartBackground(); },
  },
  headerButton: {
    type: "switch",
    title: "ปุ่ม Quests ในส่วนหัวแชท",
    description: "เปิดกระดานเควสต์ สีเขียวขณะมีเควสต์ทำงาน และสีทองเมื่อมีรางวัลให้รับ",
    default: true,
    onChange() { mountHeaderButton(); },
  },
  nowPlaying: {
    type: "switch",
    title: "แผงกำลังเล่น (เดสก์ท็อป)",
    description: "แสดงเควสต์ที่กำลังทำงาน ความคืบหน้า และทางลัดหยุดเหนือแถวบัญชี",
    default: true,
    onChange() { paintNowPlaying(true); },
  },
  notifications: {
    type: "switch",
    title: "การแจ้งเตือน",
    description: "แจ้งเตือนเมื่อเควสต์ปรากฏ เสร็จสิ้น ล้มเหลว หรือต้องการความสนใจจากคุณ",
    default: true,
  },
  board: {
    type: "button",
    title: "เปิดกระดานเควสต์",
    onPress() { openBoard(); },
  },
});

// สถานะ

let generation = 0;
let userId = null;
let isNitro = false;
let unloaded = false;
let hasSnapshot = false;
let lastUpdated = 0;
let blockedUntil = 0;
let halted = null;
let internalQuestListRequests = 0;

const entries = new Map();
const latest = new Map();
let queue = [];
let activeRun = null;
let activeScan = null;
let activeClaimBatch = null;
const claimJobs = new Set();

let headerHandle = null;
let panelHandle = null;
let pageHandle = null;
let commandHandle = null;
let responseHandle = null;
let backgroundGeneration = 0;
let lastPaint = 0;

// ตัวช่วยป้องกันข้อผิดพลาด

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asObject(value) {
  return isObject(value) ? value : {};
}

function safeNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function safeText(value, fallback = "") {
  if (value === null || value === undefined) return fallback;
  const text = String(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  return text ? text.replace(/@/g, "@\u200b") : fallback;
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function questId(quest) {
  const id = quest && quest.id;
  return id === null || id === undefined ? "" : String(id);
}

function questName(quest) {
  const config = asObject(quest && quest.config);
  const messages = asObject(config.messages);
  return safeText(messages.quest_name, questId(quest) || "เควสต์ไม่มีชื่อ");
}

function userStatus(quest) {
  return asObject(quest && quest.user_status);
}


function taskMap(quest) {
  const config = asObject(quest && quest.config);
  const taskConfig = asObject(config.task_config_v2);
  return asObject(taskConfig.tasks);
}

function rewardList(quest) {
  const config = asObject(quest && quest.config);
  const rewardConfig = asObject(config.rewards_config);
  return Array.isArray(rewardConfig.rewards) ? rewardConfig.rewards : [];
}

function expiryMs(quest) {
  const config = asObject(quest && quest.config);
  const raw = config.expires_at;
  if (raw === null || raw === undefined || raw === "") return Infinity;

  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return Infinity;
    return raw < 1e12 ? raw * 1000 : raw;
  }

  if (typeof raw === "string") {
    const value = raw.trim();
    if (!value) return Infinity;
    if (/^\d{10,13}$/.test(value)) {
      const number = Number(value);
      if (!Number.isFinite(number) || number <= 0) return Infinity;
      return value.length <= 10 ? number * 1000 : number;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : Infinity;
  }

  return Infinity;
}

function progressOf(status, taskName) {
  const progress = asObject(status && status.progress);
  const taskProgress = asObject(progress[taskName]);
  return Math.max(0, safeNumber(taskProgress.value, 0));
}

function formatNumber(value) {
  const rounded = Math.round(Math.max(0, safeNumber(value, 0)));
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatDuration(seconds) {
  const value = Math.max(0, Math.floor(safeNumber(seconds, 0)));
  const days = Math.floor(value / 86400);
  const hours = Math.floor((value % 86400) / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days}วัน ${hours}ชม.` : `${days}วัน`;
  if (hours > 0) return minutes > 0 ? `${hours}ชม. ${minutes}นาที` : `${hours}ชม.`;
  if (minutes > 0) return `${minutes}นาที`;
  return `${value}วิ`;
}

function clock(seconds) {
  const value = Math.max(0, safeNumber(seconds, 0));
  return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
}

function progressPercent(entry) {
  const target = safeNumber(entry && entry.target, 0);
  const done = safeNumber(entry && entry.done, 0);
  return target > 0 ? Math.max(0, Math.min(100, Math.floor((done / target) * 100))) : 0;
}

function progressBar(entry, width = 12) {
  const count = Math.round((progressPercent(entry) / 100) * width);
  return "▰".repeat(count) + "▱".repeat(width - count);
}

function formatElapsedLabel(quest) {
  const deadline = expiryMs(quest);
  if (!Number.isFinite(deadline)) return "วันหมดอายุ: ไม่ระบุ";
  const secondsLeft = Math.floor((deadline - Date.now()) / 1000);
  if (secondsLeft <= 0) return "หมดอายุแล้ว";
  return `สิ้นสุดใน ${formatDuration(secondsLeft)}`;
}

// การจัดเก็บต่อบัญชีและการจัดเรียง Orb

function storageKey(name) {
  return `${name}:${userId || "unassigned"}`;
}

function getIgnored() {
  const value = phoenix.storage.get(storageKey("ignored"));
  return Array.isArray(value) ? value.map(String) : [];
}

function setIgnored(value) {
  phoenix.storage.set(storageKey("ignored"), Array.from(new Set(value.map(String))));
}

function getStats() {
  const saved = asObject(phoenix.storage.get(storageKey("stats")));
  return {
    completed: Math.max(0, safeNumber(saved.completed, 0)),
    claimed: Math.max(0, safeNumber(saved.claimed, 0)),
    orbs: Math.max(0, safeNumber(saved.orbs, 0)),
  };
}

function bumpStats(field, amount = 1) {
  const stats = getStats();
  if (!Object.prototype.hasOwnProperty.call(stats, field)) return;
  stats[field] = Math.max(0, safeNumber(stats[field], 0) + safeNumber(amount, 0));
  phoenix.storage.set(storageKey("stats"), stats);
}

function orbAmount(quest) {
  let total = 0;

  for (const reward of rewardList(quest)) {
    const type = safeNumber(reward && reward.type, -1);
    const base = Math.max(0, safeNumber(reward && reward.orb_quantity, 0));
    const premium = Math.max(0, safeNumber(reward && reward.premium_orb_quantity, 0));
    let amount = isNitro && premium > 0 ? premium : base;

    if (amount <= 0 && type === 4) {
      const label = safeText(asObject(reward && reward.messages).name);
      const match = /([\d][\d,]*)\s*orbs?\b/i.exec(label);
      if (match) amount = Math.max(0, safeNumber(match[1].replace(/,/g, ""), 0));
    }

    total += amount;
  }

  return total;
}

function rewardLine(quest) {
  const orbs = orbAmount(quest);
  const other = rewardList(quest)
    .map(reward => safeText(asObject(reward && reward.messages).name))
    .filter(Boolean)
    .filter(name => !/^\s*[\d,]+\s*orbs?\s*$/i.test(name));

  const result = [];
  if (orbs > 0) result.push(`🔮 ${formatNumber(orbs)} Orbs`);
  if (other.length) result.push(`🎁 ${other.slice(0, 2).join(", ")}`);
  return result.join(" · ");
}

function compareText(left, right) {
  const a = String(left ?? "").toLowerCase();
  const b = String(right ?? "").toLowerCase();
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareExpiry(left, right) {
  const a = expiryMs(left);
  const b = expiryMs(right);
  if (a < b) return -1;
  if (a > b) return 1;
  return compareText(questName(left), questName(right)) || compareText(questId(left), questId(right));
}

// Orb Value: เควสต์ที่จ่าย Orb ก่อน เรียงจากมากไปน้อย รายการที่เท่ากันใช้วันหมดอายุ
// เควสต์ที่ไม่มี Orb จะอยู่หลังสุดและจัดเรียงตามวันหมดอายุ

function compareQuestPriority(left, right) {
  if (S.questSort === "orbs") {
    const a = orbAmount(left);
    const b = orbAmount(right);
    if (a > 0 && b <= 0) return -1;
    if (b > 0 && a <= 0) return 1;
    if (a > 0 && b > 0 && a !== b) return b - a;
  }
  return compareExpiry(left, right);
}

function sortLabel() {
  return S.questSort === "orbs" ? "มูลค่า Orb" : "เวลาก่อน";
}

// การป้องกันบัญชี/เซสชัน

class Stopped extends Error {}
class Permanent extends Error {}

class HttpError extends Error {
  constructor(status, body, where) {
    const message = body && typeof body.message === "string" ? body.message : `HTTP ${status}`;
    super(where ? `${message} (${where})` : message);
    this.status = status;
    this.body = body;
  }
}

function makeOperation(options = {}) {
  return {
    generation,
    userId,
    cancelled: false,
    readOnly: !!options.readOnly,
    cleanup: !!options.cleanup,
  };
}

function operationIsLive(operation) {
  if (!operation) return !unloaded;
  return (!unloaded || operation.cleanup) &&
    (!halted || operation.cleanup) &&
    !operation.cancelled &&
    operation.generation === generation &&
    operation.userId === userId &&
    (operation.readOnly || operation.cleanup || !!S.unlocked);
}

async function checkOperation(operation) {
  if (!operationIsLive(operation)) throw new Stopped("operation no longer belongs to the active account");

  let me = null;
  try {
    me = await phoenix.discord.me();
  } catch (error) {
    if (!operationIsLive(operation)) throw new Stopped();
    throw new Error(`could not verify the active account: ${String(error)}`);
  }

  if (!me || !me.id) throw new Stopped("no signed-in account is available");

  const actualId = String(me.id);
  if (actualId !== operation.userId) {
    resetForAccount(actualId);
    throw new Stopped("the active Discord account changed");
  }

  if (!operationIsLive(operation)) throw new Stopped();
  return me;
}

async function sleepChecked(milliseconds, operation) {
  let remaining = Math.max(0, safeNumber(milliseconds, 0));
  while (remaining > 0) {
    if (operation && !operationIsLive(operation)) throw new Stopped();
    const slice = Math.min(remaining, 2000);
    await phoenix.sleep(slice);
    remaining -= slice;
  }
  if (operation && !operationIsLive(operation)) throw new Stopped();
}

function formatHttpError(error) {
  return error && error.message ? error.message : String(error);
}

function ownerOf(statuses) {
  if (userId === null) return "unknown";
  const ids = statuses
    .map(status => status && status.user_id)
    .filter(id => id !== null && id !== undefined)
    .map(String);
  if (ids.some(id => id !== userId)) return "other";
  return ids.length ? "mine" : "unknown";
}

function listOwner(quests) {
  return ownerOf((Array.isArray(quests) ? quests : []).map(userStatus));
}

function haltForAuth(path) {
  if (halted) return;
  halted = "หยุดหลัง Discord ตอบ 401 (ไม่ได้รับอนุญาต) กด Refresh หรือ Start เพื่อลองอีกครั้ง";
  log.error(TAG, `401 on ${path}; halting all quest automation`);
  stopAll("401");
  say("หยุดระบบอัตโนมัติเควสต์", "Discord ตอบ 401 (ไม่ได้รับอนุญาต) จะไม่มีการส่งอะไรอีกจนกว่าคุณจะกด Refresh หรือ Start");
}

function resume() {
  if (halted) {
    halted = null;
    log.info(TAG, "resumed after a 401 halt");
  }
}

// ตัวห่อ Discord API

async function api(method, path, body, operation, options = {}) {
  const attempts = Math.max(1, Math.min(6, Math.floor(safeNumber(options.attempts, method === "GET" ? 3 : 1))));
  const retryNetwork = method === "GET" || options.retryNetwork === true;
  const retryServerErrors = method === "GET" || options.retryServerErrors === true;
  const retryRateLimits = options.retryRateLimits !== false;
  let delay = 1500;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (operation) await checkOperation(operation);

    let response;
    try {
      if (method === "GET") {
        const isQuestList = path.split("?", 1)[0] === "/quests/@me";
        if (isQuestList) internalQuestListRequests++;
        try {
          response = await phoenix.discord.get(path);
        } finally { if (isQuestList) internalQuestListRequests--;
        }
      } else if (method === "DELETE") {
        response = await phoenix.discord.delete(path);
      } else if (method === "POST") {
        response = await phoenix.discord.post(path, body ?? {});
      } else {
        throw new Error(`unsupported Discord request method: ${method}`);
      }
    } catch (error) {
      if (operation && !operationIsLive(operation)) throw new Stopped();
      if (!retryNetwork || attempt >= attempts) throw error;
      log.warn(TAG, `network error on ${path}; retry ${attempt}/${attempts - 1}`, String(error));
      await sleepChecked(delay + rand(0, 800), operation);
      delay = Math.min(delay * 2, 30000);
      continue;
    }

    if (operation) await checkOperation(operation);

    let json = null;
    try {
      json = response && typeof response.json === "function" ? response.json() : null;
    } catch (_) {
      json = null;
    }

    if (response && response.ok) {
      if (operation && path.startsWith("/quests/") && ownerOf([asObject(json).user_status ?? json]) === "other") {
        log.warn(TAG, `${path} answered for another account; stopping until the switch settles`);
        stopAll("reply for another account");
        throw new Stopped();
      }
      return json ?? {};
    }

    const status = response ? response.status : 0;
    if (status === 401) {
      haltForAuth(path);
      throw new Permanent("Discord answered 401 (unauthorized), so all quest automation stopped");
    }

    if (status === 429) {
      const retryAfter = Math.max(1, safeNumber(asObject(json).retry_after, 5));
      if (options.onRateLimit) options.onRateLimit(retryAfter);
      if (!retryRateLimits || attempt >= attempts || retryAfter > MAX_RATE_LIMIT_WAIT) {
        throw new HttpError(429, json, path);
      }
      log.warn(TAG, `rate-limited on ${path}; waiting ${formatDuration(retryAfter)}`);
      await sleepChecked(retryAfter * 1000 + rand(250, 1200), operation);
      continue;
    }

    if (status >= 500 && retryServerErrors && attempt < attempts) {
      log.warn(TAG, `server error ${status} on ${path}; retry ${attempt}/${attempts - 1}`);
      await sleepChecked(delay + rand(0, 800), operation);
      delay = Math.min(delay * 2, 30000);
      continue;
    }

    throw new HttpError(status, json, path);
  }

  throw new Error(`request failed after ${attempts} attempts`);
}

const get = (path, operation, options) => api("GET", path, null, operation, options);
const post = (path, body, operation, options) => api("POST", path, body, operation, options);
const del = (path, operation, options) => api("DELETE", path, null, operation, options);

// การเลือกงานเควสต์และสถานะ

function pickTask(quest) {
  const tasks = taskMap(quest);
  const present = TASK_ORDER.filter(name => {
    const task = asObject(tasks[name]);
    return Object.prototype.hasOwnProperty.call(tasks, name) && safeNumber(task.target, 0) > 0;
  });

  const selected = present.find(name => (S.types || []).includes(KINDS[name]));
  const chosen = selected || present[0];

  if (chosen) {
    return {
      name: chosen,
      kind: KINDS[chosen] || "unsupported",
      target: Math.max(0, safeNumber(asObject(tasks[chosen]).target, 0)),
    };
  }

  const first = Object.keys(tasks)[0];
  if (!first) return null;
  return {
    name: first,
    kind: KINDS[first] || "unsupported",
    target: Math.max(0, safeNumber(asObject(tasks[first]).target, 0)),
  };
}

function applicationIdFor(quest, taskName) {
  const tasks = taskMap(quest);
  const task = asObject(tasks[taskName]);
  const applications = Array.isArray(task.applications) ? task.applications : [];
  const fromTask = applications.length ? asObject(applications[0]).id : null;
  const config = asObject(quest && quest.config);
  const fallback = asObject(config.application).id;
  const id = fromTask ?? fallback;
  return id === null || id === undefined ? null : String(id);
}

function rewardAllowed(quest) {
  const allowed = Array.isArray(S.rewards) ? S.rewards : [];
  if (!allowed.length) return true;
  const types = rewardList(quest).map(reward => String(safeNumber(reward && reward.type, -1)));
  return types.length === 0 || types.some(type => allowed.includes(type));
}

function isActive(entry) {
  return !!entry && (entry.state === "running" || entry.state === "queued");
}

function entryIsCurrent(entry) {
  return !!entry && entry.generation === generation && entry.userId === userId;
}

function questStatusLabel(quest) {
  const status = userStatus(quest);
  if (status.claimed_at) return "รับแล้ว";
  if (status.completed_at) return "พร้อมรับรางวัล";
  if (expiryMs(quest) < Date.now()) return "หมดอายุแล้ว";
  return status.enrolled_at ? "กำลังดำเนินการ" : "ยังไม่รับ";
}

function skipReason(quest, picked, manual) {
  const status = userStatus(quest);
  const reason = (code, text) => ({ code, text });

  if (status.claimed_at) return reason("claimed", "รับแล้ว");
  if (status.completed_at) return reason("completed", "พร้อมรับรางวัล");
  if (expiryMs(quest) < Date.now()) return reason("expired", "เควสต์หมดอายุแล้ว");
  if (getIgnored().includes(questId(quest))) return reason("ignored", "ข้ามโดยคุณ");
  if (!picked) return reason("unsupported", "ไม่พบงานที่รองรับ");
  if (picked.kind === "unsupported") return reason("unsupported", `งานที่ไม่รองรับ (${picked.name})`);
  if (safeNumber(picked.target, 0) <= 0) return reason("unsupported", "เป้าหมายงานหายไปหรือไม่ถูกต้อง");
  if (picked.kind === "stream") return reason("stream", "เควสต์สตรีม: ใช้เซสชัน Go Live จริงที่มีผู้ชม");
  if (!manual && !rewardAllowed(quest)) return reason("filtered", "ประเภทรางวัลถูกกรองในการตั้งค่า");
  if (!Array.isArray(S.types) || !S.types.includes(picked.kind)) {
    return reason("typeOff", `เปิด ${TYPE_SETTING[picked.kind] || "ประเภทงานนี้"} ในประเภทเควสต์`);
  }
  if (!status.enrolled_at && !S.autoEnroll && !manual) return reason("notAccepted", "ยังไม่ได้รับ");
  return null;
}

function makeEntry(quest, picked, reason, previous, manual) {
  const status = userStatus(quest);
  const finished = !!status.completed_at;
  const claimed = !!status.claimed_at;
  const state = claimed ? "claimed" : finished ? "completed" : reason ? "skipped" : "queued";
  const taskName = picked ? picked.name : "?";

  return {
    id: questId(quest),
    name: questName(quest),
    kind: picked ? picked.kind : "unsupported",
    task: taskName,
    target: picked ? picked.target : 0,
    done: finished && picked ? picked.target : progressOf(status, taskName),
    eta: null,
    generation,
    userId,
    cancelled: false,
    manual: !!manual || !!(previous && previous.manual),
    state,
    reason: reason ? reason.code : null,
    error: claimed || finished ? null : reason ? reason.text : null,
    permanent: false,
    failedAt: previous ? previous.failedAt || 0 : 0,
    finishedAt: previous ? previous.finishedAt || 0 : 0,
    claimTried: previous ? !!previous.claimTried : false,
    claimError: claimed ? null : previous ? previous.claimError || null : null,
    startedAt: previous ? previous.startedAt || 0 : 0,
  };
}

// การจัดเรียงและคิว

function sortQueue() {
  queue = Array.from(new Set(queue)).filter(id => {
    const entry = entries.get(id);
    return entry && entry.state === "queued" && entryIsCurrent(entry);
  });

  queue.sort((leftId, rightId) => {
    const left = latest.get(leftId);
    const right = latest.get(rightId);
    return compareQuestPriority(left, right) || compareText(leftId, rightId);
  });
}

function sortEntries(list) {
  return list.sort((left, right) => {
    return compareQuestPriority(latest.get(left.id), latest.get(right.id)) || compareText(left.id, right.id);
  });
}

function removeFromQueue(id) {
  queue = queue.filter(value => value !== id);
}

function queueEntry(entry, manual = false) {
  if (!entry || !entryIsCurrent(entry) || !S.unlocked) return false;
  if (!manual && !S.autoComplete) return false;
  if (activeRun && activeRun.id === entry.id) return true;
  entry.state = "queued";
  entry.manual = !!manual || !!entry.manual;
  entry.cancelled = false;
  entry.error = null;
  if (!queue.includes(entry.id)) queue.push(entry.id);
  sortQueue();
  return true;
}

function pauseQueuedForManualMode() {
  for (const id of queue) {
    const entry = entries.get(id);
    if (entry && entry.state === "queued" && !entry.manual) {
      entry.state = "skipped";
      entry.reason = "start";
      entry.error = "พร้อมเริ่มด้วยตนเอง";
    }
  }
  queue = queue.filter(id => entries.get(id) && entries.get(id).state === "queued");
  refreshButtons(true);
  redraw();
}

// การนำเข้าสแนปช็อตเควสต์

function ingest(quests, options = {}) {
  if (!Array.isArray(quests)) return;
  const manual = !!options.manual;
  const now = Date.now();

  for (const quest of quests) {
    const id = questId(quest);
    if (!id || !isObject(quest)) continue;

    latest.set(id, quest);
    const previous = entries.get(id);
    const serverStatus = userStatus(quest);

    if (serverStatus.claimed_at || serverStatus.completed_at) {
      if (previous && isActive(previous)) previous.cancelled = true;
      const picked = pickTask(quest);
      const entry = makeEntry(quest, picked, null, previous, false);
      entry.state = serverStatus.claimed_at ? "claimed" : "completed";
      entry.done = picked ? picked.target : entry.done;
      entries.set(id, entry);
      removeFromQueue(id);

      if (serverStatus.completed_at && S.unlocked && S.claim && !entry.claimTried) {
        entry.claimTried = true;
        autoClaim(quest, entry);
      }
      continue;
    }

    // อย่าแทนที่ตัวทำงานที่กำลังทำงานอยู่จากการรีเฟรชพื้นหลัง อัปเดตเฉพาะ
    // สแนปช็อตล่าสุดของ Discord ตัวทำงานจะอ่านอีกครั้งหลังแต่ละคำขอ

    if (previous && previous.state === "running" && entryIsCurrent(previous)) {
      previous.name = questName(quest);
      previous.done = Math.max(previous.done, progressOf(serverStatus, previous.task));
      continue;
    }

    if (previous && previous.state === "failed" && !manual) {
      if (previous.permanent || now - (previous.failedAt || 0) < RETRY_FAILED_AFTER) {
        previous.done = Math.max(previous.done, progressOf(serverStatus, previous.task));
        continue;
      }
    }

    const picked = pickTask(quest);
    const reason = skipReason(quest, picked, manual);
    const entry = makeEntry(quest, picked, reason, previous, manual);
    entries.set(id, entry);

    if (!reason) {
      const keepManualQueue = !!(previous && previous.manual && previous.state === "queued");
      if (S.unlocked && (S.autoComplete || manual || keepManualQueue)) {
        queueEntry(entry, manual || keepManualQueue);
      } else {
        entry.state = "skipped";
        entry.reason = S.unlocked ? "start" : "locked";
        entry.error = S.unlocked ? "พร้อมเริ่ม" : "ระบบอัตโนมัติถูกล็อก";
      }
    } else {
      removeFromQueue(id);
    }
  }

  sortQueue();
  pump();
  refreshButtons(true);
}

function reingest() {
  if (!latest.size) return;
  ingest(Array.from(latest.values()));
}

// การรีเฟรชและการเปลี่ยนแปลงบัญชี

function resetForAccount(nextUserId) {
  const nextId = String(nextUserId || "");
  if (!nextId || nextId === userId) return;

  generation++;
  if (activeRun) activeRun.cancelled = true;
  if (activeClaimBatch) activeClaimBatch.cancelled = true;
  activeRun = null;
  activeClaimBatch = null;
  activeScan = null;
  queue = [];
  claimJobs.clear();
  entries.clear();
  latest.clear();
  userId = nextId;
  halted = null;
  isNitro = false;
  hasSnapshot = false;
  lastUpdated = 0;
  blockedUntil = Math.max(0, safeNumber(phoenix.storage.get(storageKey("blockedUntil")), 0));

  log.info(TAG, `active account changed; quest state reset for ${userId}`);
  refreshButtons(true);
  redraw();
}

async function syncAccount() {
  if (unloaded) return false;
  let me = null;
  try {
    me = await phoenix.discord.me();
  } catch (error) {
    log.warn(TAG, "could not read active account", String(error));
    return false;
  }

  if (unloaded || !me || !me.id) return false;
  const nextId = String(me.id);
  if (nextId !== userId) resetForAccount(nextId);

  const nextNitro = safeNumber(me.premium_type, 0) > 0;
  if (nextNitro !== isNitro) {
    isNitro = nextNitro;
    sortQueue();
    redraw();
  }
  return true;
}

function readBlockedUntil(data) {
  const raw = data && data.quest_enrollment_blocked_until;
  if (typeof raw !== "string") return;
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed) && parsed > Date.now()) {
    blockedUntil = Math.max(blockedUntil, parsed);
    phoenix.storage.set(storageKey("blockedUntil"), blockedUntil);
  }
}

function reconcileMissingQuests(presentIds) {
  for (const [id] of latest) {
    if (presentIds.has(id)) continue;
    const entry = entries.get(id);

    // อย่าทิ้งเควสต์ระหว่างที่ตัวทำงานยังดำเนินการอยู่ รายการที่หายไปอื่นๆ
    // เป็นข้อมูลเก่าเมื่อเทียบกับสแนปช็อตล่าสุดของ /quests/@me

    if (entry && entry.state === "running" && entryIsCurrent(entry)) continue;
    if (entry && entry.state === "claimed" && S.showClaimed) continue;

    removeFromQueue(id);
    entries.delete(id);
    latest.delete(id);
  }
}

async function performRefresh(operation, source, manual) {
  try {
    const data = await get("/quests/@me", operation, { attempts: 3 });
    if (!operationIsLive(operation)) return false;
    if (!isObject(data) || !Array.isArray(data.quests)) {
      throw new Error("Discord returned an unexpected quest-list format");
    }
    if (listOwner(data.quests) === "other") {
      log.info(TAG, `refresh (${source}): Discord answered for another account; snapshot ignored`);
      return false;
    }

    const previous = new Map(latest);
    readBlockedUntil(data);

    const normalized = [];
    const seen = new Set();
    for (const quest of data.quests) {
      const id = questId(quest);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      normalized.push(quest);
    }

    if (!operationIsLive(operation)) return false;

    if (hasSnapshot && S.notifications) {
      for (const quest of normalized) {
        const id = questId(quest);
        const oldQuest = previous.get(id);
        const oldStatus = userStatus(oldQuest);
        const newStatus = userStatus(quest);
        if (!oldQuest && !newStatus.completed_at && !newStatus.claimed_at) {
          notify("เควสต์ Discord ใหม่", questName(quest));
        } else if (oldQuest && !oldStatus.completed_at && newStatus.completed_at) {
          notify("เควสต์พร้อมรับรางวัล", questName(quest));
        }
      }
    }

    const presentIds = new Set(normalized.map(questId));
    ingest(normalized, { manual: !!manual });
    reconcileMissingQuests(presentIds);
    sortQueue();
    hasSnapshot = true;
    lastUpdated = Date.now();

    log.info(TAG, `refreshed ${normalized.length} quests (${source})`);
    refreshButtons(true);
    redraw();

    if (source === "manual" || source === "command") {
      ui.toast(`รีเฟรชรายการเควสต์แล้ว: ${normalized.length} เควสต์`);
    }
    return true;
  } catch (error) {
    if (operationIsLive(operation)) {
      log.warn(TAG, `quest refresh failed (${source})`, formatHttpError(error));
      if (source === "manual" || source === "command") {
        ui.toast(`รีเฟรชเควสต์ล้มเหลว: ${formatHttpError(error)}`);
      }
    }
    return false;
  }
}

async function refreshQuests(source = "manual", options = {}) {
  if (unloaded) return false;
  if (source === "manual" || source === "command") resume();
  if (halted) return false;
  const ready = await syncAccount();
  if (!ready || !userId) {
    if (source === "manual" || source === "command") ui.toast("บัญชี Discord ยังไม่พร้อม ลองอีกครั้งหลังไคลเอนต์โหลดเสร็จ");
    return false;
  }

  const scanGeneration = generation;
  if (activeScan && activeScan.generation === scanGeneration && activeScan.userId === userId) {
    return activeScan.promise;
  }

  const operation = makeOperation({ readOnly: true });
  const scan = {
    generation: operation.generation,
    userId: operation.userId,
    promise: null,
  };
  scan.promise = performRefresh(operation, source, !!options.manual).finally(() => {
    if (activeScan === scan) activeScan = null;
  });
  activeScan = scan;
  return scan.promise;
}

// การแจ้งเตือน

function notify(title, body) {
  if (!S.notifications || unloaded) return;
  try {
    ui.notify({
      title,
      body,
      durationMs: 6000,
      onPress() { openBoard(); },
    });
  } catch (error) {
    log.warn(TAG, "notification could not be displayed", String(error));
    try { ui.toast(body ? `${title}: ${body}` : title); } catch (_) {}
  }
}

function say(title, body) {
  notify(title, body);
}

// การลงทะเบียนและการรับรางวัล

function trafficMetadata(quest) {
  return {
    traffic_metadata_raw: quest.traffic_metadata_raw ?? null,
    traffic_metadata_sealed: quest.traffic_metadata_sealed ?? null,
  };
}

async function enrollQuest(quest, operation) {
  const id = questId(quest);
  const result = await post(`/quests/${id}/enroll`, {
    location: LOCATION,
    is_targeted: false,
    metadata_sealed: null,
    ...trafficMetadata(quest),
  }, operation, {
    attempts: 2,
    onRateLimit(wait) {
      blockedUntil = Math.max(blockedUntil, Date.now() + wait * 1000);
      phoenix.storage.set(storageKey("blockedUntil"), blockedUntil);
    },
  });

  const user = asObject(result && result.user_status);
  return result && result.enrolled_at ? result : user.enrolled_at ? user : user;
}

const CAPTCHA_HINT = "Discord ขอ captcha เปิดหน้าควบสต์ของ Discord เองแล้วรับรางวัลนี้ที่นั่น";

async function fetchQuestSnapshot(operation) {
  const data = await get("/quests/@me", operation, { attempts: 2 });
  if (!isObject(data) || !Array.isArray(data.quests)) return null;
  return data.quests;
}

async function claimQuest(quest, options = {}) {
  const id = questId(quest);
  if (!id) return "error";
  if (!S.unlocked) {
    if (!options.quiet) ui.toast("เปิดการยอมรับความเสี่ยงก่อนรับรางวัลอัตโนมัติ");
    return "locked";
  }

  const operation = options.operation || makeOperation();
  const jobKey = `${operation.userId}:${id}`;
  if (claimJobs.has(jobKey)) return "busy";
  if (!operationIsLive(operation)) return "stopped";
  claimJobs.add(jobKey);

  const entry = entries.get(id);
  if (entry) entry.claimTried = true;
  try {
    const config = asObject(quest.config);
    const rewardsConfig = asObject(config.rewards_config);
    const platforms = Array.isArray(rewardsConfig.platforms) ? rewardsConfig.platforms : [];
    const platform = platforms.length ? safeNumber(platforms[0], 0) : 0;

    const result = await post(`/quests/${id}/claim-reward`, {
      platform,
      location: LOCATION,
      is_targeted: false,
      metadata_raw: null,
      metadata_sealed: null,
      ...trafficMetadata(quest),
    }, operation, { attempts: 2 });

    if (!operationIsLive(operation)) throw new Stopped();

    let claimed = !!asObject(result).claimed_at || !!asObject(asObject(result).user_status).claimed_at;
    let updatedQuest = quest;

    let verificationUnavailable = false;
    if (!claimed) {
      try {
        const snapshot = await fetchQuestSnapshot(operation);
        if (snapshot) {
          const fresh = snapshot.find(item => questId(item) === id);
          if (fresh) {
            updatedQuest = fresh;
            latest.set(id, fresh);
            claimed = !!userStatus(fresh).claimed_at;
          }
        }
      } catch (verificationError) {
        if (verificationError instanceof Stopped) throw verificationError;
        verificationUnavailable = true;
        log.warn(TAG, `claim request for "${questName(quest)}" succeeded, but status verification failed`, formatHttpError(verificationError));
      }
    }

    if (claimed) {
      const resultStatus = asObject(result && result.user_status);
      const oldStatus = userStatus(updatedQuest);
      latest.set(id, { ...updatedQuest,
        user_status: {
          ...oldStatus,
          ...resultStatus,
          ...(asObject(result).claimed_at ? { claimed_at: result.claimed_at } : {}),
        },
      });
      if (entry) {
        entry.state = "claimed";
        entry.claimError = null;
      }
      bumpStats("claimed");
      bumpStats("orbs", orbAmount(quest));
      log.info(TAG, `claimed "${questName(quest)}"`);
      if (!options.quiet) ui.toast(orbAmount(quest) ? `รับแล้ว ${formatNumber(orbAmount(quest))} Orbs` : `รับแล้ว ${questName(quest)}`);
      return "ok";
    }

    if (entry) entry.claimError = verificationUnavailable
      ? "ส่งคำขอรับรางวัลแล้ว แต่ตรวจสอบสถานะล้มเหลว รีเฟรชก่อนลองอีกครั้ง"
      : "Discord รับคำขอแล้วแต่ยังไม่ยืนยันสถานะการรับ รีเฟรชก่อนลองอีกครั้ง";
    if (!options.quiet) say("ยังไม่ยืนยันการรับรางวัล", questName(quest));
    return "pending";
  } catch (error) {
    if (error instanceof Stopped) return "stopped";
    const body = asObject(error && error.body);
    const captcha = !!(body.captcha_key || body.captcha_sitekey);
    const message = captcha ? CAPTCHA_HINT : `รับรางวัลไม่ได้: ${formatHttpError(error)}`;
    if (entry) entry.claimError = message;

    log.warn(TAG, `couldn't claim "${questName(quest)}"`, captcha ? "captcha required" : formatHttpError(error));
    if (!options.quiet) {
      say(captcha ? "รับรางวัลในหน้าควบสต์ของ Discord" : "รับรางวัลไม่ได้", captcha ? questName(quest) : `${questName(quest)}: ${formatHttpError(error)}`);
    }
    return captcha ? "captcha" : "error";
  } finally {
    claimJobs.delete(jobKey);
    refreshButtons(true);
    redraw();
  }
}

function autoClaim(quest, entry) {
  const id = questId(quest);
  if (!id || claimJobs.has(`${userId}:${id}`) || !S.unlocked || !S.claim) return;
  claimQuest(quest, { quiet: true, operation: makeOperation() }).then(result => {
    if (result === "captcha") say("รับรางวัลในหน้าควบสต์ของ Discord", questName(quest));
  }).catch(error => log.warn(TAG, "automatic claim failed", String(error)));
}

async function claimBatch(quests, source = "board") {
  if (!S.unlocked) {
    ui.toast("เปิดการยอมรับความเสี่ยงก่อนรับรางวัลอัตโนมัติ");
    return;
  }
  if (activeClaimBatch) {
    ui.toast("กำลังดำเนินการรับรางวัลชุดอื่นอยู่");
    return;
  }

  const valid = quests.filter(quest => quest && userStatus(quest).completed_at && !userStatus(quest).claimed_at);
  if (!valid.length) {
    ui.toast("ไม่มีเควสต์ที่เสร็จแล้วและยังไม่รับรางวัลให้รับ");
    return;
  }

  try { pageHandle?.close(); } catch (_) {}
  pageHandle = null;

  const operation = makeOperation();
  activeClaimBatch = operation;
  ui.toast(valid.length > 1 ? `กำลังรับ ${valid.length} เควสต์…` : `กำลังรับ ${questName(valid[0])}…`);

  const results = [];
  try {
    for (let index = 0; index < valid.length; index++) {
      if (!operationIsLive(operation)) throw new Stopped();
      if (index > 0) await sleepChecked(rand(1500, 3000), operation);
      results.push(await claimQuest(valid[index], { quiet: true, operation }));
    }
  } catch (error) {
    if (!(error instanceof Stopped)) log.warn(TAG, `claim batch failed (${source})`, formatHttpError(error));
  } finally {
    if (activeClaimBatch === operation) activeClaimBatch = null;
  }

  const ok = results.filter(result => result === "ok").length;
  const captcha = results.filter(result => result === "captcha").length;
  const pending = results.filter(result => result === "pending").length;

  if (!operationIsLive(operation)) {
    ui.toast("การรับรางวัลหยุดเพราะระบบอัตโนมัติถูกล็อกหรือบัญชีเปลี่ยน");
    return;
  }

  if (ok === valid.length) {
    const total = valid.reduce((sum, quest, index) => sum + (results[index] === "ok" ? orbAmount(quest) : 0), 0);
    ui.toast(total ? `รับแล้ว ${formatNumber(total)} Orbs` : `รับแล้ว ${ok} เควสต์`);
  } else if (captcha) {
    say("รับรางวัลในหน้าควบสต์ของ Discord", `Discord ขอ captcha สำหรับ ${captcha} เควสต์ รับรางวัลเหล่านั้นใน Discord`);
  } else {
    say("การรับรางวัลบางรายการต้องตรวจสอบ", `รับแล้ว ${ok} · รอการยืนยัน ${pending} · ล้มเหลว ${valid.length - ok - pending}`);
  }

  await refreshQuests("verification");
  if (source === "board" && captcha === 0) openBoard();
}

// ตัวทำงานความคืบหน้าเควสต์

async function runVideo(quest, entry) {
  const enrolledAt = Date.parse(userStatus(quest).enrolled_at || "") || Date.now();
  const lookahead = 8;
  let done = Math.max(0, safeNumber(entry.done, 0));
  let completed = false;
  let lastReported = -1;

  while (!completed && done < entry.target) {
    if (!operationIsLive(entry)) throw new Stopped();

    const elapsedCap = (Date.now() - enrolledAt) / 1000 + lookahead;
    const catchup = S.videoPace === "catchup";
    const step = catchup ? Math.min(45, Math.max(7, elapsedCap - done)) : 7;
    const next = Math.min(entry.target, done + step, elapsedCap);

    if (next - done >= 1 && Math.floor(next) !== lastReported) {
      const response = await post(`/quests/${entry.id}/video-progress`, {
        timestamp: next + (next < entry.target ? Math.random() : 0),
      }, entry, { attempts: 4, retryNetwork: true, retryServerErrors: true });

      done = next;
      entry.done = done;
      lastReported = Math.floor(next);
      completed = !!asObject(response).completed_at || !!userStatus(latest.get(entry.id)).completed_at;
      if (completed) break;
    }

    const fast = catchup && elapsedCap - done > 7;
    entry.eta = fast ? (entry.target - done) / 10 : (entry.target - done) * 1.05;
    refreshButtons();
    await sleepChecked(fast ? rand(2500, 4500) : rand(6000, 8500), entry);
  }

  if (!completed) {
    const response = await post(`/quests/${entry.id}/video-progress`, {
      timestamp: entry.target,
    }, entry, { attempts: 4, retryNetwork: true, retryServerErrors: true });
    completed = !!asObject(response).completed_at;
  }

  entry.done = entry.target;
  return completed;
}

const STALL_MS = 3 * 60 * 1000;

function stallReason(entry) {
  if (entry.kind === "play") {
    return phoenix.platform === "windows"
      ? "Discord ไม่นับ heartbeat ของเกมนี้ อาจต้องการให้เกมกำลังทำงานจริง"
      : "Discord ไม่นับ heartbeat ของเกมจากอุปกรณ์นี้ เควสต์เกมมักนับเฉพาะบน Discord สำหรับ Windows และต้องมีเกมทำงานอยู่";
  }
  return "Discord ไม่นับ heartbeat ของกิจกรรมนี้";
}

async function runHeartbeat(quest, entry, extra) {
  let currentStatus = userStatus(quest);
  const started = Date.now();
  const deadline = started + Math.max(15 * 60, entry.target * 3) * 1000 + STALL_MS;
  let best = entry.done;
  let movedAt = started;

  while (!currentStatus.completed_at) {
    if (!operationIsLive(entry)) throw new Stopped();

    const response = await post(`/quests/${entry.id}/heartbeat`, {
      ...extra,
      terminal: false,
    }, entry, { attempts: 4, retryNetwork: true, retryServerErrors: true });

    const returned = asObject(response);
    currentStatus = isObject(returned.user_status) ? returned.user_status : returned;
    const reported = progressOf(currentStatus, entry.task);
    if (reported > best) {
      best = reported;
      movedAt = Date.now();
    }
    entry.done = Math.max(entry.done, reported);
    entry.eta = Math.max(0, entry.target - entry.done);

    if (currentStatus.completed_at || entry.done >= entry.target) break;
    if (Date.now() - movedAt > STALL_MS || Date.now() > deadline) {
      try {
        await post(`/quests/${entry.id}/heartbeat`, {
          ...extra,
          terminal: true,
        }, entry, { attempts: 1, retryNetwork: true, retryServerErrors: true });
      } catch (_) {
        // ส่ง heartbeat สุดท้ายแบบพยายามเต็มที่ก่อนหยุดเควสต์ที่ค้าง
      }
      throw new Permanent(stallReason(entry));
    }

    refreshButtons();
    await sleepChecked(rand(18000, 24000), entry);
  }

  if (!operationIsLive(entry)) throw new Stopped();

  const terminal = await post(`/quests/${entry.id}/heartbeat`, {
    ...extra,
    terminal: true,
  }, entry, { attempts: 4, retryNetwork: true, retryServerErrors: true });

  entry.done = entry.target;
  return !!currentStatus.completed_at ||
    !!asObject(terminal).completed_at ||
    !!asObject(asObject(terminal).user_status).completed_at;
}

async function activityStreamKey(operation) {
  const channels = await get("/users/@me/channels", operation, { attempts: 3 });
  if (!Array.isArray(channels)) throw new Permanent("Discord did not return the DM list");
  const dm = channels.find(channel => channel && channel.id && (channel.type === 1 || channel.type === 3));
  if (!dm) throw new Permanent("งานกิจกรรมนี้ต้องมี DM อย่างน้อยหนึ่งรายการ");
  return `call:${dm.id}:1`;
}

async function activityFetch(appId, path, body, headers, operation) {
  await checkOperation(operation);
  if (!SNOWFLAKE.test(String(appId)) || !ACTIVITY_PATHS.has(path)) {
    throw new Permanent("ปฏิเสธ URL กิจกรรมที่ไม่คาดคิด");
  }

  const url = `https://${appId}.discordsays.com${path}`;
  const cleanHeaders = Object.fromEntries(
    Object.entries({
      "Content-Type": "application/json",
      ...headers,
    }).filter(([, value]) => value !== null && value !== undefined && String(value) !== "")
  );
  const response = await phoenix.fetch(url, {
    method: "POST",
    headers: cleanHeaders,
    body: JSON.stringify(body),
  });

  await checkOperation(operation);

  let json = null;
  try { json = response.json(); } catch (_) { json = null; }
  if (!response.ok) throw new HttpError(response.status, json, "activity server");
  return json ?? {};
}

async function listAuthorizedApps(operation) {
  const result = await get("/oauth2/tokens", operation, { attempts: 2 });
  if (Array.isArray(result)) return result;
  if (Array.isArray(asObject(result).applications)) return result.applications;
  if (Array.isArray(asObject(result).tokens)) return result.tokens;
  throw new Error("Discord did not return the authorized-app list");
}

async function runAchievement(quest, entry) {
  const appId = applicationIdFor(quest, entry.task);
  if (!appId || !SNOWFLAKE.test(appId)) throw new Permanent("quest does not contain a valid activity application id");

  const ownerId = userId;
  const ownerGeneration = generation;
  const before = new Set(
    (await listAuthorizedApps(entry))
      .filter(grant => String(asObject(grant.application).id || grant.application_id || "") === appId)
      .map(grant => String(grant.id || ""))
      .filter(Boolean)
  );

  let cleanupRequired = false;
  try {
    if (!operationIsLive(entry)) throw new Stopped();

    const scope = encodeURIComponent("identify applications.entitlements");

    // กำหนดก่อนส่ง: หากการเชื่อมต่อหลุดหลัง Discord สร้างสิทธิ์
    // แต่ก่อนที่การตอบกลับจะถึงปลั๊กอิน finally จะยังตรวจและลบสิทธิ์ใหม่ของแอปนี้

    cleanupRequired = true;
    const authorize = await post(
      `/oauth2/authorize?client_id=${appId}&response_type=code&scope=${scope}&state=`,
      { authorize: true },
      entry,
      { attempts: 1 }
    );

    const location = String(asObject(authorize).location || "");

    // การเรียก OAuth authorize อาจสร้างสิทธิ์แล้ว การล้างข้อมูลจึงจำเป็น
    // แม้เซิร์ฟเวอร์กิจกรรมจะปฏิเสธโค้ดในภายหลัง

    const match = /[?&]code=([^&#]+)/.exec(location);
    if (!match) throw new Error("Discord did not return an authorization code");

    let code;
    try { code = decodeURIComponent(match[1]); }
    catch (_) { code = match[1]; }

    entry.done = Math.max(entry.done, entry.target * 0.25);
    refreshButtons();

    let ticket = null;
    try {
      const ticketResponse = await post(`/applications/${appId}/proxy-tickets`, {}, entry, { attempts: 1 });
      ticket = typeof asObject(ticketResponse).ticket === "string" ? ticketResponse.ticket : null;
    } catch (error) {
      if (error instanceof Stopped) throw error;
      if (error && error.status === 403 && asObject(error.body).code === 50165) {
        throw new Permanent("กิจกรรมนี้จำกัดอายุหรือไม่พร้อมใช้งานแล้ว");
      }
      log.warn(TAG, `activity ${appId} did not provide a proxy ticket`, formatHttpError(error));
    }

    const referer = ticket
      ? `https://${appId}.discordsays.com/?instance_id=example-cl-instance&platform=${MOBILE ? "mobile" : "desktop"}&discord_proxy_ticket=${encodeURIComponent(ticket)}`
      : null;

    const makeHeaders = token => ({
      "X-Auth-Token": token,
      "X-Discord-Quest-ID": questId(quest),
      ...(referer ? { Referer: referer } : {}),
    });

    const session = await activityFetch(
      appId,
      "/.proxy/acf/authorize",
      { code },
      makeHeaders(""),
      entry
    );

    if (typeof asObject(session).token !== "string" || !session.token) {
      throw new Error("the activity rejected its authorization response");
    }

    entry.done = Math.max(entry.done, entry.target * 0.6);
    refreshButtons();

    const progress = await activityFetch(
      appId,
      "/.proxy/acf/quest/progress",
      { progress: entry.target, quest_id: questId(quest) },
      makeHeaders(session.token),
      entry
    );

    if (asObject(progress).status !== "ok") {
      throw new Error(`activity progress was not accepted: ${JSON.stringify(progress).slice(0, 100)}`);
    }

    entry.done = entry.target;
    return true;
  } finally {

    // เพิกถอนเฉพาะสิทธิ์ที่สร้างโดยการทำงานนี้ และเฉพาะเมื่อบัญชีและรุ่นบัญชี
    // ยังเหมือนเดิม หากบัญชีเปลี่ยน อย่าเสี่ยงลบสิทธิ์ของบัญชีอื่นที่ลงชื่อเข้าใช้อยู่

    if (cleanupRequired) {
      const sameAccount = userId === ownerId && (generation === ownerGeneration || unloaded);
      if (!sameAccount) {
        log.warn(TAG, `account changed before activity authorization cleanup for ${appId}; check Discord Authorized Apps on the original account`);
        say("ตรวจสอบ Authorized Apps", "บัญชีเปลี่ยนก่อน Questify จะลบสิทธิ์กิจกรรมชั่วคราวได้");
      } else {
        const cleanupOperation = {
          generation,
          userId: ownerId,
          cancelled: false,
          readOnly: false,
          cleanup: true,
        };

        try {
          const grants = await listAuthorizedApps(cleanupOperation);
          const ours = grants.filter(grant => {
            const grantAppId = String(asObject(grant.application).id || grant.application_id || "");
            const grantId = String(grant.id || "");
            return grantAppId === appId && grantId && !before.has(grantId);
          });

          for (const grant of ours) {
            await del(`/oauth2/tokens/${encodeURIComponent(String(grant.id))}`, cleanupOperation, { attempts: 1 });
            log.info(TAG, `removed temporary activity authorization for app ${appId}`);
          }
        } catch (error) {
          log.error(TAG, `could not remove temporary authorization for app ${appId}; check Settings → Authorized Apps`, formatHttpError(error));
          say("ลบแอปที่อนุญาต", `Questify ล้างข้อมูลหลัง ${questName(quest)} ไม่สำเร็จ ตรวจสอบ Discord Settings → Authorized Apps`);
        }
      }
    }
  }
}

// การยืนยันความสำเร็จและวงจรชีวิตตัวทำงาน

async function verifyQuestCompletion(entry) {
  const snapshot = await fetchQuestSnapshot(entry);
  if (!snapshot) return false;
  const fresh = snapshot.find(quest => questId(quest) === entry.id);
  if (!fresh) return false;

  latest.set(entry.id, fresh);
  const status = userStatus(fresh);
  if (status.claimed_at) {
    entry.state = "claimed";
    entry.done = entry.target;
    return true;
  }
  if (status.completed_at) {
    entry.state = "completed";
    entry.done = entry.target;
    return true;
  }
  return false;
}

async function safelyVerifyQuestCompletion(entry) {
  try {
    return await verifyQuestCompletion(entry);
  } catch (error) {
    if (error instanceof Stopped) throw error;
    log.warn(TAG, `could not verify completion for "${entry.name}"`, formatHttpError(error));
    return false;
  }
}

async function runQuest(entry) {
  const runGeneration = entry.generation;
  const runUserId = entry.userId;
  let quest = latest.get(entry.id);

  if (!quest || !operationIsLive(entry)) throw new Stopped();

  entry.state = "running";
  entry.error = null;
  entry.startedAt = Date.now();
  entry.eta = estimate(entry);
  refreshButtons(true);
  redraw();

  try {
    if (!userStatus(quest).enrolled_at) {
      if (Date.now() < blockedUntil) {
        entry.state = "waiting";
        entry.error = `Discord บล็อกการลงทะเบียนเควสต์ชั่วคราวอีก ${formatDuration((blockedUntil - Date.now()) / 1000)}`;
        return;
      }

      log.info(TAG, `enrolling in "${entry.name}"`);
      const enrolled = await enrollQuest(quest, entry);
      if (!operationIsLive(entry)) throw new Stopped();
      if (!asObject(enrolled).enrolled_at) {
        const nestedStatus = asObject(enrolled.user_status);
        if (!nestedStatus.enrolled_at) throw new Error("Discord did not confirm quest enrollment");
      }

      const freshStatus = asObject(enrolled.user_status);
      quest = {
        ...quest,
        user_status: {
          ...userStatus(quest),
          ...enrolled,
          ...freshStatus,
        },
      };
      latest.set(questId(quest), quest);
    }

    if (!operationIsLive(entry)) throw new Stopped();
    log.info(TAG, `starting "${entry.name}" with ${entry.task} (${entry.done}/${entry.target})`);

    let runnerReportedComplete = false;
    if (entry.kind === "video") {
      runnerReportedComplete = await runVideo(quest, entry);
    } else if (entry.kind === "play") {
      const appId = applicationIdFor(quest, entry.task);
      runnerReportedComplete = await runHeartbeat(quest, entry, appId ? { application_id: appId } : {});
    } else if (entry.task === "ACHIEVEMENT_IN_ACTIVITY") {
      runnerReportedComplete = await runAchievement(quest, entry);
    } else if (entry.kind === "activity") {
      const streamKey = await activityStreamKey(entry);
      runnerReportedComplete = await runHeartbeat(quest, entry, { stream_key: streamKey });
    } else {
      throw new Permanent("this quest task type is not supported by the runner");
    }

    if (!operationIsLive(entry)) throw new Stopped();

    // อย่าสร้าง completed_at ขึ้นมาเอง การตอบกลับจากตัวทำงานเป็นเพียงสัญญาณ
    // ให้ตรวจสอบสถานะเควสต์จริงของบัญชีก่อนเสนอหรือรับรางวัล

    let confirmed = await safelyVerifyQuestCompletion(entry);
    if (!confirmed && runnerReportedComplete) {
      await sleepChecked(1500, entry);
      confirmed = await safelyVerifyQuestCompletion(entry);
    }

    if (confirmed) {
      entry.state = userStatus(latest.get(entry.id)).claimed_at ? "claimed" : "completed";
      entry.finishedAt = Date.now();
      entry.error = null;
      bumpStats("completed");
      log.info(TAG, `Discord confirmed completion of "${entry.name}"`);
      say("เควสต์เสร็จสมบูรณ์", `${entry.name}${rewardLine(latest.get(entry.id)) ? ` · ${rewardLine(latest.get(entry.id))}` : ""}`);

      if (entry.state === "completed" && S.claim) {
        entry.claimTried = true;
        await claimQuest(latest.get(entry.id), { quiet: true, operation: entry });
      }
    } else if (runnerReportedComplete && entry.task === "ACHIEVEMENT_IN_ACTIVITY") {
      entry.state = "failed";
      entry.permanent = true;
      entry.failedAt = Date.now();
      entry.error = "Discord ไม่นับหลังเซิร์ฟเวอร์กิจกรรมยอมรับความคืบหน้า ใช้ Retry เพื่อลองใหม่ด้วยตนเอง";
      log.warn(TAG, `Discord did not credit activity achievement "${entry.name}" after two verification checks`);
      say("Discord ไม่ให้เครดิตเควสต์", entry.name);
    } else {
      entry.state = "waiting";
      entry.error = "ส่งความคืบหน้าแล้ว แต่ Discord ยังไม่ยืนยันความเสร็จสิ้น รีเฟรชภายหลัง";
      log.warn(TAG, `completion of "${entry.name}" is not confirmed by Discord`);
      say("ยังไม่ยืนยันความเสร็จสิ้น", entry.name);
    }
  } catch (error) {
    if (error instanceof Stopped) {
      if (entry.state === "running") entry.state = "stopped";
      if (!entry.error) entry.error = "หยุดแล้ว";
    } else {
      entry.state = "failed";
      entry.permanent = error instanceof Permanent;
      entry.failedAt = Date.now();
      entry.error = formatHttpError(error);
      log.error(TAG, `quest "${entry.name}" failed`, entry.error);
      say("เควสต์ล้มเหลว", `${entry.name}: ${entry.error}`);
    }
  } finally {
    if (activeRun === entry) activeRun = null;
    if (runGeneration === generation && runUserId === userId && !unloaded) {
      refreshButtons(true);
      redraw();
      pump();
    }
  }
}

function pump() {
  if (unloaded || halted || !S.unlocked || activeRun) return;
  sortQueue();

  while (queue.length) {
    const id = queue.shift();
    const entry = entries.get(id);
    if (!entry || entry.state !== "queued" || !entryIsCurrent(entry)) continue;
    if (!entry.manual && !S.autoComplete) {
      entry.state = "skipped";
      entry.reason = "start";
      entry.error = "พร้อมเริ่มด้วยตนเอง";
      continue;
    }

    activeRun = entry;
    runQuest(entry).catch(error => {
      if (activeRun === entry) activeRun = null;
      if (!(error instanceof Stopped)) log.error(TAG, "unexpected runner failure", formatHttpError(error));
      if (!unloaded && entryIsCurrent(entry)) pump();
    });
    return;
  }

  refreshButtons(true);
}

function stopEntry(entry, message) {
  if (!entry) return;
  if (entry.state === "running" || entry.state === "queued") {
    entry.cancelled = true;
    entry.state = "stopped";
    entry.error = message || "หยุดแล้ว";
    removeFromQueue(entry.id);
  }
}

function stopAll(reason) {
  if (activeRun) stopEntry(activeRun, reason || "หยุดแล้ว");
  for (const entry of entries.values()) {
    if (entry.state === "queued" || entry.state === "running") stopEntry(entry, reason || "หยุดแล้ว");
  }
  if (activeClaimBatch) activeClaimBatch.cancelled = true;
  queue = [];
  log.info(TAG, `stopped automation (${reason || "requested"})`);
  refreshButtons(true);
  redraw();
}
function startQuest(id) {
  resume();
  if (!S.unlocked) {
    ui.toast("เปิดการยอมรับความเสี่ยงก่อนเริ่มเควสต์");
    return false;
  }

  const quest = latest.get(String(id));
  if (!quest) {
    ui.toast("ไม่พบเควสต์ รีเฟรชรายการเควสต์ก่อน");
    return false;
  }

  if (userStatus(quest).completed_at || userStatus(quest).claimed_at) {
    ui.toast("เควสต์นี้เสร็จสิ้นหรือรับรางวัลแล้ว");
    return false;
  }

  const ignored = getIgnored();
  if (ignored.includes(String(id))) setIgnored(ignored.filter(value => value !== String(id)));

  ingest([quest], { manual: true });
  const entry = entries.get(String(id));
  if (!entry || entry.state !== "queued" && entry.state !== "running") {
    ui.toast(`${questName(quest)}: ${entry && entry.error ? entry.error : "ไม่สามารถเริ่มได้"}`);
    return false;
  }

  entry.manual = true;
  if (entry.state !== "running" && !queue.includes(entry.id)) queue.push(entry.id);
  sortQueue();
  pump();
  redraw();
  return true;
}

function skipQuest(id) {
  const key = String(id);
  const ignored = getIgnored();
  if (!ignored.includes(key)) setIgnored(ignored.concat(key));

  const entry = entries.get(key);
  if (entry) {
    stopEntry(entry, "ข้ามโดยคุณ");
    entry.state = "skipped";
    entry.reason = "ignored";
    entry.error = "ข้ามโดยคุณ";
  }
  refreshButtons(true);
  redraw();
}

function unskipQuest(id) {
  const key = String(id);
  setIgnored(getIgnored().filter(value => value !== key));
  const quest = latest.get(key);
  if (quest) ingest([quest]);
  redraw();
}

// ETA และการจัดกลุ่มกระดาน

function estimate(entry) {
  if (entry.state === "running" && entry.eta !== null && entry.eta !== undefined) {
    return Math.max(0, safeNumber(entry.eta, 0));
  }

  const remaining = Math.max(0, safeNumber(entry.target, 0) - safeNumber(entry.done, 0));
  if (entry.task === "ACHIEVEMENT_IN_ACTIVITY") return 15;
  if (entry.kind !== "video") return remaining + 20;

  const quest = latest.get(entry.id);
  const enrolledAt = Date.parse(userStatus(quest).enrolled_at || "");
  if (S.videoPace === "catchup" && Number.isFinite(enrolledAt) && enrolledAt > 0) {
    const ahead = Math.max(0, Math.min(remaining, (Date.now() - enrolledAt) / 1000 + 8 - entry.done));
    return ahead / 10 + (remaining - ahead) * 1.05;
  }
  return remaining * 1.05;
}

function byColumn() {
  const claim = [];
  const todo = [];
  const needs = [];
  const claimed = [];
  for (const entry of entries.values()) {
    const quest = latest.get(entry.id);
    if (!quest) continue;
    const status = userStatus(quest);

    if (status.claimed_at || entry.state === "claimed") {
      if (S.showClaimed) claimed.push(entry);
      continue;
    }

    if (status.completed_at || entry.state === "completed" || entry.state === "done") {
      claim.push(entry);
      continue;
    }

    // เควสต์ที่หมดอายุจะนับในภาพรวม แต่ไม่สามารถดำเนินการได้
    // ไม่ควรทำให้ส่วน NEEDS YOU มีขนาดเกินจริง

    if (entry.state === "expired" || expiryMs(quest) < Date.now()) {
      entry.reason = "expired";
      entry.error = "เควสต์หมดอายุแล้ว";
      continue;
    }

    if (entry.state === "running" || entry.state === "queued" || entry.state === "waiting" || entry.state === "stopped" || entry.state === "failed") {
      if (entry.state === "failed" && entry.permanent) needs.push(entry);
      else todo.push(entry);
      continue;
    }

    if (entry.reason === "start" || entry.reason === "notAccepted" || entry.reason === "locked") todo.push(entry);
    else needs.push(entry);
  }

  const rank = { running: 0, queued: 1, waiting: 2, stopped: 3, skipped: 4, failed: 5 };
  todo.sort((left, right) => {
    const stateOrder = (rank[left.state] ?? 9) - (rank[right.state] ?? 9);
    return stateOrder || compareQuestPriority(latest.get(left.id), latest.get(right.id));
  });

  sortEntries(claim);
  sortEntries(needs);
  sortEntries(claimed);
  return { claim, todo, needs, claimed };
}

function etaAll(list) {
  return list
    .filter(entry => entry.state === "queued" || entry.state === "running")
    .reduce((sum, entry) => sum + estimate(entry) + 5, 0);
}

function summaryCounts(quests) {
  const counts = {
    total: quests.length,
    ready: 0,
    inProgress: 0,
    notAccepted: 0,
    expired: 0,
    claimed: 0,
    orbs: 0,
  };

  for (const quest of quests) {
    const state = questStatusLabel(quest);
    if (state === "พร้อมรับรางวัล") counts.ready++;
    else if (state === "กำลังดำเนินการ") counts.inProgress++;
    else if (state === "ยังไม่รับ") counts.notAccepted++;
    else if (state === "หมดอายุแล้ว") counts.expired++;
    else if (state === "รับแล้ว") counts.claimed++;
    if (state !== "รับแล้ว") counts.orbs += orbAmount(quest);
  }
  return counts;
}

function safeLastUpdated() {
  if (!lastUpdated) return "ยังไม่ได้รีเฟรช";
  return `${new Date(lastUpdated).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

// ปุ่มส่วนหัวและแผงกำลังเล่น

function currentRunning() {
  return activeRun && activeRun.state === "running" ? activeRun : null;
}

function mountHeaderButton() {
  try { if (headerHandle) headerHandle(); } catch (_) {}
  headerHandle = null;
  if (!S.headerButton || unloaded) return;

  try {
    headerHandle = ui.addHeaderButton({
      icon: ICON,
      label: "เควสต์",
      onPress() { openBoard(); },
    });
  } catch (error) {
    log.warn(TAG, "header button is unavailable on this build", String(error));
  }
  refreshButtons(true);
}

function refreshButtons(force = false) {
  const now = Date.now();
  if (!force && now - lastPaint < 1800) return;
  lastPaint = now;

  const running = currentRunning();
  const claimCount = byColumn().claim.length;
  const label = running
    ? `เควสต์ · ${progressPercent(running)}%`
    : claimCount
      ? `เควสต์ · ${claimCount} รอรับ`
      : "เควสต์";

  try {
    if (headerHandle) {
      headerHandle.update({
        label,
        tint: running ? TINT_RUNNING : claimCount ? TINT_CLAIM : null,
      });
    }
  } catch (error) {
    log.debug(TAG, "header button is no longer mounted", String(error));
    headerHandle = null;
  }

  paintNowPlaying();
}

function paintNowPlaying(force = false) {
  if (typeof ui.addUserPanel !== "function") return;

  const running = S.nowPlaying ? currentRunning() : null;
  if (!running) {
    try {
      if (panelHandle) panelHandle.update(null);
      if (force && panelHandle && !S.nowPlaying) panelHandle();
    } catch (_) {}
    if (force && !S.nowPlaying) panelHandle = null;
    return;
  }

  const quest = latest.get(running.id);
  const queuedCount = queue.length;
  const timed = running.task !== "ACHIEVEMENT_IN_ACTIVITY";
  const panel = {
    title: running.name,
    subtitle: [rewardLine(quest), KIND_LABEL[running.kind], queuedCount ? `+${queuedCount} ในคิว` : ""].filter(Boolean).join(" · "),
    progress: {
      value: progressPercent(running) / 100,
      start: timed ? clock(running.done) : `${progressPercent(running)}%`,
      end: running.eta !== null ? `-${clock(running.eta)}` : timed ? clock(running.target) : "",
    },
    buttons: [
      { label: "กระดาน", onPress() { openBoard(); } },
      { label: "หยุด", onPress() { stopEntry(running, "หยุดโดยคุณ"); refreshButtons(true); redraw(); } },
    ],
  };

  try {
    if (panelHandle) panelHandle.update(panel);
    else panelHandle = ui.addUserPanel(panel);
  } catch (error) {
    log.warn(TAG, "now-playing panel is unavailable on this build", String(error));
  }
}

// การสร้างกระดาน

function questProgressLabel(quest) {
  const tasks = taskMap(quest);
  const status = userStatus(quest);
  const taskNames = Object.keys(tasks);
  let total = 0;
  let done = 0;
  let found = 0;

  for (const taskName of taskNames) {
    const task = asObject(tasks[taskName]);
    const target = safeNumber(task.target, 0);
    if (target <= 0) continue;
    total += target;
    done += Math.min(target, progressOf(status, taskName));
    found++;
  }

  if (!found || total <= 0) return "ไม่มีความคืบหน้า";
  const percent = Math.min(100, Math.floor((done / total) * 100));
  return `ความคืบหน้า ${formatNumber(done)} / ${formatNumber(total)} (${percent}%)`;
}

function entryText(entry, position) {
  const quest = latest.get(entry.id);
  const top = [rewardLine(quest), KIND_LABEL[entry.kind] || KIND_LABEL.unsupported, questProgressLabel(quest), formatElapsedLabel(quest)].filter(Boolean).join(" · ");
  let statusLine;

  switch (entry.state) {
    case "running":
      statusLine = `${progressBar(entry)} ${progressPercent(entry)}%${entry.eta !== null ? ` · เหลือ ${formatDuration(entry.eta)}` : ""}`;
      break;
    case "queued":
      statusLine = `${position === 1 ? "คิวถัดไป" : `#${position} ในคิว`} · ~${formatDuration(estimate(entry))}`;
      break;
    case "waiting":
      statusLine = `รอ: ${entry.error || "รอ Discord"}`;
      break;
    case "stopped":
      statusLine = `หยุดที่ ${progressPercent(entry)}% · เหลือ ~${formatDuration(estimate(entry))}`;
      break;
    case "failed":
      statusLine = `ล้มเหลว: ${entry.error || "ข้อผิดพลาดไม่ทราบสาเหตุ"}`;
      break;
    default:
      statusLine = entry.error || entry.reason || "พร้อมเริ่ม";
  }

  return `${top}\n${statusLine}`;
}

function boardSections() {
  const grouped = byColumn();
  const stats = getStats();
  const quests = sortedQuestSnapshot();
  const counts = summaryCounts(quests);
  const claimOrbs = grouped.claim.reduce((sum, entry) => sum + orbAmount(latest.get(entry.id)), 0);
  const queueOrbs = grouped.todo.reduce((sum, entry) => sum + orbAmount(latest.get(entry.id)), 0);
  const eta = etaAll(grouped.todo);
  const lines = [
    `ลำดับรายการ: ${sortLabel()}`,
    `🎁 ${grouped.claim.length} พร้อมรับ · ⚡ ${grouped.todo.length} ในคิวหรือกำลังทำงาน · ✋ ${grouped.needs.length} ต้องการความสนใจ`,
    `เควสต์ทั้งหมด: ${counts.total} · กำลังดำเนินการ: ${counts.inProgress} · ยังไม่รับ: ${counts.notAccepted} · หมดอายุ: ${counts.expired}`,
    `🔮 ${formatNumber(counts.orbs)} รางวัล Orb ที่ยังไม่รับ · รีเฟรชล่าสุด: ${safeLastUpdated()}`,
  ];

  if (!S.unlocked) lines.push("🔒 ระบบอัตโนมัติถูกล็อก — การติดตามและการจัดเรียงยังใช้งานได้");
  if (halted) lines.push(`⛔ ${halted}`);
  else if (!S.autoComplete) lines.push("✋ โหมดแมนนวล — กด Start ที่เควสต์เพื่อเพิ่มเข้าคิว");
  if (eta > 0) lines.push(`⏱️ เวลาคิวที่เหลือโดยประมาณ: ${formatDuration(eta)}`);
  if (blockedUntil > Date.now()) lines.push(`⏳ การลงทะเบียนถูกบล็อกชั่วคราวอีก ${formatDuration((blockedUntil - Date.now()) / 1000)}`);
  if (stats.completed || stats.claimed || stats.orbs) {
    lines.push(`🏆 บัญชีนี้: เสร็จ ${stats.completed} · รับแล้ว ${stats.claimed} · รับไป ${formatNumber(stats.orbs)} Orbs`);
  }

  const sections = [
    { type: "text", title: queueOrbs + claimOrbs > 0 ? `🔮 ${formatNumber(queueOrbs + claimOrbs)} Orbs ในเควสต์ที่ติดตาม` : "ภาพรวมเควสต์", text: lines.join("\n") },
    {
      type: "buttons",
      buttons: [
        { label: "รีเฟรช", onPress() { resume(); refreshQuests("manual"); } },
        ...(grouped.claim.length && S.unlocked ? [{ label: `รับทั้งหมด (${grouped.claim.length})`, onPress() { claimBatch(grouped.claim.map(entry => latest.get(entry.id)).filter(Boolean)); } }] : []),
        ...(grouped.todo.some(entry => entry.state === "running" || entry.state === "queued") ? [{ label: "หยุดทั้งหมด", danger: true, onPress() { stopAll("หยุดจากกระดาน"); } }] : []),
      ],
    },
  ];

  if (!entries.size) {
    sections.push({
      type: "text",
      title: "ยังไม่มีข้อมูลโหลด",
      text: "กดรีเฟรชเพื่อโหลดเควสต์ ระบบอัตโนมัติด้านความคืบหน้ายังปิดอยู่จนกว่าคุณจะยอมรับความเสี่ยงของบัญชีในการตั้งค่า",
    });
    return sections;
  }

  if (grouped.claim.length) {
    sections.push({
      type: "text",
      title: `🎁 พร้อมรับรางวัล · ${grouped.claim.length}`,
      text: claimOrbs ? `${formatNumber(claimOrbs)} Orbs รออยู่` : "รางวัลรอรับ",
    });

    for (const entry of grouped.claim.slice(0, MAX_BOARD_QUESTS)) {
      const quest = latest.get(entry.id);
      sections.push({
        type: "text",
        title: `✅ ${entry.name}`,
        text: [rewardLine(quest) || "ไม่มีข้อมูลรางวัล", entry.claimError ? `⚠️ ${entry.claimError}` : "", formatElapsedLabel(quest)].filter(Boolean).join("\n"),
      });
      if (S.unlocked) {
        sections.push({
          type: "buttons",
          buttons: [{
            label: entry.claimError ? "ลองรับอีกครั้ง" : "รับ",
            onPress() { claimBatch([quest]); },
          }],
        });
      } else {
        sections.push({ type: "text", text: "รับรางวัลนี้ใน Discord หรือเปิดระบบอัตโนมัติเพื่อใช้การรับรางวัลของ Questify" });
      }
    }
  }

  sections.push({
    type: "text",
    title: `⚡ คิว · ${grouped.todo.length}`,
    text: grouped.todo.length ? (queueOrbs ? `${formatNumber(queueOrbs)} Orbs ในเควสต์เหล่านี้` : "เควสต์ที่เข้าเกณฑ์") : "ไม่มีเควสต์ในคิว",
  });

  let position = 0;
  for (const entry of grouped.todo.slice(0, MAX_BOARD_QUESTS)) {
    if (entry.state === "queued") position++;
    const buttons = [];

    if (entry.state === "running" || entry.state === "queued") {
      buttons.push({ label: "หยุด", onPress() { stopEntry(entry, "หยุดโดยคุณ"); refreshButtons(true); redraw(); } });
    } else {
      const label = entry.state === "failed" ? "ลองใหม่" : entry.reason === "notAccepted" ? "รับและเริ่ม" : "เริ่ม";
      buttons.push({ label, onPress() { startQuest(entry.id); } });
    }

    buttons.push({ label: "ข้าม", danger: true, onPress() { skipQuest(entry.id); } });
    sections.push({ type: "text", title: `${CARD_ICON[entry.state] || "▫️"} ${entry.name}`, text: entryText(entry, position) });
    sections.push({ type: "buttons", buttons });
  }

  if (grouped.needs.length) {
    sections.push({
      type: "text",
      title: `✋ ต้องการคุณ · ${grouped.needs.length}`,
      text: grouped.needs.slice(0, MAX_BOARD_QUESTS).map(entry => `${entry.name} — ${entry.error || entry.reason || "ไม่เข้าเกณฑ์ระบบอัตโนมัติ"}`).join("\n"),
    });

    const permanentFailures = grouped.needs.filter(
      entry => entry.state === "failed" && entry.permanent
    );

    if (S.unlocked && permanentFailures.length) {
      sections.push({
        type: "buttons",
        buttons: permanentFailures.slice(0, 10).map(entry => ({
          label: `ลองใหม่ ${entry.name.length > 22
            ? entry.name.slice(0, 21) + "…"
            : entry.name}`,
          onPress() {
            startQuest(entry.id);
          },
        })),
      });
    }

    const ignored = grouped.needs.filter(entry => entry.reason === "ignored");
    if (ignored.length) {
      sections.push({
        type: "buttons",
        buttons: ignored.slice(0, 10).map(entry => ({
          label: `เลิกข้าม ${entry.name.length > 22 ? entry.name.slice(0, 21) + "…" : entry.name}`,
          onPress() { unskipQuest(entry.id); },
        })),
      });
    }
  }

  if (grouped.claimed.length) {
    sections.push({
      type: "text",
      title: `☑️ รับแล้ว · ${grouped.claimed.length}`,
      text: grouped.claimed.slice(0, MAX_BOARD_QUESTS).map(entry => `${entry.name} — ${rewardLine(latest.get(entry.id)) || "รับแล้ว"}`).join("\n"),
    });
  }

  if (quests.length > MAX_BOARD_QUESTS) {
    sections.push({ type: "text", title: "ขีดจำกัดการแสดงผล", text: `จัดเรียงก่อนแสดง กระดานจำกัดแต่ละส่วนไว้ที่ ${MAX_BOARD_QUESTS} เควสต์` });
  }

  return sections;
}

function sortedQuestSnapshot() {
  const all = Array.from(latest.values());
  return all.sort(compareQuestPriority);
}

function openBoard() {
  if (unloaded) return;
  try { if (pageHandle) pageHandle.close(); } catch (_) {}
  pageHandle = null;

  try {
    pageHandle = ui.openPage({ title: `Questify Completer ${VERSION}`, sections: boardSections() });
  } catch (error) {
    log.warn(TAG, "quest board page unavailable; trying a sheet", String(error));
    try {
      ui.showSheet({ title: `Questify Completer ${VERSION}`, text: statusText() });
    } catch (fallbackError) {
      log.error(TAG, "could not open quest board", String(fallbackError));
      ui.toast("กระดานเควสต์ไม่พร้อมใช้งานบน Phoenix build นี้");
    }
  }
}

function redraw() {
  if (pageHandle && !unloaded) openBoard();
}

function statusText() {
  const grouped = byColumn();
  const quests = sortedQuestSnapshot();
  const counts = summaryCounts(quests);
  const stats = getStats();
  const eta = etaAll(grouped.todo);
  const lines = [
    `Questify Completer ${VERSION}`,
    `ลำดับ: ${sortLabel()}`,
    `เควสต์: ${counts.total} · พร้อม: ${grouped.claim.length} · ทำงาน/ในคิว: ${grouped.todo.length} · ต้องการความสนใจ: ${grouped.needs.length}`,
    `ยังไม่รับ: ${counts.notAccepted} · หมดอายุ: ${counts.expired} · รับแล้ว: ${counts.claimed}`,
    `รางวัล Orb ที่ยังไม่รับ: ${formatNumber(counts.orbs)}`,
    `รีเฟรชล่าสุด: ${safeLastUpdated()}`,
  ];
  if (!S.unlocked) lines.push("ระบบอัตโนมัติ: ล็อก (ติดตามเท่านั้น)");
  if (halted) lines.push(`ระบบอัตโนมัติหยุด: ${halted}`);
  if (blockedUntil > Date.now()) lines.push(`ล็อกการลงทะเบียน: เหลือ ${formatDuration((blockedUntil - Date.now()) / 1000)}`);
  if (eta > 0) lines.push(`คิว ETA: ~${formatDuration(eta)}`);
  if (stats.completed || stats.claimed || stats.orbs) {
    lines.push(`สถิติบัญชี: เสร็จ ${stats.completed} · รับแล้ว ${stats.claimed} · ${formatNumber(stats.orbs)} Orbs`);
  }

  for (const entry of grouped.claim.slice(0, 5)) {
    lines.push(`🎁 ${entry.name} — ${rewardLine(latest.get(entry.id)) || "พร้อมรับ"}`);
  }
  for (const entry of grouped.todo.slice(0, 7)) {
    const detail = entry.state === "running"
      ? `${progressPercent(entry)}% · ${entry.eta === null ? "กำลังคำนวณ" : `เหลือ ${formatDuration(entry.eta)}`}`
      : entry.state === "queued"
        ? `ในคิว · ~${formatDuration(estimate(entry))}`
        : entry.error || entry.state;
    lines.push(`${CARD_ICON[entry.state] || "▫️"} ${entry.name} — ${detail}`);
  }
  for (const entry of grouped.needs.slice(0, 4)) {
    lines.push(`✋ ${entry.name} — ${entry.error || entry.reason || "ต้องการความสนใจ"}`);
  }
  if (quests.length > 16) lines.push(`…และอีก ${quests.length - 16} เปิด /quests board สำหรับรายการเต็ม`);
  if (!quests.length) lines.push("ยังไม่มีเควสต์ที่โหลด ใช้ /quests refresh");
  return lines.join("\n").slice(0, 1900);
}

// คำสั่ง

function findQuest(input, pool) {
  const text = String(input ?? "").trim().toLowerCase();
  if (!text) return null;
  return pool.find(quest => questId(quest).toLowerCase() === text) ||
    pool.find(quest => questName(quest).toLowerCase() === text) ||
    pool.find(quest => questName(quest).toLowerCase().includes(text)) || null;
}

function questAutocomplete(pool) {
  return (typed) => {
    const text = String(typed ?? "").toLowerCase();
    return pool()
      .filter(quest => questName(quest).toLowerCase().includes(text))
      .slice(0, 25)
      .map(quest => ({ name: questName(quest).slice(0, 100), value: questId(quest) }));
  };
}

function questOption(pool) {
  return [{
    name: "quest",
    description: "ชื่อเควสต์",
    type: "text",
    required: true,
    autocomplete: questAutocomplete(pool),
  }];
}

commandHandle = phoenix.commands.register({
  name: "quests",
  description: "Questify Completer และตัวติดตาม",
  icon: ICON,
  subcommands: [
    { name: "board", description: "เปิดกระดานเควสต์" },
    { name: "status", description: "แสดงสถานะเควสต์และยอดรวม Orb" },
    { name: "refresh", description: "รีเฟรชรายการเควสต์" },
    { name: "run", description: "รีเฟรชและเพิ่มเควสต์ที่เข้าเกณฑ์เข้าคิวทันที" },
    { name: "stop", description: "หยุดระบบอัตโนมัติที่ทำงานและในคิว" },
    { name: "claim", description: "รับเควสต์ที่เสร็จแล้วทั้งหมด" },
    { name: "start", description: "เริ่มเควสต์เดียวทันที", options: questOption(() => Array.from(latest.values())) },
    { name: "skip", description: "ข้ามเควสต์เดียวจากระบบอัตโนมัติ", options: questOption(() => Array.from(latest.values())) },
    { name: "unskip", description: "อนุญาตให้ใช้เควสต์ที่ข้ามอีกครั้ง", options: questOption(() => getIgnored().map(id => latest.get(id) || { id })) },
  ],
  async execute(args, ctx) {
    const words = String(args ?? "").trim().split(/\s+/).filter(Boolean);
    const subcommand = ctx.subcommand && ctx.subcommand[0] ? ctx.subcommand[0] : (words[0] || "status");
    const argument = ctx.options && ctx.options.quest !== undefined ? String(ctx.options.quest) : words.slice(1).join(" ");
    const all = Array.from(latest.values());

    switch (subcommand) {
      case "board":
      case "panel":
        openBoard();
        return;

      case "refresh": {
        resume();
        const ok = await refreshQuests("command");
        return void ctx.reply(ok ? statusText() : "รีเฟรชเควสต์ไม่ได้ ตรวจสอบบันทึกไคลเอนต์แล้วลองอีกครั้ง");
      }

      case "run": {
        resume();
        if (!S.unlocked) return void ctx.reply("ระบบอัตโนมัติถูกล็อก เปิดการยอมรับความเสี่ยงในการตั้งค่า Questify ก่อน");
        const ok = await refreshQuests("command", { manual: true });
        return void ctx.reply(ok ? statusText() : "รีเฟรชเควสต์ไม่ได้ ลองอีกครั้งหลัง Discord โหลดเสร็จ");
      }

      case "stop":
        stopAll("หยุดจาก /quests stop");
        return void ctx.reply("หยุดระบบอัตโนมัติของเควสต์ที่ทำงานและในคิวแล้ว");

      case "claim": {
        if (!S.unlocked) return void ctx.reply("การรับรางวัลอัตโนมัติถูกล็อก เปิดการยอมรับความเสี่ยงในการตั้งค่า Questify ก่อน");
        const quests = byColumn().claim.map(entry => latest.get(entry.id)).filter(Boolean);
        if (!quests.length) return void ctx.reply("ไม่มีเควสต์ที่เสร็จแล้วรอรับรางวัล");
        claimBatch(quests, "command");
        return void ctx.reply(`เริ่มพยายามรับรางวัลสำหรับ ${quests.length} เควสต์ที่เสร็จแล้ว`);
      }

      case "start": {
        const quest = findQuest(argument, all);
        if (!quest) return void ctx.reply(`ไม่มีเควสต์ที่ตรงกับ “${safeText(argument)}”`);
        const started = startQuest(questId(quest));
        return void ctx.reply(started ? `เพิ่ม **${questName(quest)}** เข้าคิวแล้ว` : `เริ่ม **${questName(quest)}** ไม่ได้ ตรวจสอบเหตุผลในกระดานเควสต์`);
      }

      case "skip": {
        const quest = findQuest(argument, all);
        if (!quest) return void ctx.reply(`ไม่มีเควสต์ที่ตรงกับ “${safeText(argument)}”`);
        skipQuest(questId(quest));
        return void ctx.reply(`ข้าม **${questName(quest)}** ในระบบอัตโนมัติ`);
      }

      case "unskip": {
        const pool = getIgnored().map(id => latest.get(id) || { id });
        const quest = findQuest(argument, pool);
        if (!quest) return void ctx.reply(`ไม่มีเควสต์ที่ข้ามไว้ตรงกับ “${safeText(argument)}”`);
        unskipQuest(questId(quest));
        return void ctx.reply(`**${questName(quest)}** สามารถเข้าคิวได้อีกครั้ง`);
      }

      case "status":
      default:
        return void ctx.reply(statusText());
    }
  },
});

// การรีเฟรชพื้นหลังและวงจรชีวิต

function refreshIntervalMinutes() {
  const value = Math.round(safeNumber(S.scanEvery, 30));
  if (value <= 0) return 0;
  return Math.min(360, Math.max(5, value));
}

async function backgroundLoop(token) {
  await phoenix.sleep(15000);
  while (!unloaded && token === backgroundGeneration) {
    const minutes = refreshIntervalMinutes();
    if (minutes <= 0) return;

    let remaining = minutes * 60 * 1000;
    while (remaining > 0 && !unloaded && token === backgroundGeneration) {
      const slice = Math.min(remaining, 60000);
      await phoenix.sleep(slice);
      remaining -= slice;
    }

    if (!unloaded && token === backgroundGeneration) {
      await refreshQuests("background");
    }
  }
}

function restartBackground() {
  backgroundGeneration++;
  const token = backgroundGeneration;
  if (unloaded || refreshIntervalMinutes() <= 0) return;
  backgroundLoop(token).catch(error => {
    if (!unloaded && token === backgroundGeneration) log.warn(TAG, "background refresh stopped", String(error));
  });
}

try {
  if (typeof phoenix.discord.onResponse === "function") {
    responseHandle = phoenix.discord.onResponse(
      { method: "GET", pathPrefix: "/quests/@me" },
      response => {
        if (unloaded || !response || internalQuestListRequests > 0) return;
        if (response.status < 200 || response.status >= 300) return;
        refreshQuests("Discord quest-list response").catch(error => {
          if (!unloaded) {
            log.warn(TAG, "could not refresh after Discord quest-list response", formatHttpError(error));
          }
        });
      }
    );
  }
} catch (error) {
  log.warn(TAG, "Discord quest-list response hook is unavailable", String(error));
}

try {
  if (typeof phoenix.onAccountSwitch === "function") {
    phoenix.onAccountSwitch(id => {
      if (!id || unloaded) return;
      resetForAccount(String(id));
      refreshQuests("account switch");
    });
  }
} catch (error) {
  log.debug(TAG, "account-switch hook unavailable on this client", String(error));
}

phoenix.onUnload(() => {
  unloaded = true;
  generation++;
  backgroundGeneration++;
  if (activeRun) activeRun.cancelled = true;
  if (activeClaimBatch) activeClaimBatch.cancelled = true;
  activeRun = null;
  activeClaimBatch = null;
  activeScan = null;
  queue = [];

  try { if (headerHandle) headerHandle(); } catch (_) {}
  try { if (panelHandle) panelHandle(); } catch (_) {}
  try { if (pageHandle) pageHandle.close(); } catch (_) {}
  try { if (commandHandle) commandHandle(); } catch (_) {}
  try { if (responseHandle) responseHandle(); } catch (_) {}

  headerHandle = null;
  panelHandle = null;
  pageHandle = null;
  commandHandle = null;
  responseHandle = null;
});

mountHeaderButton();
restartBackground();

(async () => {

  // รอให้ไคลเอนต์ Discord สร้างเซสชันที่ยืนยันตัวตนก่อนการสอบถามเควสต์ครั้งแรก
  // ลองใหม่สั้นๆ หากแคช/เซสชันยังไม่พร้อม

  await phoenix.sleep(12000);
  if (unloaded) return;

  let refreshed = false;
  for (let attempt = 0; attempt < 3 && !unloaded; attempt++) {
    refreshed = await refreshQuests("startup");
    if (refreshed) break;
    if (attempt < 2) await phoenix.sleep(15000);
  }

  if (!unloaded) {
    log.info(TAG, `loaded v${VERSION} on ${phoenix.platform}; ${latest.size} quests ${refreshed ? "loaded" : "not loaded yet"}`);
    restartBackground();
  }
})().catch(error => {
  if (!unloaded) log.error(TAG, "initialization failed", formatHttpError(error));
});
