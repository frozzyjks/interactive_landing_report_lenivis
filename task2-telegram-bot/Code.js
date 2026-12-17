/**
 * Задача №2: Telegram-бот, который сохраняет присланные email в Google Таблицу (лист «Задача 2»).
 *
 * Работает как Google Apps Script, привязанный к таблице (Extensions → Apps Script):
 *   Telegram --webhook--> doPost() --> лист «Задача 2»  (+ ответ пользователю через Bot API)
 *
 * Секреты (BOT_TOKEN, WEBHOOK_SECRET) хранятся в Script Properties, в коде их нет.
 */

const SHEET_NAME = 'Задача 2';
const SHEET_HEADERS = ['Дата и время', 'Email', 'Telegram', 'Chat ID'];
const EMAIL_COLUMN = 2;

/** Локальная часть начинается с буквы/цифры: так значение нельзя принять за формулу (+, -, =). */
const EMAIL_PATTERN = /[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}/g;
const MAX_EMAIL_LENGTH = 254;
const MAX_EMAILS_PER_MESSAGE = 20;
const LOCK_TIMEOUT_MS = 10000;
const DEDUP_TTL_SECONDS = 6 * 60 * 60;
const TELEGRAM_API = 'https://api.telegram.org';

const MESSAGES = {
  help:
    'Привет! Пришли мне любой email — я сохраню его в Google Таблицу.\n' +
    'Можно отправить сразу несколько адресов в одном сообщении.',
  noEmail: 'Не нашёл email в сообщении. Пришли адрес в формате name@example.com.',
  saved: (emails) => `Сохранил (${emails.length}):\n${emails.join('\n')}`,
  tooMany: (limit) => `Слишком много адресов в одном сообщении, сохраняю первые ${limit}.`,
  failed: 'Не удалось сохранить email. Попробуй ещё раз чуть позже.',
};

/* ───────────── Точки входа веб-приложения ───────────── */

/** Webhook Telegram. Всегда отвечает 200, иначе Telegram будет бесконечно повторять запрос. */
function doPost(e) {
  try {
    handleRequest_(e);
  } catch (error) {
    console.error(`doPost: ${describeError_(error)}`);
    notifyFailure_(e, error);
  }
  return ContentService.createTextOutput('ok');
}

function doGet() {
  return ContentService.createTextOutput('Telegram email bot is running');
}

/* ───────────── Обработка запроса ───────────── */

function handleRequest_(e) {
  const config = getConfig_();
  if (!e || !e.parameter || e.parameter.secret !== config.webhookSecret) {
    console.warn('Запрос отклонён: неверный secret');
    return;
  }

  const update = parseUpdate_(e);
  if (!update || isDuplicateUpdate_(update.update_id)) return;

  const message = update.message;
  if (!message || !message.chat) return;

  const chatId = message.chat.id;
  const text = typeof message.text === 'string' ? message.text.trim() : '';

  if (text === '' || /^\/(start|help)(@\w+)?$/i.test(text)) {
    sendMessage_(config.botToken, chatId, MESSAGES.help);
    return;
  }

  const found = extractEmails(text);
  if (found.length === 0) {
    sendMessage_(config.botToken, chatId, MESSAGES.noEmail);
    return;
  }

  const emails = found.slice(0, MAX_EMAILS_PER_MESSAGE);
  try {
    appendEmails_(emails, message);
  } catch (error) {
    console.error(`Не удалось записать в таблицу: ${describeError_(error)}`);
    sendMessage_(config.botToken, chatId, failureText_(error));
    return;
  }

  const reply = [MESSAGES.saved(emails)];
  if (found.length > emails.length) reply.push(MESSAGES.tooMany(MAX_EMAILS_PER_MESSAGE));
  sendMessage_(config.botToken, chatId, reply.join('\n\n'));
}

function parseUpdate_(e) {
  try {
    const update = JSON.parse(e.postData && e.postData.contents);
    return update && typeof update === 'object' ? update : null;
  } catch (error) {
    console.warn('Некорректный JSON в запросе');
    return null;
  }
}

