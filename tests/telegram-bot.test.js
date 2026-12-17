import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../task2-telegram-bot/Code.js', import.meta.url), 'utf8');
const SECRET = 'test-secret';
const TOKEN = '123:ABC';

/** Загружает Apps Script-код в изолированный контекст с моками сервисов Google. */
function createEnvironment({ properties = { BOT_TOKEN: TOKEN, WEBHOOK_SECRET: SECRET }, telegramStatus = 200, failSheet = false } = {}) {
  const sheetRows = [];
  const telegramCalls = [];
  const cache = new Map();
  const numberFormats = [];

  const sheet = {
    getLastRow: () => sheetRows.length + 1, // + строка заголовков
    getRange: (row, column, rowCount) => ({
      setNumberFormat: (format) => numberFormats.push({ row, column, rowCount, format }),
      setValues: (values) => {
        if (failSheet) throw new Error('sheet unavailable');
        sheetRows.push(...values);
      },
      setFontWeight: () => {},
    }),
    appendRow: () => {},
    setFrozenRows: () => {},
  };

  const context = {
    console: { log() {}, warn() {}, error() {} },
    module: { exports: {} },
    ContentService: { createTextOutput: (text) => ({ text }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key) => properties[key] ?? null }) },
    CacheService: {
      getScriptCache: () => ({ get: (key) => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getSheetByName: () => sheet, insertSheet: () => sheet }),
      flush() {},
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        telegramCalls.push({ url, body: JSON.parse(options.payload) });
        return { getResponseCode: () => telegramStatus, getContentText: () => '{}' };
      },
    },
  };
  vm.runInNewContext(SOURCE, context);
  return { api: context.module.exports, sheetRows, telegramCalls, numberFormats };
}

/** Массивы из vm-контекста имеют другой прототип — копируем в массив текущего контекста. */
const plainArray = (value) => Array.from(value);

const update = (text, extra = {}) => ({
  update_id: Math.floor(Math.random() * 1e9),
  message: { chat: { id: 555 }, from: { username: 'alice', first_name: 'Alice' }, text, ...extra },
});

const request = (body, secret = SECRET) => ({
  parameter: { secret },
  postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) },
});

describe('extractEmails', () => {
  const { api } = createEnvironment();

  it('находит одиночный email', () => {
    assert.deepEqual(plainArray(api.extractEmails('user@example.com')), ['user@example.com']);
  });

  it('находит несколько email, убирает дубли и приводит к нижнему регистру', () => {
    assert.deepEqual(plainArray(api.extractEmails('a@Mail.ru, b.c+d@sub.example.org; A@mail.RU')), [
      'a@mail.ru',
      'b.c+d@sub.example.org',
    ]);
  });

  it('игнорирует мусор и некорректные адреса', () => {
    for (const text of ['hello', '@example.com', 'user@', 'user@localhost', 'a@b', '', '   ']) {
      assert.deepEqual(plainArray(api.extractEmails(text)), [], JSON.stringify(text));
    }
  });

  it('не пропускает значения, похожие на формулы', () => {
    assert.deepEqual(plainArray(api.extractEmails('=cmd@evil.com')), ['cmd@evil.com']);
    assert.deepEqual(plainArray(api.extractEmails('+1@evil.com')), ['1@evil.com']);
  });

  it('безопасно относится к нестроковым значениям', () => {
    assert.deepEqual(plainArray(api.extractEmails(undefined)), []);
    assert.deepEqual(plainArray(api.extractEmails(42)), []);
  });
});

