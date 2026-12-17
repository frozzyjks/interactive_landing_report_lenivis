import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../task2-telegram-bot/Code.js', import.meta.url), 'utf8');
const SECRET = 'test-secret';
const TOKEN = '123:ABC';

/** Загружает Apps Script-код в изолированный контекст с моками сервисов Google. */
function createEnvironment({ properties = { BOT_TOKEN: TOKEN, WEBHOOK_SECRET: SECRET }, telegramStatus = 200, failSheet = false, noSpreadsheet = false, failCache = false } = {}) {
  const sheetRows = [];
  const telegramCalls = [];
  const cache = new Map();
  const numberFormats = [];

  const sheet = {
    getName: () => 'Задача 2',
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
      getScriptCache: () => ({
        get: (key) => {
          if (failCache) throw new Error('cache unavailable');
          return cache.get(key) ?? null;
        },
        put: (key, value) => cache.set(key, value),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () =>
        noSpreadsheet ? null : { getName: () => 'Книга', getSheetByName: () => sheet, insertSheet: () => sheet },
      flush() {},
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        telegramCalls.push({ url, body: options.payload ? JSON.parse(options.payload) : null });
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

describe('setWebhook', () => {
  const EXEC_URL = 'https://script.google.com/macros/s/AKfycbTest_123-abc/exec';
  const withUrl = (WEB_APP_URL) =>
    createEnvironment({ properties: { BOT_TOKEN: TOKEN, WEBHOOK_SECRET: SECRET, WEB_APP_URL } });

  it('регистрирует webhook на /exec с секретом в адресе', () => {
    const env = withUrl(EXEC_URL);
    env.api.setWebhook();
    assert.equal(env.telegramCalls.length, 1);
    assert.ok(env.telegramCalls[0].url.endsWith(`/bot${TOKEN}/setWebhook`));
    assert.equal(env.telegramCalls[0].body.url, `${EXEC_URL}?secret=${SECRET}`);
    assert.deepEqual(Array.from(env.telegramCalls[0].body.allowed_updates), ['message']);
  });

  it('не принимает тестовый адрес /dev (он требует входа в Google и даёт 401)', () => {
    const env = withUrl('https://script.google.com/macros/s/AKfycbTest_123-abc/dev');
    assert.throws(() => env.api.setWebhook(), /WEB_APP_URL/);
    assert.equal(env.telegramCalls.length, 0);
  });

  it('требует задать WEB_APP_URL', () => {
    assert.throws(() => withUrl(undefined).api.setWebhook(), /WEB_APP_URL/);
  });

  it('проверяет формат адреса развёртывания', () => {
    const { api } = createEnvironment();
    assert.equal(api.isDeployedWebAppUrl(EXEC_URL), true);
    assert.equal(api.isDeployedWebAppUrl('https://script.google.com/a/macros/example.com/s/AKfy_1/exec'), true);
    for (const bad of ['', undefined, 'http://script.google.com/macros/s/A/exec', 'https://evil.com/macros/s/A/exec', `${EXEC_URL}?x=1`]) {
      assert.equal(api.isDeployedWebAppUrl(bad), false, String(bad));
    }
  });
});

describe('диагностика и сообщения об ошибках', () => {
  it('при неожиданной ошибке (не при записи) пользователь получает ответ', () => {
    const env = createEnvironment({ failCache: true });
    assert.equal(env.api.doPost(request(update('user@example.com'))).text, 'ok');
    assert.equal(env.telegramCalls.length, 1);
    assert.equal(env.telegramCalls[0].body.text, env.api.MESSAGES.failed);
  });

  it('не отвечает на запросы с неверным secret даже при ошибке', () => {
    const env = createEnvironment({ failCache: true });
    env.api.doPost(request(update('user@example.com'), 'wrong'));
    assert.equal(env.telegramCalls.length, 0);
  });

  it('при DEBUG=1 добавляет текст ошибки в ответ', () => {
    const env = createEnvironment({
      failSheet: true,
      properties: { BOT_TOKEN: TOKEN, WEBHOOK_SECRET: SECRET, DEBUG: '1' },
    });
    env.api.doPost(request(update('user@example.com')));
    assert.match(env.telegramCalls[0].body.text, /sheet unavailable/);
  });

  it('без DEBUG технические детали пользователю не показываются', () => {
    const env = createEnvironment({ failSheet: true });
    env.api.doPost(request(update('user@example.com')));
    assert.doesNotMatch(env.telegramCalls[0].body.text, /sheet unavailable/);
  });

  it('если скрипт не привязан к таблице, говорит об этом явно', () => {
    const env = createEnvironment({
      noSpreadsheet: true,
      properties: { BOT_TOKEN: TOKEN, WEBHOOK_SECRET: SECRET, DEBUG: '1' },
    });
    env.api.doPost(request(update('user@example.com')));
    assert.match(env.telegramCalls[0].body.text, /не привязан к таблице/);
    assert.throws(() => env.api.checkSetup(), /не привязан к таблице/);
  });

  it('checkSetup проходит при корректной настройке и ловит неверный токен', () => {
    assert.doesNotThrow(() => createEnvironment().api.checkSetup());
    assert.throws(() => createEnvironment({ telegramStatus: 401 }).api.checkSetup(), /BOT_TOKEN/);
    assert.throws(() => createEnvironment({ properties: {} }).api.checkSetup(), /BOT_TOKEN/);
  });
});
