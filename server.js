import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, "data");
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "sabby.db");

const SESSION_COOKIE = "sid";
const SESSION_TTL = 60 * 60 * 24 * 30;
const PRODUCTS = {
  cs2: { id: "cs2", name: "sabby.run — CS2", price: 200 },
};
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    nick TEXT NOT NULL,
    nick_key TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    product_name TEXT NOT NULL,
    qty INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    used_by TEXT,
    used_by_nick TEXT,
    used_at INTEGER
  );
`);

const scryptAsync = promisify(crypto.scrypt);

function sendJson(res, data, status = 200, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...extraHeaders,
  });
  res.end(body);
}

function sendError(res, message, status = 400) {
  sendJson(res, { error: message }, status);
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function validNick(nick) {
  return /^[\p{L}\p{N}_.-]{2,24}$/u.test(nick);
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

function validPassword(password) {
  return typeof password === "string" && password.length >= 6 && password.length <= 128;
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return "scrypt$" + salt.toString("base64") + "$" + hash.toString("base64");
}

async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  try {
    const salt = Buffer.from(parts[1], "base64");
    const expected = Buffer.from(parts[2], "base64");
    const actual = await scryptAsync(password, salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

function getProto(req) {
  const forwarded = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  if (forwarded) return forwarded;
  return req.socket.encrypted ? "https" : "http";
}

function getHost(req) {
  return String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
}

function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  return origin === getProto(req) + "://" + getHost(req);
}

function sessionCookie(req, token, maxAge) {
  const secure = getProto(req) === "https" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function publicUser(row) {
  return {
    id: row.id,
    nick: row.nick,
    email: row.email,
    createdAt: row.created_at ?? row.createdAt,
    isOwner: String(row.nick_key || row.nick || "").toLowerCase() === "owner",
  };
}

function createSession(req, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).run(sha256Hex(token), userId, now, now + SESSION_TTL * 1000);
  return sessionCookie(req, token, SESSION_TTL);
}

function getSession(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  const row = db.prepare(
    "SELECT u.id, u.nick, u.nick_key, u.email, u.created_at FROM sessions s " +
      "JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?"
  ).get(tokenHash, Date.now());
  if (!row) return null;
  return { tokenHash, user: publicUser(row) };
}

function logActivity(userId, type, message, now = Date.now()) {
  db.prepare("INSERT INTO activity (user_id, type, text, created_at) VALUES (?, ?, ?, ?)").run(
    userId,
    type,
    message,
    now
  );
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(Object.assign(new Error("Слишком большой запрос"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve(null);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Некорректный запрос"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function tx(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function generateInviteCode() {
  let code = "";
  for (let i = 0; i < 8; i++) {
    if (i === 4) code += "-";
    code += INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)];
  }
  return "SABBY-" + code;
}

async function handleRegister(req, res, body) {
  const nick = text(body && body.nick);
  const email = text(body && body.email).toLowerCase();
  const password = typeof (body && body.password) === "string" ? body.password : "";
  const inviteCode = text(body && body.inviteCode).toUpperCase();

  if (!validNick(nick)) return sendError(res, "Ник: 2–24 символа, буквы, цифры, _ . -");
  if (!validEmail(email)) return sendError(res, "Укажите корректную почту");
  if (!validPassword(password)) return sendError(res, "Пароль: от 6 до 128 символов");

  const dup = db.prepare("SELECT email, nick_key FROM users WHERE email = ? OR nick_key = ?").get(
    email,
    nick.toLowerCase()
  );
  if (dup) {
    return sendError(res, dup.email === email ? "Эта почта уже зарегистрирована" : "Этот ник уже занят", 409);
  }

  const isOwnerNick = nick.toLowerCase() === "owner";
  const ownerExists = Boolean(db.prepare("SELECT id FROM users WHERE nick_key = 'owner'").get());
  const needsInvite = !(isOwnerNick && !ownerExists);

  if (needsInvite) {
    if (!inviteCode) return sendError(res, "Введите инвайт-код");
    const invite = db.prepare("SELECT code, used_by FROM invites WHERE code = ?").get(inviteCode);
    if (!invite) return sendError(res, "Неверный инвайт-код");
    if (invite.used_by) return sendError(res, "Инвайт-код уже использован", 409);
  }

  const passwordHash = await hashPassword(password);
  const userId = crypto.randomUUID();
  const now = Date.now();

  try {
    tx(() => {
      const freshDup = db
        .prepare("SELECT email, nick_key FROM users WHERE email = ? OR nick_key = ?")
        .get(email, nick.toLowerCase());
      if (freshDup) {
        throw Object.assign(
          new Error(freshDup.email === email ? "Эта почта уже зарегистрирована" : "Этот ник уже занят"),
          { status: 409 }
        );
      }
      if (needsInvite) {
        const invite = db.prepare("SELECT code, used_by FROM invites WHERE code = ?").get(inviteCode);
        if (!invite) throw Object.assign(new Error("Неверный инвайт-код"), { status: 400 });
        if (invite.used_by) throw Object.assign(new Error("Инвайт-код уже использован"), { status: 409 });
      }
      db.prepare(
        "INSERT INTO users (id, nick, nick_key, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)"
      ).run(userId, nick, nick.toLowerCase(), email, passwordHash, now);
      if (needsInvite) {
        const result = db
          .prepare(
            "UPDATE invites SET used_by = ?, used_by_nick = ?, used_at = ? WHERE code = ? AND used_by IS NULL"
          )
          .run(userId, nick, now, inviteCode);
        if (result.changes !== 1) {
          throw Object.assign(new Error("Инвайт-код уже использован"), { status: 409 });
        }
      }
      logActivity(userId, "register", "Аккаунт создан", now);
    });
  } catch (error) {
    if (error && error.status) return sendError(res, error.message, error.status);
    if (/UNIQUE/i.test(String(error && error.message))) {
      return sendError(res, "Ник или почта уже заняты", 409);
    }
    return sendError(res, "Не удалось создать аккаунт", 500);
  }

  const cookie = createSession(req, userId);
  return sendJson(
    res,
    { user: { id: userId, nick, email, createdAt: now, isOwner: isOwnerNick } },
    201,
    { "set-cookie": cookie }
  );
}

function handleLogin(req, res, body) {
  const email = text(body && body.email).toLowerCase();
  const password = typeof (body && body.password) === "string" ? body.password : "";
  if (!email || !password) return sendError(res, "Введите почту и пароль");

  const row = db
    .prepare("SELECT id, nick, nick_key, email, password_hash, created_at FROM users WHERE email = ?")
    .get(email);
  if (!row) return sendError(res, "Неверная почта или пароль", 401);

  return verifyPassword(password, row.password_hash).then((ok) => {
    if (!ok) return sendError(res, "Неверная почта или пароль", 401);
    const cookie = createSession(req, row.id);
    logActivity(row.id, "login", "Вход в аккаунт");
    return sendJson(
      res,
      { user: publicUser(row) },
      200,
      { "set-cookie": cookie }
    );
  });
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method.toUpperCase();

  if (pathname === "/api/auth/me") {
    if (method !== "GET") return sendError(res, "Метод не поддерживается", 405);
    const session = getSession(req);
    return sendJson(res, { user: session ? session.user : null });
  }

  if (pathname === "/api/auth/logout") {
    if (method !== "POST") return sendError(res, "Метод не поддерживается", 405);
    const token = parseCookies(req)[SESSION_COOKIE];
    if (token) {
      const session = getSession(req);
      if (session) logActivity(session.user.id, "logout", "Выход из аккаунта");
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256Hex(token));
    }
    return sendJson(res, { ok: true }, 200, { "set-cookie": sessionCookie(req, "", 0) });
  }

  if (pathname === "/api/auth/register" || pathname === "/api/auth/login") {
    if (method !== "POST") return sendError(res, "Метод не поддерживается", 405);
    if (!checkOrigin(req)) return sendError(res, "Запрос с чужого сайта отклонён", 403);
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      return sendError(res, error.message || "Некорректный запрос", error.status || 400);
    }
    if (!body || typeof body !== "object") return sendError(res, "Некорректный запрос");
    if (pathname === "/api/auth/register") return handleRegister(req, res, body);
    return handleLogin(req, res, body);
  }

  if (pathname === "/api/account" || pathname === "/api/account/password") {
    if (method !== "GET" && !checkOrigin(req)) {
      return sendError(res, "Запрос с чужого сайта отклонён", 403);
    }
    const session = getSession(req);
    if (!session) return sendError(res, "Требуется вход", 401);
    const user = session.user;

    if (pathname === "/api/account") {
      if (method === "GET") {
        const orders = db
          .prepare(
            "SELECT id, product_id, product_name, qty, amount, status, created_at " +
              "FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50"
          )
          .all(user.id);
        const activity = db
          .prepare(
            "SELECT id, type, text, created_at FROM activity WHERE user_id = ? " +
              "ORDER BY created_at DESC, id DESC LIMIT 20"
          )
          .all(user.id);
        return sendJson(res, { user, orders, activity });
      }

      if (method === "PATCH") {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, error.message || "Некорректный запрос", error.status || 400);
        }
        const nick = text(body && body.nick);
        if (!validNick(nick)) return sendError(res, "Ник: 2–24 символа, буквы, цифры, _ . -");
        const newKey = nick.toLowerCase();
        if (user.isOwner && newKey !== "owner") {
          return sendError(res, "Ник owner изменить нельзя", 400);
        }
        if (!user.isOwner && newKey === "owner") {
          return sendError(res, "Этот ник уже занят", 409);
        }
        const dup = db.prepare("SELECT id FROM users WHERE nick_key = ? AND id != ?").get(newKey, user.id);
        if (dup) return sendError(res, "Этот ник уже занят", 409);
        db.prepare("UPDATE users SET nick = ?, nick_key = ? WHERE id = ?").run(nick, newKey, user.id);
        logActivity(user.id, "profile", "Ник изменён на " + nick);
        return sendJson(res, { user: { ...user, nick, isOwner: newKey === "owner" } });
      }

      return sendError(res, "Метод не поддерживается", 405);
    }

    if (method !== "POST") return sendError(res, "Метод не поддерживается", 405);
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      return sendError(res, error.message || "Некорректный запрос", error.status || 400);
    }
    const currentPassword = typeof (body && body.currentPassword) === "string" ? body.currentPassword : "";
    const newPassword = typeof (body && body.newPassword) === "string" ? body.newPassword : "";
    if (!currentPassword || !newPassword) return sendError(res, "Заполните все поля");
    if (!validPassword(newPassword)) return sendError(res, "Новый пароль: от 6 до 128 символов");

    const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(user.id);
    if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
      return sendError(res, "Текущий пароль неверный", 400);
    }
    const passwordHash = await hashPassword(newPassword);
    tx(() => {
      db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, user.id);
      db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(user.id, session.tokenHash);
      logActivity(user.id, "password", "Пароль изменён");
    });
    return sendJson(res, { ok: true });
  }

  if (pathname === "/api/orders") {
    if (method !== "POST") return sendError(res, "Метод не поддерживается", 405);
    if (!checkOrigin(req)) return sendError(res, "Запрос с чужого сайта отклонён", 403);
    const session = getSession(req);
    if (!session) return sendError(res, "Требуется вход", 401);
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      return sendError(res, error.message || "Некорректный запрос", error.status || 400);
    }
    const productId = text(body && body.productId);
    const product = PRODUCTS[productId];
    if (!product) return sendError(res, "Товар не найден", 404);
    let qty = Number(body && body.qty);
    if (!Number.isInteger(qty)) qty = Math.floor(qty);
    if (!Number.isFinite(qty) || qty < 1 || qty > 10) return sendError(res, "Количество: от 1 до 10");

    const id = "ord_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    const now = Date.now();
    const amount = product.price * qty;
    tx(() => {
      db.prepare(
        "INSERT INTO orders (id, user_id, product_id, product_name, qty, amount, status, created_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(id, session.user.id, product.id, product.name, qty, amount, "pending", now);
      logActivity(
        session.user.id,
        "order",
        "Оформлена заявка " + id.slice(0, 10) + " на " + product.name + " (" + qty + " шт.)",
        now
      );
    });
    return sendJson(
      res,
      {
        order: {
          id,
          product_id: product.id,
          product_name: product.name,
          qty,
          amount,
          status: "pending",
          created_at: now,
        },
      },
      201
    );
  }

  if (pathname === "/api/admin/invites" || pathname.startsWith("/api/admin/invites/")) {
    if (method !== "GET" && !checkOrigin(req)) {
      return sendError(res, "Запрос с чужого сайта отклонён", 403);
    }
    const session = getSession(req);
    if (!session) return sendError(res, "Требуется вход", 401);
    if (!session.user.isOwner) return sendError(res, "Доступ запрещён", 403);
    const owner = session.user;

    if (pathname === "/api/admin/invites") {
      if (method === "GET") {
        const invites = db
          .prepare(
            "SELECT code, created_at, used_at, used_by_nick FROM invites ORDER BY created_at DESC, code ASC"
          )
          .all()
          .map((row) => ({
            code: row.code,
            created_at: row.created_at,
            used_at: row.used_at || null,
            used_by_nick: row.used_by_nick || null,
          }));
        return sendJson(res, { invites });
      }

      if (method === "POST") {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendError(res, error.message || "Некорректный запрос", error.status || 400);
        }
        let count = Number(body && body.count);
        if (!Number.isInteger(count)) count = 1;
        if (count < 1 || count > 10) return sendError(res, "Количество: от 1 до 10");
        const now = Date.now();
        const created = [];
        tx(() => {
          for (let i = 0; i < count; i++) {
            let code = generateInviteCode();
            while (db.prepare("SELECT code FROM invites WHERE code = ?").get(code)) {
              code = generateInviteCode();
            }
            db.prepare("INSERT INTO invites (code, created_by, created_at) VALUES (?, ?, ?)").run(
              code,
              owner.id,
              now
            );
            created.push({ code, created_at: now, used_at: null, used_by_nick: null });
          }
        });
        return sendJson(res, { invites: created }, 201);
      }

      return sendError(res, "Метод не поддерживается", 405);
    }

    const code = decodeURIComponent(pathname.slice("/api/admin/invites/".length)).toUpperCase();
    if (!code) return sendError(res, "Не найдено", 404);
    if (method !== "DELETE") return sendError(res, "Метод не поддерживается", 405);
    const result = db.prepare("DELETE FROM invites WHERE code = ?").run(code);
    if (!result.changes) return sendError(res, "Код не найден", 404);
    return sendJson(res, { ok: true });
  }

  return sendError(res, "Не найдено", 404);
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

function serveStatic(req, res, pathname) {
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Method not allowed");
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Bad request");
  }
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Forbidden");
  }
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  if (!stat.isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  const ext = path.extname(filePath).toLowerCase();
  const isHtml = ext === ".html";
  res.writeHead(200, {
    "content-type": MIME_TYPES[ext] || "application/octet-stream",
    "content-length": stat.size,
    "cache-control": isHtml ? "no-cache" : "public, max-age=3600",
    "x-content-type-options": "nosniff",
  });
  if (method === "HEAD") return res.end();
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url || "/", getProto(req) + "://" + (getHost(req) || "localhost"));
  } catch {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Bad request");
  }

  if (url.pathname.startsWith("/api/")) {
    try {
      await handleApi(req, res, url);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Внутренняя ошибка сервера" }));
      }
    }
    return;
  }

  serveStatic(req, res, url.pathname);
});

server.listen(PORT, HOST, () => {
  console.log(`sabby.run listening on http://${HOST}:${PORT}`);
  console.log(`database: ${DB_PATH}`);
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
