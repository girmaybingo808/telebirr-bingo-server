const express = require('express');
const cors = require('cors');
const axios = require('axios');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const BOT_TOKEN = process.env.BOT_TOKEN || "YOUR_TELEGRAM_BOT_TOKEN";
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || "YOUR_TELEGRAM_USER_ID";
const ADMIN_PASS = process.env.ADMIN_PASS || "admin808";
const SMS_SECRET = process.env.SMS_SECRET || "HB808SECRET";
const JSONBIN_ID = process.env.JSONBIN_ID || "";
const JSONBIN_KEY = process.env.JSONBIN_KEY || "";

let users = {};
let validReceipts = {};
let withdrawals = [];
let houseCommission = 0;
let isDbLoaded = false;

const JSONBIN_BASE = "https://" + "api.jsonbin.io" + "/v3/b/";

async function loadDB() {
  if (!JSONBIN_ID || !JSONBIN_KEY) { isDbLoaded = true; return; }
  try {
    const res = await axios.get(JSONBIN_BASE + JSONBIN_ID + "/latest", {
      headers: { 'X-Master-Key': JSONBIN_KEY }
    });
    const d = res.data && res.data.record ? res.data.record : {};
    if (d.users) users = d.users;
    if (d.validReceipts) validReceipts = d.validReceipts;
    if (d.withdrawals) withdrawals = d.withdrawals;
    if (typeof d.houseCommission === 'number') houseCommission = d.houseCommission;
    isDbLoaded = true;
    console.log("Database loaded from JSONBin successfully!");
  } catch (e) {
    console.log("Load DB error, retrying in 3s:", e.message);
    setTimeout(loadDB, 3000);
  }
}

let saveTimeout = null;
function saveDB() {
  if (!JSONBIN_ID || !JSONBIN_KEY || !isDbLoaded) return;
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(async () => {
    try {
      await axios.put(JSONBIN_BASE + JSONBIN_ID, {
        users, validReceipts, withdrawals, houseCommission
      }, {
        headers: { 'Content-Type': 'application/json', 'X-Master-Key': JSONBIN_KEY }
      });
    } catch (e) { console.log("Save DB error:", e.message); }
  }, 1000);
}
loadDB();

function getUser(userId, name = "ተጫዋች") {
  const id = String(userId);
  if (!users[id]) { users[id] = { id, name, balance: 0 }; saveDB(); }
  if (name && name !== "ተጫዋች" && users[id].name !== name) { users[id].name = name; saveDB(); }
  return users[id];
}

function verifyTelegramAuth(initData) {
  if (!initData || !BOT_TOKEN || BOT_TOKEN.includes("YOUR_")) return true;
  try {
    const urlParams = new URLSearchParams(initData);
    const hash = urlParams.get('hash');
    urlParams.delete('hash');
    const dataCheckString = Array.from(urlParams.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => `${k}=${v}`).join('\n');
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const calcHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
    return calcHash === hash;
  } catch (e) { return false; }
}

async function sendTelegram(chatId, text) {
  if (!BOT_TOKEN || BOT_TOKEN.includes("YOUR_")) return;
  try {
    const tgUrl = "https://" + "api.telegram.org" + "/bot" + BOT_TOKEN + "/sendMessage";
    await axios.post(tgUrl, { chat_id: chatId, text, parse_mode: "HTML" });
  } catch (e) {}
}

function getGrid(id) {
  let s = id * 9301 + 49297;
  function rn() { s = (s * 9301 + 49297) % 233280; return s / 233280; }
  let out = "";
  for (let c = 0; c < 5; c++) {
    let a = c * 15 + 1, p = "";
    for (let n = a; n < a + 15; n++) p += (p ? "," : "") + n;
    let arr = p.split(",");
    for (let i = arr.length - 1; i > 0; i--) {
      let j = Math.floor(rn() * (i + 1)), x = arr.splice(j, 1).join("");
      arr.push(x);
    }
    out += (out ? ";" : "") + arr.slice(0, 5).join(",");
  }
  return out;
}

function cellVal(gStr, r, c) {
  if (r === 2 && c === 2) return 0;
  const cols = gStr.split(";"), col = cols.slice(c, c + 1).join("").split(",");
  return parseInt(col.slice(r, r + 1).join(""), 10);
}

