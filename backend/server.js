'use strict';
/**
 * 微生物资源智能挖掘双引擎平台 · 轻量同步后端
 * 零第三方依赖，仅使用 Node.js 内置模块。
 *
 * 启动：node server.js   或   npm start
 * 默认：http://127.0.0.1:8787
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------------- 配置 ----------------
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'server-db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const REPORT_DIR = path.join(DATA_DIR, 'reports');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PLATFORM_HTML = path.join(ROOT, '..', 'optimized.html');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
// 访问令牌：设置 AUTH_TOKEN 环境变量后，除 /api/health 外的所有 /api/* 接口
// 都要求携带 X-Auth-Token 头（或 Authorization: Bearer <token>）。未设置则开放访问。
const AUTH_TOKEN = String(process.env.AUTH_TOKEN || '').trim();
const MAX_BODY = 32 * 1024 * 1024; // 32 MiB
const MAX_BACKUPS = 10;
const MAX_REPORTS = 50;
const BASELINE = {
  source: '4fd3228f49d02d249240aa946c1343d5c37f9e7c110dec2fd49c5f47e616c026',
  plan: '8ae52913079afbc6210370fda2979cd99ae1e7ad58265a4c4f33ae349e0e2c21'
};

[DATA_DIR, BACKUP_DIR, REPORT_DIR, UPLOAD_DIR].forEach((d) => fs.mkdirSync(d, { recursive: true }));

// ---------------- 工具 ----------------
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const nowISO = () => new Date().toISOString();
const safeName = (name) => String(name || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
const json = (res, code, obj) => {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  res.end(body);
};
const fail = (res, code, msg) => json(res, code, { ok: false, error: msg });

// 令牌校验：恒定时间比较，避免时序侧信道
function tokenOf(req) {
  const h = req.headers['x-auth-token'];
  if (typeof h === 'string' && h.trim()) return h.trim();
  const auth = req.headers['authorization'];
  if (typeof auth === 'string') {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m) return m[1].trim();
  }
  return '';
}
function tokenMatches(candidate) {
  if (!AUTH_TOKEN) return true;
  if (!candidate || candidate.length !== AUTH_TOKEN.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(AUTH_TOKEN)); }
  catch (_) { return false; }
}
function checkAuth(req, res) {
  if (!AUTH_TOKEN) return true; // 开放模式
  if (tokenMatches(tokenOf(req))) return true;
  fail(res, 401, '访问令牌缺失或不正确：请在平台“服务器同步”面板填写令牌，或请求头携带 X-Auth-Token');
  return false;
}

// 原子写入：写临时文件再 rename，避免中途崩溃损坏数据
function atomicWrite(file, content) {
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

// 读取请求体（带大小限制）
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > MAX_BODY) {
        reject(new Error('请求体超过 32 MiB 上限'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJSON(req) {
  const buf = await readBody(req);
  if (!buf.length) throw new Error('请求体为空');
  try { return JSON.parse(buf.toString('utf8')); }
  catch (_) { throw new Error('请求体不是合法 JSON'); }
}

// ---------------- 服务端数据模型 ----------------
function emptyDB() {
  return {
    version: 1, createdAt: nowISO(), updatedAt: nowISO(), revision: 0,
    payload: null, payloadHash: null,
    audit: []
  };
}
function loadDB() {
  if (!fs.existsSync(DB_FILE)) return emptyDB();
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!db || typeof db !== 'object' || !Array.isArray(db.audit)) throw new Error('bad shape');
    return db;
  } catch (_) {
    // 损坏时隔离原文件，不静默丢数据
    try { fs.copyFileSync(DB_FILE, path.join(DATA_DIR, 'server-db.corrupt-' + Date.now() + '.json')); } catch (_e) {}
    return emptyDB();
  }
}
function saveDB(db) {
  db.updatedAt = nowISO();
  atomicWrite(DB_FILE, JSON.stringify(db, null, 2));
}
function appendAudit(db, action, detail) {
  const prev = db.audit.length ? db.audit[db.audit.length - 1].hash : '';
  const at = nowISO();
  const hash = sha256(prev + '|' + action + '|' + detail + '|' + at);
  db.audit.push({ at, action, detail: String(detail).slice(0, 2000), prev, hash });
  if (db.audit.length > 1000) db.audit = db.audit.slice(-1000);
}

// ---------------- 静态文件 ----------------
function servePlatform(res) {
  if (!fs.existsSync(PLATFORM_HTML)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('未找到 optimized.html');
    return;
  }
  const buf = fs.readFileSync(PLATFORM_HTML);
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-cache'
  });
  res.end(buf);
}

// ---------------- 路由 ----------------
// ollama 上游：默认本机回环；如需指向别的机器可用 OLLAMA_UPSTREAM 覆盖
const OLLAMA_UPSTREAM = String(process.env.OLLAMA_UPSTREAM || 'http://127.0.0.1:11434').replace(/\/+$/, '');

/* 把 /ollama/xxx 原样转发到上游 /xxx（含请求体与响应流）。
   只回写必要响应头，避免 content-length/transfer-encoding 冲突。 */