describe('doPost', () => {
  let env;
  beforeEach(() => {
    env = createEnvironment();
  });

  it('сохраняет email в таблицу и отвечает пользователю', () => {
    const result = env.api.doPost(request(update('Мой адрес: user@example.com')));
    assert.equal(result.text, 'ok');
    assert.equal(env.sheetRows.length, 1);
    const [date, email, sender, chatId] = env.sheetRows[0];
    assert.equal(Object.prototype.toString.call(date), '[object Date]');
    assert.equal(email, 'user@example.com');
    assert.equal(sender, '@alice');
    assert.equal(chatId, '555');
    assert.equal(env.telegramCalls.length, 1);
    assert.match(env.telegramCalls[0].body.text, /Сохранил \(1\)/);
    assert.equal(env.telegramCalls[0].body.chat_id, 555);
    assert.ok(env.telegramCalls[0].url.endsWith(`/bot${TOKEN}/sendMessage`));
  });

  it('помечает колонку email как текстовую', () => {
    env.api.doPost(request(update('user@example.com')));
    assert.equal(env.numberFormats[0].format, '@');
    assert.equal(env.numberFormats[0].column, 2);
  });

  it('записывает каждый адрес отдельной строкой', () => {
    env.api.doPost(request(update('a@x.com b@y.com')));
    assert.deepEqual(env.sheetRows.map((row) => row[1]), ['a@x.com', 'b@y.com']);
  });

  it('ограничивает число адресов в одном сообщении', () => {
    const text = Array.from({ length: 25 }, (_, i) => `u${i}@example.com`).join(' ');
    env.api.doPost(request(update(text)));
    assert.equal(env.sheetRows.length, 20);
    assert.match(env.telegramCalls[0].body.text, /Слишком много/);
  });

  it('на текст без email отвечает подсказкой и ничего не пишет', () => {
    env.api.doPost(request(update('привет')));
    assert.equal(env.sheetRows.length, 0);
    assert.equal(env.telegramCalls[0].body.text, env.api.MESSAGES.noEmail);
  });

  it('на /start присылает инструкцию', () => {
    env.api.doPost(request(update('/start')));
    assert.equal(env.sheetRows.length, 0);
    assert.equal(env.telegramCalls[0].body.text, env.api.MESSAGES.help);
  });

  it('использует имя, если у пользователя нет username', () => {
    const body = update('u@x.com');
    body.message.from = { first_name: 'Bob', last_name: 'Smith' };
    env.api.doPost(request(body));
    assert.equal(env.sheetRows[0][2], 'Bob Smith');
  });

  it('отклоняет запрос с неверным secret', () => {
    env.api.doPost(request(update('user@example.com'), 'wrong'));
    assert.equal(env.sheetRows.length, 0);
    assert.equal(env.telegramCalls.length, 0);
  });

  it('игнорирует повторную доставку того же update_id', () => {
    const body = update('user@example.com');
    env.api.doPost(request(body));
    env.api.doPost(request(body));
    assert.equal(env.sheetRows.length, 1);
    assert.equal(env.telegramCalls.length, 1);
  });

  it('не падает на некорректном JSON и пустых обновлениях', () => {
    assert.equal(env.api.doPost(request('{not json')).text, 'ok');
    assert.equal(env.api.doPost(request({ update_id: 1 })).text, 'ok');
    assert.equal(env.api.doPost({}).text, 'ok');
    assert.equal(env.sheetRows.length, 0);
  });

  it('сообщает пользователю об ошибке записи в таблицу', () => {
    const failing = createEnvironment({ failSheet: true });
    assert.equal(failing.api.doPost(request(update('user@example.com'))).text, 'ok');
    assert.equal(failing.telegramCalls[0].body.text, failing.api.MESSAGES.failed);
  });

  it('отвечает ok, даже если Telegram API недоступен', () => {
    const broken = createEnvironment({ telegramStatus: 500 });
    assert.equal(broken.api.doPost(request(update('user@example.com'))).text, 'ok');
    assert.equal(broken.sheetRows.length, 1);
  });

  it('не падает без настроенных секретов', () => {
    const unconfigured = createEnvironment({ properties: {} });
    assert.equal(unconfigured.api.doPost(request(update('user@example.com'))).text, 'ok');
    assert.equal(unconfigured.sheetRows.length, 0);
  });
});
