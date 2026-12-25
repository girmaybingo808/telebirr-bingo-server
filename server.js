const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || "";
const ADMIN_TELEGRAM_ID = process.env.ADMIN_TELEGRAM_ID || "";
const SMS_SECRET = process.env.SMS_SECRET || "808ggg";
const DB_FILE = path.join(__dirname, 'bingo_db.json');

let users = {};
let telebirrReceipts = {};
let withdrawRequests = [];
let houseCommission = 0;

function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      users = data.users || {};
      telebirrReceipts = data.telebirrReceipts || {};
      withdrawRequests = data.withdrawRequests || [];
      houseCommission = data.houseCommission || 0;
    }
  } catch (e) { console.error("DB load err:", e); }
}

function saveDB() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify({ users, telebirrReceipts, withdrawRequests, houseCommission }, null, 2));
  } catch (e) { console.error("DB save err:", e); }
}
loadDB();

function getUser(userId, name) {
  const id = String(userId || "guest");
  if (!users[id]) users[id] = { id, name: name || "ተጫዋች", balance: 0 };
  else if (name) users[id].name = name;
  return users[id];
}

function verifyTelegramAuth(initData) {
  if (!BOT_TOKEN || !initData) return true;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return true;
    params.delete('hash');
    const dataCheckArr = [];
    Array.from(params.keys()).sort().forEach(key => {
      dataCheckArr.push(`${key}=${params.get(key)}`);
    });
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const calculatedHash = crypto.createHmac('sha256', secretKey).update(dataCheckArr.join('\n')).digest('hex');
    return calculatedHash === hash;
  } catch (e) { return true; }
}

function getCardColumns(cardId) {
  let s = cardId * 9301 + 49297;
  function rn() { s = (s * 9301 + 49297) % 233280; return s / 233280; }
  const cols = [];
  for (let c = 0; c < 5; c++) {
    const start = c * 15 + 1;
    const arr = Array.from({ length: 15 }, (_, i) => start + i);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rn() * (i + 1));
      const x = arr.splice(j, 1)[0];
      arr.push(x);
    }
    cols.push(arr.slice(0, 5));
  }
  return cols;
}

function checkCardWin(cardId, calledSet) {
  const cols = getCardColumns(cardId);
  const hit = (r, c) => (r === 2 && c === 2) || calledSet.has(cols[c][r]);
  for (let i = 0; i < 5; i++) {
    if (hit(i,0) && hit(i,1) && hit(i,2) && hit(i,3) && hit(i,4)) return "አግድም";
    if (hit(0,i) && hit(1,i) && hit(2,i) && hit(3,i) && hit(4,i)) return "ቁልቁል";
  }
  if (hit(0,0) && hit(1,1) && hit(2,2) && hit(3,3) && hit(4,4)) return "ሰያፍ";
  if (hit(0,4) && hit(1,3) && hit(2,2) && hit(3,1) && hit(4,0)) return "ሰያፍ";
  if (hit(0,0) && hit(0,4) && hit(4,0) && hit(4,4)) return "Outer Corner";
  if (hit(1,1) && hit(1,3) && hit(3,1) && hit(3,3)) return "Inner Corner";
  return null;
}
let game = { roundId: 1, state: 0, timeLeft: 43, sequence: [], called: [], picks: [], winnersText: "", winnersList: [], prize88: 0 };

function startNewRound() {
  const nums = Array.from({ length: 75 }, (_, i) => i + 1);
  for (let i = nums.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [nums[i], nums[j]] = [nums[j], nums[i]];
  }
  game = { roundId: game.roundId + 1, state: 0, timeLeft: 43, sequence: nums, called: [], picks: [], winnersText: "", winnersList: [], prize88: 0 };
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
  if (game.called.length >= maxCall) { game.state = 2; game.timeLeft = 11; return; }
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
      game.state = 2;
      game.timeLeft = 11;
      const totalPool = game.picks.length * 10;
      const totalPrize = Math.round(totalPool * 0.88);
      houseCommission += (totalPool - totalPrize);
      game.prize88 = totalPrize;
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
      return;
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
  const currentPrize88 = Math.round(game.picks.length * 10 * 0.88);
  res.json({
    roundId: game.roundId, state: game.state, timeLeft: game.timeLeft,
    called: game.called, maxCall, takenCards, myCards, balance: user.balance,
    prize88: game.state === 2 ? game.prize88 : currentPrize88,
    prize80: game.state === 2 ? game.prize88 : currentPrize88,
    winnersText: game.winnersText,
    winnersList: game.winnersList || []
  });
});