function proxyOllama(req, res, pathname, search) {
  let upstream;
  try { upstream = new URL(OLLAMA_UPSTREAM); }
  catch (_e) { return fail(res, 500, 'OLLAMA_UPSTREAM 不是合法地址：' + OLLAMA_UPSTREAM); }
  const sub = pathname.replace(/^\/ollama/, '') || '/';
  const headers = Object.assign({}, req.headers, { host: upstream.host });
  delete headers.connection;
  const up = http.request({
    protocol: upstream.protocol,
    hostname: upstream.hostname,
    port: upstream.port || (upstream.protocol === 'https:' ? 443 : 80),
    method: req.method,
    path: sub + (search || ''),
    headers: headers
  }, (ur) => {
    res.writeHead(ur.statusCode || 502, {
      'Content-Type': ur.headers['content-type'] || 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no'
    });
    ur.pipe(res);
  });
  // 模型推理可能跑很久（长上下文/大模型），超时给到 10 分钟
  up.setTimeout(600000, () => up.destroy(new Error('上游 ' + OLLAMA_UPSTREAM + ' 响应超时')));
  up.on('error', (e) => {
    if (!res.headersSent) fail(res, 502, 'ollama 不可达（' + OLLAMA_UPSTREAM + '）：' + e.message + '；请确认 ollama serve 正在运行');
    else { try { res.end(); } catch (_e2) {} }
  });
  req.on('aborted', () => up.destroy());
  req.pipe(up);
}

