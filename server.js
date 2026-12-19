const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs');

const app = express();
app.use(cors());
app.use(express.json());

const BOT_TOKEN = process.env.BOT_TOKEN || "";
const ADMIN_SECRET = process.env.ADMIN_SECRET || "besha808admin";
const DB_FILE = './bingo_db.json';

let users = {};
let usedTxIds = new Set();
let pendingWithdraws = [];
let houseCommission = 0;

if (fs.existsSync(DB_FILE)) {
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    users = raw.users || {};
    usedTxIds = new Set(raw.usedTxIds || []);
    pendingWithdraws = raw.pendingWithdraws || [];
    houseCommission = raw.houseCommission || 0;
  } catch (e) {}
}

function saveDB() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify({
      users,
      usedTxIds: Array.from(usedTxIds),
      pendingWithdraws,
      houseCommission
    }, null, 2));
  } catch (e) {}
}

function getUser(userId, name) {
  const id = String(userId || "guest");
  if (!users[id]) users[id] = { userId: id, name: name || "ተጫዋች", balance: 0 };
  if (name && name !== "ተጫዋች") users[id].name = name;
  return users[id];
}

function verifyTelegramAuth(initData) {
  if (!BOT_TOKEN || !initData) return true;
  try {
    const urlParams = new URLSearchParams(initData);
    const hash = urlParams.get('hash');
    urlParams.delete('hash');
    const dataCheckString = Array.from(urlParams.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const calcHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
    return calcHash === hash;
  } catch (e) { return false; }
}

function getCardGrid(id) {
  let s = id * 9301 + 49297;
  function rn() { s = (s * 9301 + 49297) % 233280; return s / 233280; }
  const cols = [];
  for (let c = 0; c < 5; c++) {
    const a = c * 15 + 1;
    const arr = Array.from({ length: 15 }, (_, idx) => a + idx);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rn() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    cols.push(arr.slice(0, 5));
  }
  return cols;
}

function checkCardWin(cardId, calledSet) {
  const cols = getCardGrid(cardId);
  const h = (r, c) => (r === 2 && c === 2) || calledSet.has(cols[c][r]);
  for (let i = 0; i < 5; i++) {
    if (h(i, 0) && h(i, 1) && h(i, 2) && h(i, 3) && h(i, 4)) return "አግድም";
    if (h(0, i) && h(1, i) && h(2, i) && h(3, i) && h(4, i)) return "ቁልቁል";
  }
  if (h(0, 0) && h(1, 1) && h(2, 2) && h(3, 3) && h(4, 4)) return "ሰያፍ";
  if (h(0, 4) && h(1, 3) && h(2, 2) && h(3, 1) && h(4, 0)) return "ሰያፍ";
  if (h(0, 0) && h(0, 4) && h(4, 0) && h(4, 4)) return "Outer Corner";
  if (h(1, 1) && h(1, 3) && h(3, 1) && h(3, 3)) return "Inner Corner";
  return null;
}
let game = { roundId: 1, state: 0, timeLeft: 38, sequence: [], called: [], picks: [], winnersText: "", winnersList: [], prize80: 0 };

function startNewRound() {
  const nums = Array.from({ length: 75 }, (_, i) => i + 1);
  for (let i = nums.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [nums[i], nums[j]] = [nums[j], nums[i]];
  }
  game = { roundId: game.roundId + 1, state: 0, timeLeft: 38, sequence: nums, called: [], picks: [], winnersText: "", winnersList: [], prize80: 0 };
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
      game.winnersList = winners.map(w => ({ name: w.name, cardId: w.cardId, winType: w.winType }));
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
    prize80: game.state === 2 ? game.prize80 : currentPrize80,
    winnersText: game.winnersText,
    winnersList: game.winnersList || []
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
app.post('/api/verify-telebirr', (req, res) => {
  if (!verifyTelegramAuth(req.headers['x-telegram-init-data'])) return res.status(401).json({ error: "Unauthorized" });
  const { userId, amount, txId } = req.body;
  const amt = Number(amount);
  const cleanTx = String(txId || "").trim().toUpperCase();
  if (isNaN(amt) || amt < 10) return res.status(400).json({ error: "ዝቅተኛው መጠን 10 ብር ነው" });
  if (!/^[A-Z0-9]{10}$/.test(cleanTx)) return res.status(400).json({ error: "Transaction ID 10 ፊደላትና ቁጥሮች መሆን አለበት" });
  if (usedTxIds.has(cleanTx)) return res.status(400).json({ error: "ይህ Transaction ID ቀድሞ ጥቅም ላይ ውሏል!" });

  usedTxIds.add(cleanTx);
  const user = getUser(userId);
  user.balance += amt;
  saveDB();
  res.json({ balance: user.balance });
});

app.post('/api/withdraw', (req, res) => {
  if (!verifyTelegramAuth(req.headers['x-telegram-init-data'])) return res.status(401).json({ error: "Unauthorized" });
  const { userId, name, phone, amount } = req.body;
  const amt = Number(amount);
  const user = getUser(userId, name);
  if (isNaN(amt) || amt < 50 || amt > user.balance) return res.status(400).json({ error: "በቂ ሂሳብ የለዎትም (ዝቅተኛው 50 ብር)" });

  user.balance -= amt;
  pendingWithdraws.push({
    id: Date.now(),
    userId: String(userId),
    name: user.name,
    phone: String(phone),
    amount: amt,
    status: "pending",
    createdAt: new Date().toISOString()
  });
  saveDB();
  res.json({ balance: user.balance });
});

app.get('/api/admin/stats', (req, res) => {
  if (req.query.key !== ADMIN_SECRET) return res.status(403).json({ error: "Forbidden" });
  res.json({ houseCommission, totalUsers: Object.keys(users).length, pendingWithdraws, users });
});

app.get('/', (req, res) => res.send("Habesha Bingo 24/7 Live Server Running!"));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Server running on port", PORT));