function checkCardWin(cardId, calledSet) {
  const g = getGrid(cardId);
  const h = (r, c) => { const v = cellVal(g, r, c); return v === 0 || calledSet.has(v); };
  for (let i = 0; i < 5; i++) {
    if (h(i,0) && h(i,1) && h(i,2) && h(i,3) && h(i,4)) return "አግድም";
    if (h(0,i) && h(1,i) && h(2,i) && h(3,i) && h(4,i)) return "ቁልቁል";
  }
  if (h(0,0) && h(1,1) && h(2,2) && h(3,3) && h(4,4)) return "ሰያፍ";
  if (h(0,4) && h(1,3) && h(2,2) && h(3,1) && h(4,0)) return "ሰያፍ";
  if (h(0,0) && h(0,4) && h(4,0) && h(4,4)) return "Outer Corner";
  if (h(1,1) && h(1,3) && h(3,1) && h(3,3)) return "Inner Corner";
  return null;
}
let game = { roundId: 1, state: 0, timeLeft: 38, sequence: [], called: [], picks: [], winnersText: "", prize80: 0 };

function startNewRound() {
  const nums = Array.from({ length: 75 }, (_, i) => i + 1);
  for (let i = nums.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [nums[i], nums[j]] = [nums[j], nums[i]];
  }
  game = { roundId: game.roundId + 1, state: 0, timeLeft: 38, sequence: nums, called: [], picks: [], winnersText: "", prize80: 0 };
}
startNewRound();

setInterval(() => {
  if (game.state === 0) {
    game.timeLeft--;
    if (game.timeLeft <= 0) { game.state = 1; game.timeLeft = 0; }
  } else if (game.state === 2) {
    game.timeLeft--;
    if (game.timeLeft <= 0) startNewRound();
  }
}, 1000);

setInterval(() => {
  if (game.state !== 1) return;
  const hasPlayers = game.picks.length > 0;
  const maxCall = hasPlayers ? 75 : 18;
  if (game.called.length >= maxCall) { game.state = 2; game.timeLeft = 8; return; }
  const nextNum = game.sequence[game.called.length];
  game.called.push(nextNum);
  if (hasPlayers) {
    const calledSet = new Set(game.called);
    const winners = [];
    for (const p of game.picks) {
      const winType = checkCardWin(p.cardId, calledSet);
      if (winType) winners.push({ ...p, winType });
    }
    if (winners.length > 0) {
      game.state = 2; game.timeLeft = 8;
      const totalPool = game.picks.length * 10;
      const totalPrize = Math.round(totalPool * 0.8);
      houseCommission += (totalPool - totalPrize);
      game.prize80 = totalPrize;
      const eachPrize = Math.floor(totalPrize / winners.length);
      const labels = [];
      for (const w of winners) {
        const u = getUser(w.userId, w.name);
        u.balance += eachPrize;
        labels.push(`👤 ${w.name} (#${w.cardId} - ${w.winType})`);
      }
      game.winnersText = labels.join(" & ");
      saveDB();
    }
  }
}, 2800);

app.post('/api/auth', (req, res) => {
  if (!verifyTelegramAuth(req.headers['x-telegram-init-data'])) return res.status(401).json({ error: "Unauthorized" });
  const user = getUser(req.body.userId, req.body.name);
  res.json({ balance: user.balance });
});

app.get('/api/game-state', (req, res) => {
  const userId = String(req.query.userId || "guest");
  const user = getUser(userId);
  const myCards = game.picks.filter(p => p.userId === userId).map(p => p.cardId);
  const takenCards = game.picks.map(p => p.cardId);
  const maxCall = game.picks.length > 0 ? 75 : 18;
  const currentPrize80 = Math.round(game.picks.length * 10 * 0.8);
  res.json({
    roundId: game.roundId, state: game.state, timeLeft: game.timeLeft,
    called: game.called, maxCall, takenCards, myCards, balance: user.balance,
    prize80: game.state === 2 ? game.prize80 : currentPrize80, winnersText: game.winnersText
  });
});