async function handle(req, res) {
  const rawUrl = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const pathname = decodeURIComponent(rawUrl.pathname);
  const method = req.method.toUpperCase();

  // 健康检查（免认证，用于探测与获取认证状态）
  if (pathname === '/api/health' && method === 'GET') {
    const db = loadDB();
    return json(res, 200, {
      ok: true, service: 'micro-mining-sync', time: nowISO(),
      revision: db.revision, updatedAt: db.updatedAt,
      hasData: !!db.payload, backups: listBackupFiles().length, reports: listReportFiles().length,
      authRequired: !!AUTH_TOKEN,
      node: process.version
    });
  }

  // 本机 ollama 反向代理：局域网设备（手机/平板）经本后端访问模型，
  // 好处是只有一个端口、同源无跨域、模型服务仍可只绑回环。
  if (pathname === '/ollama' || pathname.startsWith('/ollama/')) {
    return proxyOllama(req, res, pathname, rawUrl.search);
  }

  // 令牌认证门：除 /api/health 外的所有 /api/* 接口（静态页面不拦截，仅保护数据）
  if (pathname.startsWith('/api/') && AUTH_TOKEN && !checkAuth(req, res)) return;

  // 拉取全量数据
  if (pathname === '/api/data' && method === 'GET') {
    const db = loadDB();
    return json(res, 200, {
      ok: true, revision: db.revision, updatedAt: db.updatedAt,
      payload: db.payload, payloadHash: db.payloadHash
    });
  }

  // 上传全量数据（乐观锁：baseRevision 必须等于当前 revision）
  if (pathname === '/api/data' && method === 'PUT') {
    let body;
    try { body = await readJSON(req); } catch (e) { return fail(res, 400, e.message); }
    if (!body || typeof body.payload !== 'string' || body.payload.length < 2) return fail(res, 400, 'payload 必须是非空字符串');
    if (Buffer.byteLength(body.payload, 'utf8') > MAX_BODY) return fail(res, 413, '数据超过 32 MiB 上限');
    let parsed;
    try { parsed = JSON.parse(body.payload); }
    catch (_) { return fail(res, 400, 'payload 不是合法 JSON'); }
    if (!parsed || !Array.isArray(parsed.candidates)) return fail(res, 400, 'payload 缺少 candidates 数组');
    if (parsed.candidates.length > 10000) return fail(res, 400, '候选数超过 10000 条上限');

    const db = loadDB();
    const base = Number(body.baseRevision);
    if (Number.isFinite(base) && base !== db.revision) {
      return json(res, 409, { ok: false, error: '服务端数据已被其他客户端更新，请先拉取最新数据再上传', currentRevision: db.revision });
    }
    // 上传前自动留一份服务端备份
    if (db.payload) createBackup(db, '上传前自动备份');
    const hash = sha256(body.payload);
    db.payload = body.payload;
    db.payloadHash = hash;
    db.revision += 1;
    appendAudit(db, '上传数据', 'revision ' + db.revision + '；hash ' + hash.slice(0, 16) + '；候选 ' + parsed.candidates.length);
    saveDB(db);
    return json(res, 200, { ok: true, revision: db.revision, hash, updatedAt: db.updatedAt });
  }

  // 备份列表
  if (pathname === '/api/backups' && method === 'GET') {
    return json(res, 200, { ok: true, items: listBackupFiles() });
  }

  // 创建备份（可指定来源：当前服务端数据）
  if (pathname === '/api/backups' && method === 'POST') {
    const db = loadDB();
    if (!db.payload) return fail(res, 400, '服务端尚无数据可备份');
    let label = '手动备份';
    try { const b = await readJSON(req); if (b && b.label) label = String(b.label).slice(0, 80); } catch (_) {}
    const item = createBackup(db, label);
    return json(res, 200, { ok: true, item });
  }

  // 下载 / 删除单个备份
  const backupMatch = pathname.match(/^\/api\/backups\/([A-Za-z0-9._-]+)$/);
  if (backupMatch) {
    const id = backupMatch[1];
    const file = path.join(BACKUP_DIR, id);
    if (!isInside(file, BACKUP_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return fail(res, 404, '备份不存在');
    if (method === 'GET') {
      const buf = fs.readFileSync(file);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length,
        'Content-Disposition': 'attachment; filename="' + id + '"' });
      return res.end(buf);
    }
    if (method === 'DELETE') {
      fs.unlinkSync(file);
      const db = loadDB();
      appendAudit(db, '删除备份', id);
      saveDB(db);
      return json(res, 200, { ok: true });
    }
  }

  // 恢复备份：把某份备份设为当前数据
  const restoreMatch = pathname.match(/^\/api\/backups\/([A-Za-z0-9._-]+)\/restore$/);
  if (restoreMatch && method === 'POST') {
    const id = restoreMatch[1];
    const file = path.join(BACKUP_DIR, id);
    if (!isInside(file, BACKUP_DIR) || !fs.existsSync(file)) return fail(res, 404, '备份不存在');
    let b;
    try { b = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (_) { return fail(res, 400, '备份文件损坏'); }
    if (typeof b.payload !== 'string' || sha256(b.payload) !== b.hash) return fail(res, 400, '备份哈希不匹配');
    const db = loadDB();
    if (db.payload) createBackup(db, '恢复前自动备份');
    db.payload = b.payload;
    db.payloadHash = b.hash;
    db.revision += 1;
    appendAudit(db, '恢复备份', id + ' → revision ' + db.revision);
    saveDB(db);
    return json(res, 200, { ok: true, revision: db.revision, hash: db.payloadHash });
  }

  // 基线文件校验：multipart 太复杂，这里接收 base64 编码的文件内容
  if (pathname === '/api/verify-baseline' && method === 'POST') {
    let body;
    try { body = await readJSON(req); } catch (e) { return fail(res, 400, e.message); }
    const kind = body && body.kind;
    if (kind !== 'source' && kind !== 'plan') return fail(res, 400, 'kind 必须是 source 或 plan');
    if (typeof body.data !== 'string' || !body.data) return fail(res, 400, '缺少 base64 文件内容');
    let buf;
    try { buf = Buffer.from(body.data, 'base64'); }
    catch (_) { return fail(res, 400, 'base64 解码失败'); }
    if (buf.length > 40 * 1024 * 1024) return fail(res, 413, '文件超过 40 MiB 上限');
    const actual = sha256(buf);
    const match = actual === BASELINE[kind];
    const at = nowISO();
    const db = loadDB();
    appendAudit(db, '基线校验', kind + ' → ' + (match ? '一致' : '不一致') + '；hash ' + actual.slice(0, 16) + '；size ' + buf.length);
    saveDB(db);
    return json(res, 200, {
      ok: true, kind, expected: BASELINE[kind], actual,
      match, size: buf.length, at
    });
  }

  // 报告列表
  if (pathname === '/api/reports' && method === 'GET') {
    return json(res, 200, { ok: true, items: listReportFiles() });
  }

  // 上传报告
  if (pathname === '/api/reports' && method === 'POST') {
    let body;
    try { body = await readJSON(req); } catch (e) { return fail(res, 400, e.message); }
    if (!body || typeof body.content !== 'string' || !body.content) return fail(res, 400, '报告内容不能为空');
    if (Buffer.byteLength(body.content, 'utf8') > MAX_BODY) return fail(res, 413, '报告超过 32 MiB 上限');
    const ext = body.format === 'html' ? 'html' : 'md';
    const id = nowISO().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex') + '.' + ext;
    const file = path.join(REPORT_DIR, id);
    atomicWrite(file, body.content);
    const db = loadDB();
    appendAudit(db, '上传报告', id + '；' + Buffer.byteLength(body.content) + ' 字节');
    saveDB(db);
    return json(res, 200, { ok: true, id, size: Buffer.byteLength(body.content) });
  }

  // 下载报告
  const reportMatch = pathname.match(/^\/api\/reports\/([A-Za-z0-9._-]+)$/);
  if (reportMatch && method === 'GET') {
    const id = reportMatch[1];
    const file = path.join(REPORT_DIR, id);
    if (!isInside(file, REPORT_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return fail(res, 404, '报告不存在');
    const buf = fs.readFileSync(file);
    const type = id.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length,
      'Content-Disposition': 'attachment; filename="' + id + '"' });
    return res.end(buf);
  }

  // 审计轨迹
  if (pathname === '/api/audit' && method === 'GET') {
    const db = loadDB();
    return json(res, 200, { ok: true, items: db.audit.slice(-200) });
  }

  // 平台页面
  if (pathname === '/' || pathname === '/index.html' || pathname === '/optimized.html') {
    if (method !== 'GET') return fail(res, 405, '不支持该方法');
    return servePlatform(res);
  }

  return fail(res, 404, '未找到接口：' + method + ' ' + pathname);
}

function isInside(target, dir) {
  const rel = path.relative(path.resolve(dir), path.resolve(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
function listFilesIn(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => {
    const p = path.join(dir, f);
    return fs.statSync(p).isFile();
  }).map((f) => {
    const st = fs.statSync(path.join(dir, f));
    return { id: f, size: st.size, at: st.mtime.toISOString() };
  }).sort((a, b) => b.at.localeCompare(a.at));
}
function listBackupFiles() { return listFilesIn(BACKUP_DIR); }
function listReportFiles() { return listFilesIn(REPORT_DIR); }
function createBackup(db, label) {
  const id = nowISO().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex') + '.json';
  const payload = db.payload || '';
  const item = {
    id, at: nowISO(), label: String(label || '备份').slice(0, 80),
    revision: db.revision, hash: sha256(payload), payload
  };
  atomicWrite(path.join(BACKUP_DIR, id), JSON.stringify(item, null, 2));
  const all = listBackupFiles();
  for (const old of all.slice(MAX_BACKUPS)) {
    try { fs.unlinkSync(path.join(BACKUP_DIR, old.id)); } catch (_e) {}
  }
  return { id, at: item.at, label: item.label, revision: item.revision, hash: item.hash, size: Buffer.byteLength(payload) };
}

// ---------------- 启动 ----------------
const server = http.createServer((req, res) => {
  // CORS（本地工具场景，允许同源以外的本机页面访问）
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Auth-Token, Authorization');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  handle(req, res).catch((e) => {
    if (!res.headersSent) fail(res, 500, '服务器内部错误：' + e.message);
    else res.end();
  });
});
server.listen(PORT, HOST, () => {
  console.log('微生物挖掘同步后端已启动：http://' + HOST + ':' + PORT);
  console.log('数据目录：' + DATA_DIR);
  if (AUTH_TOKEN) console.log('令牌认证：已开启（请求须携带 X-Auth-Token 头）');
  else console.log('令牌认证：未开启（开放模式，仅建议本机使用；多人/内网场景请设置 AUTH_TOKEN 环境变量）');
  console.log('按 Ctrl+C 停止');
});