function describeError_(error) {
  return error && error.stack ? error.stack : String(error);
}

/** Текст ошибки для пользователя; технические детали показываются только при Script Property DEBUG=1. */
function failureText_(error) {
  const details = readProperty_('DEBUG') === '1' && error && error.message ? `\n\n${error.message}` : '';
  return `${MESSAGES.failed}${details}`;
}

/** Если запрос прошёл проверку secret, но обработка упала, пользователь не остаётся без ответа. */
function notifyFailure_(e, error) {
  try {
    if (!e || !e.parameter || e.parameter.secret !== readProperty_('WEBHOOK_SECRET')) return;
    const update = parseUpdate_(e);
    const chatId = update && update.message && update.message.chat && update.message.chat.id;
    if (chatId) sendMessage_(readProperty_('BOT_TOKEN'), chatId, failureText_(error));
  } catch (innerError) {
    console.error(`notifyFailure_: ${describeError_(innerError)}`);
  }
}

/** Telegram повторяет доставку, если ответ был медленным: update_id защищает от дублей строк. */
function isDuplicateUpdate_(updateId) {
  if (updateId === undefined || updateId === null) return false;
  const cache = CacheService.getScriptCache();
  const key = `update_${updateId}`;
  if (cache.get(key)) return true;
  cache.put(key, '1', DEDUP_TTL_SECONDS);
  return false;
}

/* ───────────── Бизнес-логика ───────────── */

/**
 * Извлекает уникальные корректные email из текста.
 * Адрес приводится к нижнему регистру (на практике почтовые сервисы регистр не различают),
 * поэтому User@Mail.ru и user@mail.ru считаются одним адресом. Порядок появления сохраняется.
 * @param {string} text
 * @return {string[]}
 */
function extractEmails(text) {
  if (typeof text !== 'string') return [];
  const matches = text.match(EMAIL_PATTERN) || [];
  const unique = [];
  matches.forEach((raw) => {
    if (raw.length > MAX_EMAIL_LENGTH) return;
    const email = raw.toLowerCase();
    if (unique.indexOf(email) === -1) unique.push(email);
  });
  return unique;
}

/** «@username» или имя, если username не задан. */
function describeSender_(message) {
  const from = message.from || {};
  if (from.username) return `@${from.username}`;
  return [from.first_name, from.last_name].filter(Boolean).join(' ');
}

/** Строки для записи в таблицу. */
function buildRows(emails, message, now) {
  const sender = describeSender_(message);
  return emails.map((email) => [now, email, sender, String(message.chat.id)]);
}

/* ───────────── Google Sheets ───────────── */

function getSheet_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error('Скрипт не привязан к таблице. Создайте его из таблицы: Расширения → Apps Script.');
  }
  let sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(SHEET_NAME);
    sheet.appendRow(SHEET_HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, SHEET_HEADERS.length).setFontWeight('bold');
  }
  return sheet;
}

/** Блокировка не даёт двум одновременным запросам записать данные в одну и ту же строку. */
function appendEmails_(emails, message) {
  const lock = LockService.getScriptLock();
  lock.waitLock(LOCK_TIMEOUT_MS);
  try {
    const sheet = getSheet_();
    const rows = buildRows(emails, message, new Date());
    const startRow = sheet.getLastRow() + 1;
    // Текстовый формат колонки email: значение никогда не интерпретируется как формула/число.
    sheet.getRange(startRow, EMAIL_COLUMN, rows.length, 1).setNumberFormat('@');
    sheet.getRange(startRow, 1, rows.length, SHEET_HEADERS.length).setValues(rows);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

/* ───────────── Telegram Bot API ───────────── */

function sendMessage_(botToken, chatId, text) {
  const response = UrlFetchApp.fetch(`${TELEGRAM_API}/bot${botToken}/sendMessage`, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    muteHttpExceptions: true,
  });
  const code = response.getResponseCode();
  if (code !== 200) {
    // URL с токеном намеренно не логируется.
    console.error(`sendMessage: Telegram вернул ${code}: ${response.getContentText()}`);
  }
}

/* ───────────── Конфигурация и настройка (запускаются вручную) ───────────── */

function readProperty_(name) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  return value ? value.trim() : '';
}