app.post('/api/pick-card', (req, res) => {
  if (!verifyTelegramAuth(req.headers['x-telegram-init-data'])) return res.status(401).json({ error: "Unauthorized" });
  const { userId, name, cardId } = req.body;
  const id = Number(cardId), uId = String(userId);
  if (game.state !== 0) return res.status(400).json({ error: "ጨዋታ ተጀምሯል!" });
  if (id < 1 || id > 808) return res.status(400).json({ error: "ከ 1 እስከ 808 ይምረጡ" });
  if (game.picks.some(p => p.cardId === id)) return res.status(400).json({ error: "ይህ ካርቴላ ተይዟል!" });
  if (game.picks.filter(p => p.userId === uId).length >= 8) return res.status(400).json({ error: "ከ 8 ካርቴላ በላይ አይቻልም" });
  const user = getUser(uId, name);
  if (user.balance < 10) return res.status(400).json({ error: "በቂ ሂሳብ የለዎትም (10 ብር)" });
  user.balance -= 10;
  game.picks.push({ cardId: id, userId: uId, name: user.name });
  saveDB();
  res.json({ balance: user.balance, myCards: game.picks.filter(p => p.userId === uId).map(p => p.cardId), takenCards: game.picks.map(p => p.cardId) });
});
app.post('/api/sms-webhook', (req, res) => {
  const { message, secret } = req.body;
  if (secret && secret !== SMS_SECRET) return res.status(403).json({ error: "Invalid secret" });
  const text = String(message || "");
  if (!/received/i.test(text) || /transferred/i.test(text)) {
    return res.json({ status: "ignored_outgoing_or_other" });
  }
  const amountMatch = text.match(/(?:ETB|Birr)\s*([0-9,]+(?:\.[0-9]+)?)/i);
  const txMatch = text.match(/(?:transaction\s*(?:number|id|no\.?)\s*(?:is|:)?\s*)([A-Z0-9]{8,15})/i) || text.match(/\b([A-Z0-9]{9,12})\b/);
  if (amountMatch && txMatch) {
    const amount = parseFloat(amountMatch[1].replace(/,/g, ''));
    const txId = txMatch[1].toUpperCase();
    if (!validReceipts[txId]) { validReceipts[txId] = { amount, used: false, time: Date.now() }; saveDB(); }
  }
  res.json({ status: "received" });
});

app.post('/api/verify-telebirr', async (req, res) => {
  const { userId, amount, txId } = req.body;
  const cleanId = String(txId || "").trim().toUpperCase();
  const reqAmt = Number(amount);
  const receipt = validReceipts[cleanId];
  if (!receipt) return res.status(404).json({ error: "ይህ Transaction ID በ Telebirr አልተገኘም!" });
  if (receipt.used) return res.status(400).json({ error: "ይህ Transaction ID ቀድሞ ጥቅም ላይ ውሏል!" });
  if (Math.floor(receipt.amount) !== Math.floor(reqAmt)) return res.status(400).json({ error: `የተላከው ብር (${receipt.amount} ብር) እና ያስገቡት መጠን አይመሳሰልም!` });
  receipt.used = true;
  const user = getUser(userId);
  user.balance += reqAmt;
  saveDB();
  await sendTelegram(userId, `✅ <b>${reqAmt} ብር</b> በ Telebirr (<code>${cleanId}</code>) ገብቷል! አዲስ ሂሳብ: <b>${user.balance} ብር</b>`);
  res.json({ success: true, balance: user.balance });
});

app.post('/api/withdraw', async (req, res) => {
  const { userId, name, phone, amount } = req.body;
  const reqAmt = Number(amount);
  const user = getUser(userId, name);
  if (reqAmt < 50 || user.balance < reqAmt) return res.status(400).json({ error: "በቂ ሂሳብ የለዎትም (ዝቅተኛው 50 ብር)።" });
  user.balance -= reqAmt;
  withdrawals.unshift({ id: Date.now(), userId, name: user.name, phone, amount: reqAmt, status: "Pending" });
  saveDB();
  await sendTelegram(ADMIN_CHAT_ID, `💸 <b>አዲስ የወጪ ጥያቄ</b>\n👤 ${user.name}\n📱 ${phone}\n💰 ${reqAmt} ብር`);
  res.json({ success: true, balance: user.balance });
});