app.post('/api/pick-card', (req, res) => {
  if (!verifyTelegramAuth(req.headers['x-telegram-init-data'])) return res.status(401).json({ error: "Unauthorized" });
  const { userId, name, cardId } = req.body;
  const id = Number(cardId), uId = String(userId);
  if (game.state !== 0) return res.status(400).json({ error: "ጨዋታ ተጀምሯል!" });
  if (id < 1 || id > 4369) return res.status(400).json({ error: "ከ 1 እስከ 4369 ይምረጡ" });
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
  const incomingSecret = req.query.secret || (req.body && req.body.secret);
  if (incomingSecret !== SMS_SECRET) {
    return res.status(401).json({ error: "Invalid secret" });
  }

  const b = req.body || {};
  const text = String(b.text || b.message || b.content || b.body || b.msg || JSON.stringify(b));
  const sender = String(b.from || b.sender || b.address || b.phone || "127");
  console.log("Incoming SMS:", sender, text);

  const isIncomingMoney = /received|credited|ተቀብለዋል|ገቢ/i.test(text) && !/transferred|sent|debited|ልከዋል/i.test(text);
  if (!isIncomingMoney) {
    return res.json({ ok: true, ignored: "Not an incoming deposit SMS" });
  }

  if (text.includes("127") || sender.includes("127") || /ETB|Birr|telebirr/i.test(text)) {
    const amtMatch = text.match(/(?:received|credited|ETB|Birr|ብር)\s*([0-9]+(?:\.[0-9]+)?)/i) || text.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:ETB|Birr|ብር)/i);
    const txMatch = text.match(/(?:transaction number is|Ref|ID|ቁጥር)\s*[:\-]?\s*([A-Z0-9]{7,15})/i) || text.match(/\b([A-Z0-9]{10})\b/);
    if (amtMatch && txMatch) {
      const amount = Math.floor(parseFloat(amtMatch[1]));
      const txId = txMatch[1].toUpperCase();
      if (!telebirrReceipts[txId]) {
        telebirrReceipts[txId] = { amount, used: false, time: Date.now() };
        saveDB();
      }
      return res.json({ ok: true, txId, amount });
    }
  }
  res.json({ ok: true, ignored: true });
});

app.post('/api/verify-telebirr', (req, res) => {
  if (!verifyTelegramAuth(req.headers['x-telegram-init-data'])) return res.status(401).json({ error: "Unauthorized" });
  const { userId, amount, txId } = req.body;
  const code = String(txId || "").trim().toUpperCase();
  const amt = Number(amount);
  const receipt = telebirrReceipts[code];
  if (!receipt) return res.status(400).json({ error: "ይህ Transaction ID ገና በ Telebirr SMS አልደረሰም ወይም ተሳስቷል።" });
  if (receipt.used) return res.status(400).json({ error: "ይህ Transaction ID ቀድሞ ጥቅም ላይ ውሏል!" });
  if (receipt.amount !== amt) return res.status(400).json({ error: `የተላከው ብር ${receipt.amount} ብር ነው፤ እባክዎ ትክክለኛውን መጠን ያስገቡ።` });

  receipt.used = true;
  receipt.usedBy = String(userId);
  const user = getUser(userId);
  user.balance += amt;
  saveDB();
  res.json({ balance: user.balance });
});

async function sendTelegramAlert(msgText) {
  const token = String(process.env.BOT_TOKEN || BOT_TOKEN || "").trim();
  const chatId = String(process.env.ADMIN_TELEGRAM_ID || ADMIN_TELEGRAM_ID || "").trim();
  if (!token || !chatId) return { ok: false, error: "BOT_TOKEN ወይም ADMIN_TELEGRAM_ID በ Render Environment ላይ አልገባም" };
  try {
    const tgUrl = "https://" + "api.telegram.org/bot" + token + "/sendMessage";
    const r = await fetch(tgUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: msgText })
    });
    return await r.json();
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

app.post('/api/withdraw', async (req, res) => {
  if (!verifyTelegramAuth(req.headers['x-telegram-init-data'])) return res.status(401).json({ error: "Unauthorized" });
  const { userId, name, phone, amount } = req.body;
  const amt = Number(amount);
  const user = getUser(userId, name);
  if (amt < 50 || amt > user.balance) return res.status(400).json({ error: "በቂ ሂሳብ የለዎትም (ዝቅተኛ 50 ብር)" });

  user.balance -= amt;
  const reqObj = { id: Date.now(), userId: String(userId), name: user.name, phone, amount: amt, status: "pending", time: new Date().toISOString() };
  withdrawRequests.push(reqObj);
  saveDB();

  const msgText = `💸 አዲስ የወጪ (Withdraw) ጥያቄ\n👤 ተጫዋች: ${user.name}\n📱 Telebirr ስልክ: ${phone}\n💰 መጠን: ${amt} ብር\n⏰ የወጪ ሰዓት: 12:00 ጠዋት - 4:00 ምሽት`;
  sendTelegramAlert(msgText).then(r => console.log("TG Alert Result:", r));

  res.json({ balance: user.balance });
});