function getConfig_() {
  const botToken = readProperty_('BOT_TOKEN');
  const webhookSecret = readProperty_('WEBHOOK_SECRET');
  if (!botToken || !webhookSecret) {
    throw new Error('Не заданы Script Properties BOT_TOKEN и WEBHOOK_SECRET');
  }
  return { botToken, webhookSecret };
}

/** Адрес опубликованного веб-приложения: https://script.google.com/.../exec (тестовый /dev не подходит). */
function isDeployedWebAppUrl(url) {
  return typeof url === 'string' && /^https:\/\/script\.google\.com\/(?:a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(url);
}

/**
 * Один раз после деплоя веб-приложения: регистрирует webhook в Telegram.
 * Адрес берётся из Script Property WEB_APP_URL (Deploy → Manage deployments → Web app URL, оканчивается на /exec).
 * Автоопределение через ScriptApp.getService().getUrl() не используется: из редактора оно возвращает
 * тестовый адрес /dev, который требует входа в Google (Telegram получает 401).
 */
function setWebhook() {
  const { botToken, webhookSecret } = getConfig_();
  const baseUrl = readProperty_('WEB_APP_URL');
  if (!isDeployedWebAppUrl(baseUrl)) {
    throw new Error(
      'Задайте Script Property WEB_APP_URL: адрес веб-приложения из Deploy → Manage deployments ' +
        '(вида https://script.google.com/macros/s/.../exec, не /dev).',
    );
  }

  const url = `${baseUrl}?secret=${encodeURIComponent(webhookSecret)}`;
  const response = UrlFetchApp.fetch(`${TELEGRAM_API}/bot${botToken}/setWebhook`, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ url, allowed_updates: ['message'], drop_pending_updates: true }),
    muteHttpExceptions: true,
  });
  console.log(`setWebhook: ${response.getResponseCode()} ${response.getContentText()}`);
}

/**
 * Самопроверка настройки: запустите из редактора до проверки бота.
 * Первый запуск запросит доступ к таблице; ошибки (нет привязки к таблице, неверный токен) выводятся в журнал.
 */
function checkSetup() {
  const { botToken } = getConfig_();

  const sheet = getSheet_();
  console.log(`Таблица: «${SpreadsheetApp.getActiveSpreadsheet().getName()}», лист «${sheet.getName()}» доступен`);

  const lock = LockService.getScriptLock();
  lock.waitLock(LOCK_TIMEOUT_MS);
  lock.releaseLock();
  CacheService.getScriptCache().put('check_setup', '1', 60);

  const response = UrlFetchApp.fetch(`${TELEGRAM_API}/bot${botToken}/getMe`, { muteHttpExceptions: true });
  if (response.getResponseCode() !== 200) {
    throw new Error(`Telegram отклонил BOT_TOKEN (код ${response.getResponseCode()}). Проверьте токен.`);
  }
  console.log('Telegram принял токен. Настройка в порядке.');
}

/** Диагностика: показывает, как Telegram видит webhook (ошибки доставки и т. п.). */
function getWebhookInfo() {
  const { botToken } = getConfig_();
  const response = UrlFetchApp.fetch(`${TELEGRAM_API}/bot${botToken}/getWebhookInfo`, { muteHttpExceptions: true });
  console.log(response.getContentText());
}

// Для локальных тестов в Node; в Google Apps Script `module` не определён.
if (typeof module !== 'undefined') {
  module.exports = {
    doPost,
    doGet,
    setWebhook,
    checkSetup,
    extractEmails,
    buildRows,
    isDeployedWebAppUrl,
    SHEET_NAME,
    SHEET_HEADERS,
    MESSAGES,
  };
}