app.post('/api/telegram-webhook', async (req, res) => {
  try {
    const msg = req.body && req.body.message;
    if (msg && msg.chat && msg.text) {
      const chatId = msg.chat.id;
      const firstName = msg.from && msg.from.first_name ? msg.from.first_name : "ተጫዋች";
      getUser(chatId, firstName);
      const tgUrl = "https://" + "api.telegram.org" + "/bot" + BOT_TOKEN + "/sendMessage";
      await axios.post(tgUrl, {
        chat_id: chatId,
        text: `🎱 <b>እንኳን ወደ ሀበሻ ቢንጎ 24/7 በደህና መጡ ${firstName}!</b>\n\n💰 በ 10 ብር ይጫወቱ — 80% ሽልማት ወዲያውኑ ያሸንፉ!\n👇 ጨዋታውን ለመጀመር ከታች ያለውን <b>Play</b> ይጫኑ፦`,
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [[{ text: "🎮 Play Habesha Bingo", web_app: { url: "https://" + "girmaybingo808.github.io" + "/bingo808gg/" } }]]
        }
      });
    }
  } catch (e) {}
  res.sendStatus(200);
});

app.get('/admin/pay', (req, res) => {
  if (req.query.pass !== ADMIN_PASS) return res.status(403).send("Access Denied");
  const wId = Number(req.query.id);
  const item = withdrawals.find(w => w.id === wId);
  if (item) {
    item.status = "Paid";
    item.paidAt = Date.now();
    saveDB();
  }
  res.redirect('/admin?pass=' + encodeURIComponent(ADMIN_PASS));
});

app.get('/admin', (req, res) => {
  if (req.query.pass !== ADMIN_PASS) return res.status(403).send("<h2>❌ Access Denied</h2>");
  const fiveDaysMs = 5 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  const beforeLen = withdrawals.length;
  withdrawals = withdrawals.filter(w => !(w.status === "Paid" && w.paidAt && (now - w.paidAt > fiveDaysMs)));
  if (withdrawals.length !== beforeLen) saveDB();

  const userList = Object.values(users);
  const totalUserBal = userList.reduce((sum, u) => sum + u.balance, 0);
  const wRows = withdrawals.map(w => {
    const isPaid = w.status === "Paid";
    const actionBtn = isPaid
      ? `<span style="background:#16a34a;color:#fff;padding:5px 10px;border-radius:6px;font-weight:bold;display:inline-block">Paid ✅</span>`
      : `<a href="/admin/pay?pass=${encodeURIComponent(ADMIN_PASS)}&id=${w.id}" style="background:#dc2626;color:#fff;padding:5px 10px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">Not Paid</a>`;
    return `<tr><td>${w.name}</td><td><strong>${w.phone}</strong> <button onclick="navigator.clipboard.writeText('${w.phone}');this.textContent='Copied ✅';" style="background:#0284c7;color:#fff;border:none;padding:3px 7px;border-radius:4px;font-size:11px;cursor:pointer">Copy 📋</button></td><td>${w.amount} ብር</td><td>${actionBtn}</td></tr>`;
  }).join('');
  const uRows = userList.map(u => `<tr><td>${u.id}</td><td>${u.name}</td><td>${u.balance} ብር</td></tr>`).join('');
  res.send(`<!DOCTYPE html><html lang="am"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>Admin</title><style>body{font-family:sans-serif;background:#f1f5f9;padding:15px}.card{background:#fff;padding:15px;border-radius:10px;margin-bottom:15px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left}th{background:#1e293b;color:#fff}</style></head><body><h2>📊 ሀበሻ ቢንጎ Admin</h2><div class="card"><p>💰 <strong>የቤቱ ትርፍ (20%):</strong> ${houseCommission} ብር</p><p>👥 <strong>ተጫዋቾች:</strong> ${userList.length} (ጠቅላላ ሂሳብ: ${totalUserBal} ብር)</p><p>🎱 <strong>ዙር:</strong> #${game.roundId}</p></div><div class="card"><h3>💸 Withdrawals</h3><table><tr><th>ተጫዋች</th><th>ስልክ</th><th>መጠን</th><th>ሁኔታ</th></tr>${wRows}</table></div><div class="card"><h3>👥 Users</h3><table><tr><th>ID</th><th>ስም</th><th>ሂሳብ</th></tr>${uRows}</table></div></body></html>`);
});

app.get('/', (req, res) => res.send('Habesha Bingo 24/7 Server is Live!'));
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