app.get('/api/admin/test-tg', async (req, res) => {
  if (req.query.secret !== SMS_SECRET) return res.status(401).json({ error: "Invalid secret" });
  const result = await sendTelegramAlert("🔔 የሀበሻ ቢንጎ Telegram Alert በትክክል እየሰራ ነው!");
  res.json(result);
});

app.get('/api/admin/data', (req, res) => {
  if (req.query.secret !== SMS_SECRET) return res.status(401).json({ error: "Invalid secret" });
  res.json({ roundId: game.roundId, houseCommission, users, telebirrReceipts, withdrawRequests });
});

app.post('/api/admin/approve-withdraw', (req, res) => {
  if (req.query.secret !== SMS_SECRET) return res.status(401).json({ error: "Invalid secret" });
  const item = withdrawRequests.find(w => w.id === Number(req.body.id));
  if (item) { item.status = "paid"; saveDB(); }
  res.json({ ok: true });
});

app.post('/api/admin/add-balance', (req, res) => {
  if (req.query.secret !== SMS_SECRET) return res.status(401).json({ error: "Invalid secret" });
  const u = getUser(req.body.userId, req.body.name);
  u.balance += Number(req.body.amount || 0);
  saveDB();
  res.json({ ok: true, balance: u.balance });
});
app.get('/admin', (req, res) => {
  res.send(`<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Habesha Bingo Admin</title>
<style>body{font-family:sans-serif;background:#f1f5f9;margin:0;padding:12px;color:#1e293b}
.box{max-width:600px;margin:auto;background:#fff;padding:14px;border-radius:12px;box-shadow:0 2px 8px rgba(0,0,0,.08)}
h2,h3{margin:8px 0;color:#0f172a}.stat{background:#1e293b;color:#fff;padding:12px;border-radius:10px;font-weight:bold;margin-bottom:12px;display:flex;justify-content:space-between;font-size:13px;gap:6px;flex-wrap:wrap}
input,button{padding:8px;border-radius:8px;border:1px solid #cbd5e1;font-size:14px}button{background:#16a34a;color:#fff;border:none;font-weight:bold;cursor:pointer}
.cp-btn{background:#0284c7;padding:3px 7px;font-size:11px;border-radius:5px;margin-left:4px}
.row{border-bottom:1px solid #e2e8f0;padding:8px 0;font-size:13px;display:flex;justify-content:space-between;align-items:center}
.badge{padding:5px 10px;border-radius:6px;font-size:12px;color:#fff;font-weight:bold;border:none}.pend{background:#dc2626;cursor:pointer}.paid{background:#16a34a}</style></head>
<body><div class="box"><h2>🎱 ሀበሻ ቢንጎ Admin Dashboard</h2>
<div id="loginBox" style="display:flex;gap:6px;margin-bottom:10px"><input id="sec" type="password" placeholder="Secret (808ggg)" style="flex:1"><button onclick="loginAdmin()">ግባ</button></div>
<div id="topBar" style="display:none;justify-content:space-between;gap:6px;margin-bottom:10px"><button onclick="loadAdmin()" style="background:#0284c7">🔄 Refresh</button><button onclick="testTgAlert()" style="background:#7e22ce">🔔 Test Alert</button><button onclick="logoutAdmin()" style="background:#64748b">🔒 Logout</button></div>
<div id="content" style="display:none">
<div class="stat"><span>💰 ኮሚሽን (12%): <span id="comm">0</span> ብር</span><span>🎯 ዙር #<span id="rnd">1</span></span><span>👥 ተጫዋቾች: <span id="uCnt">0</span></span></div>
<h3>💸 የወጪ (Withdraw) ጥያቄዎች</h3><div id="wList"></div>
<h3>📲 የ Telebirr ደረሰኞች (SMS Receipts)</h3><div id="rList"></div>
<h3>👤 የተጫዋቾች ሂሳብ</h3><div id="uList"></div>
</div></div>
<script>
const FOUR_HOURS = 4 * 60 * 60 * 1000;
function getSavedSecret(){
  const s = localStorage.getItem('admin_sec');
  const t = Number(localStorage.getItem('admin_sec_time') || 0);
  if(s && (Date.now() - t < FOUR_HOURS)) return s;
  localStorage.removeItem('admin_sec');
  localStorage.removeItem('admin_sec_time');
  return '';
}
function loginAdmin(){
  const s = document.getElementById('sec').value.trim();
  if(!s) return;
  localStorage.setItem('admin_sec', s);
  localStorage.setItem('admin_sec_time', String(Date.now()));
  loadAdmin();
}
function logoutAdmin(){
  localStorage.removeItem('admin_sec');
  localStorage.removeItem('admin_sec_time');
  document.getElementById('content').style.display='none';
  document.getElementById('topBar').style.display='none';
  document.getElementById('loginBox').style.display='flex';
  document.getElementById('sec').value='';
}
function testTgAlert(){
  const s = getSavedSecret();
  if(!s) return;
  fetch('/api/admin/test-tg?secret='+encodeURIComponent(s)).then(r=>r.json()).then(d=>{
    if(d.ok) alert('✅ Telegram Alert ተልኳል! ቦትህን እይ።');
    else alert('❌ አልተላከም! ምክንያት: ' + (d.description || d.error || JSON.stringify(d)));
  });
}
function cpPh(btn,ph){
  const ta=document.createElement('textarea');ta.value=ph;document.body.appendChild(ta);ta.select();
  try{document.execCommand('copy');}catch(e){}
  document.body.removeChild(ta);
  if(navigator.clipboard)navigator.clipboard.writeText(ph).catch(()=>{});
  btn.textContent='Copied ✅';btn.style.background='#16a34a';
  setTimeout(()=>{btn.textContent='Copy 📋';btn.style.background='#0284c7';},1500);
}
function loadAdmin(){
  const s = getSavedSecret() || document.getElementById('sec').value.trim();
  if(!s) return;
  fetch('/api/admin/data?secret='+encodeURIComponent(s)).then(r=>r.json()).then(d=>{
    if(d.error){logoutAdmin();alert('❌ የይለፍ ቃል ተሳስቷል ወይም 4 ሰዓት አልፏል!');return;}
    localStorage.setItem('admin_sec', s);
    if(!localStorage.getItem('admin_sec_time')) localStorage.setItem('admin_sec_time', String(Date.now()));
    document.getElementById('loginBox').style.display='none';
    document.getElementById('topBar').style.display='flex';
    document.getElementById('content').style.display='block';
    document.getElementById('comm').textContent=d.houseCommission;
    document.getElementById('rnd').textContent=d.roundId||1;
    const uArr=Object.values(d.users||{});
    document.getElementById('uCnt').textContent=uArr.length;
    document.getElementById('wList').innerHTML=(d.withdrawRequests||[]).slice().reverse().map(w=>
      '<div class="row"><div><strong>'+w.name+'</strong> ('+w.phone+') <button class="cp-btn" onclick="cpPh(this,\\''+w.phone+'\\')">Copy 📋</button> - <b>'+w.amount+' ብር</b><br><small>'+w.time+'</small></div><div>'+
      (w.status==='pending'?'<button class="badge pend" onclick="approveW('+w.id+')">Not Paid ❌</button>':'<span class="badge paid">Paid ✅</span>')+'</div></div>'
    ).join('')||'<p>ምንም የወጪ ጥያቄ የለም</p>';
    document.getElementById('rList').innerHTML=Object.entries(d.telebirrReceipts||{}).reverse().map(([k,v])=>
      '<div class="row"><span><b>'+k+'</b> — '+v.amount+' ብር</span><span class="badge '+(v.used?'paid':'pend')+'">'+(v.used?'Used':'Unused')+'</span></div>'
    ).join('')||'<p>ምንም ደረሰኝ የለም</p>';
    document.getElementById('uList').innerHTML=uArr.map(u=>
      '<div class="row"><span>'+u.name+' (ID: '+u.id+')</span><b>'+u.balance+' ብር</b></div>'
    ).join('');
  });
}
function approveW(id){
  const s = getSavedSecret();
  if(!s){logoutAdmin();return;}
  fetch('/api/admin/approve-withdraw?secret='+encodeURIComponent(s),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})}).then(()=>loadAdmin());
}
window.onload = function(){ if(getSavedSecret()) loadAdmin(); };
</script></body></html>`);
});

app.get('/', (req, res) => res.send(`Habesha Bingo Live Server Running! House Commission: ${houseCommission} ETB`));

app.listen(PORT, () => console.log(`Bingo server running on port ${PORT}`));
