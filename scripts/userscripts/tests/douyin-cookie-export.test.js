'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const userscript = require('../douyin-cookie-export.user.js');

const SOURCE_PATH = path.join(__dirname, '..', 'douyin-cookie-export.user.js');
const SOURCE = fs.readFileSync(SOURCE_PATH, 'utf8');
const FIXED_DATE = new Date(2026, 10, 3, 4, 5, 6);
const FIXED_FILENAME = '20261103_040506_测试账号_cookie.txt';

function createHarness(options = {}) {
    const state = {
        prompts: [],
        confirms: [],
        alerts: [],
        downloads: [],
        gmDetails: null,
        legacyDetails: null,
        readCalls: 0
    };

    const deps = {
        prompt: (message, defaultValue) => {
            state.prompts.push({ message, defaultValue });
            return Object.prototype.hasOwnProperty.call(options, 'accountName')
                ? options.accountName
                : '测试账号';
        },
        confirm: (message) => {
            state.confirms.push(message);
            return Object.prototype.hasOwnProperty.call(options, 'confirmResult')
                ? options.confirmResult
                : true;
        },
        alert: (message) => {
            state.alerts.push(message);
        },
        now: () => FIXED_DATE,
        download: (payload) => {
            state.downloads.push(payload);
        },
        documentCookie: options.documentCookie || ''
    };

    if (options.readCookies) {
        deps.readCookies = async () => {
            state.readCalls += 1;
            return options.readCookies();
        };
    }
    if (options.gmCookieList) {
        deps.gmCookieList = (details) => {
            state.gmDetails = details;
            return options.gmCookieList(details);
        };
    }
    if (options.gmCookieListLegacy) {
        deps.gmCookieListLegacy = (details, callback) => {
            state.legacyDetails = details;
            return options.gmCookieListLegacy(details, callback);
        };
    }

    return { state, deps };
}

function fakeCookie(overrides) {
    return Object.assign({
        name: 'fake_cookie',
        value: 'fake_value',
        domain: '.douyin.com',
        path: '/'
    }, overrides);
}

test('固定本地日期生成要求的文件名', () => {
    assert.equal(userscript.formatLocalTimestamp(FIXED_DATE), '20261103_040506');
    assert.equal(userscript.buildFilename('测试账号', FIXED_DATE), FIXED_FILENAME);
});

test('账号名清洗：非法字符替换、去首尾空白与尾随点', () => {
    assert.deepEqual(userscript.sanitizeAccountName('测试账号'), {
        ok: true,
        reason: 'ok',
        name: '测试账号'
    });

    const cleaned = userscript.sanitizeAccountName('  a<b>c:d"e/f\\g|h?i*j...  ');
    assert.equal(cleaned.ok, true);
    assert.equal(cleaned.name, 'a_b_c_d_e_f_g_h_i_j');

    const control = userscript.sanitizeAccountName('a\tb');
    assert.equal(control.ok, true);
    assert.equal(control.name, 'a_b');

    assert.equal(userscript.sanitizeAccountName('  . .  ').ok, false);
});

test('账号名为空或清洗后为空时取消，不读 Cookie、不下载', async () => {
    for (const accountName of ['', '   ', '...', ' . ']) {
        let readCount = 0;
        const { state, deps } = createHarness({
            accountName,
            readCookies: async () => {
                readCount += 1;
                return { source: 'document.cookie', cookies: [] };
            }
        });
        const result = await userscript.runExportFlow(deps);
        assert.equal(result.status, 'cancelled');
        assert.equal(result.stage, 'account-name');
        assert.equal(readCount, 0);
        assert.equal(state.downloads.length, 0);
        assert.match(state.alerts.join('\n'), /账号名为空/);
    }
});

test('账号名含 CR/LF/分号时明确拒绝并中止', async () => {
    for (const accountName of ['a\nb', 'a\rb', 'a;b', 'a\u2028b']) {
        let readCount = 0;
        const { state, deps } = createHarness({
            accountName,
            readCookies: async () => {
                readCount += 1;
                return { source: 'document.cookie', cookies: [] };
            }
        });
        const result = await userscript.runExportFlow(deps);
        assert.equal(result.status, 'cancelled');
        assert.equal(result.reason, 'illegal-characters');
        assert.equal(readCount, 0);
        assert.equal(state.downloads.length, 0);
        assert.match(state.alerts.join('\n'), /换行或分号/);
    }
});

test('prompt 取消（null）后不读取 Cookie、不下载，且 prompt 初值为空', async () => {
    let readCount = 0;
    const { state, deps } = createHarness({
        accountName: null,
        readCookies: async () => {
            readCount += 1;
            return { source: 'document.cookie', cookies: [] };
        }
    });
    const result = await userscript.runExportFlow(deps);
    assert.equal(result.status, 'cancelled');
    assert.equal(readCount, 0);
    assert.equal(state.downloads.length, 0);
    assert.equal(state.prompts.length, 1);
    assert.equal(state.prompts[0].defaultValue, '');
    assert.match(state.alerts.join('\n'), /已取消/);
});

test('document.cookie 退化路径给出不完整登录态提示，取消则不下载', async () => {
    const { state, deps } = createHarness({
        accountName: '测试账号',
        confirmResult: false,
        documentCookie: 'fake_session=abc123',
        gmCookieList: () => Promise.reject(new Error('GM.cookie unavailable')),
        gmCookieListLegacy: (details, callback) => callback([], new Error('GM_cookie unavailable'))
    });

    const result = await userscript.runExportFlow(deps);
    assert.equal(result.status, 'cancelled');
    assert.equal(result.stage, 'download-confirm');
    assert.equal(state.downloads.length, 0);
    assert.equal(state.confirms.length, 1);
    assert.match(state.confirms[0], /仅非 HttpOnly/);
    assert.match(state.confirms[0], /不是完整登录态/);
    assert.match(state.confirms[0], /绝不等于完整登录态/);
    assert.match(state.alerts.join('\n'), /取消下载/);
});

test('document.cookie 退化路径接受后只下载假值，格式为严格单行', async () => {
    const { state, deps } = createHarness({
        accountName: '测试账号',
        confirmResult: true,
        documentCookie: 'fake_session=abc123; ttwid=fake_ttwid',
        gmCookieList: () => Promise.reject(new Error('GM.cookie unavailable')),
        gmCookieListLegacy: (details, callback) => callback([], new Error('GM_cookie unavailable'))
    });

    const result = await userscript.runExportFlow(deps);
    assert.equal(result.status, 'downloaded');
    assert.equal(result.source, 'document.cookie');
    assert.equal(state.downloads.length, 1);

    const payload = state.downloads[0];
    assert.equal(payload.filename, FIXED_FILENAME);
    assert.equal(payload.mimeType, 'text/plain;charset=utf-8');
    assert.equal(payload.content, 'fake_session=abc123; ttwid=fake_ttwid');
    assert.equal(/[\r\n]/.test(payload.content), false);
    assert.equal(payload.content.endsWith(' '), false);
    assert.notEqual(payload.content.charCodeAt(0), 0xFEFF);
    assert.equal(Buffer.from(payload.content, 'utf8')[0], 'f'.charCodeAt(0));
});

test('GM 路径优先于 document.cookie，httpOnly 条目按数量正向展示', async () => {
    const { state, deps } = createHarness({
        accountName: '测试账号',
        confirmResult: true,
        documentCookie: 'doc_only=should_not_appear',
        gmCookieList: async () => [
            fakeCookie({
                name: 'sessionid',
                value: 'fake_gm_session',
                domain: '.douyin.com',
                path: '/',
                httpOnly: true,
                expirationDate: 4102444800
            })
        ]
    });

    const result = await userscript.runExportFlow(deps);
    assert.equal(result.status, 'downloaded');
    assert.equal(result.source, 'GM.cookie');
    assert.equal(result.httpOnlyCount, 1);
    assert.deepEqual(state.gmDetails, {
        url: 'https://www.douyin.com/',
        partitionKey: {}
    });
    assert.equal(state.downloads[0].content, 'sessionid=fake_gm_session');
    assert.equal(state.downloads[0].content.includes('doc_only'), false);
    assert.match(state.confirms[0], /HttpOnly 条目 1 条/);
    assert.match(state.confirms[0], /BETA/);
    assert.match(state.confirms[0], /不保证包含完整登录态/);
});

test('GM 读取失败才退化到 GM_cookie 回调式', async () => {
    const { state, deps } = createHarness({
        accountName: '测试账号',
        confirmResult: true,
        documentCookie: 'doc_only=should_not_appear',
        gmCookieList: () => Promise.reject(new Error('GM.cookie denied')),
        gmCookieListLegacy: (details, callback) => callback([
            fakeCookie({ name: 'legacy_cookie', value: 'fake_legacy', domain: 'www.douyin.com' })
        ], null)
    });

    const result = await userscript.runExportFlow(deps);
    assert.equal(result.status, 'downloaded');
    assert.equal(result.source, 'GM_cookie');
    assert.equal(state.downloads[0].content, 'legacy_cookie=fake_legacy');
    assert.equal(state.confirms[0].includes('document.cookie'), false);
});

test('GM 返回空列表时不下载空文件', async () => {
    const { state, deps } = createHarness({
        accountName: '测试账号',
        confirmResult: true,
        gmCookieList: async () => []
    });

    const result = await userscript.runExportFlow(deps);
    assert.equal(result.status, 'empty');
    assert.equal(result.source, 'GM.cookie');
    assert.equal(state.downloads.length, 0);
    assert.match(state.alerts.join('\n'), /未找到可导出的抖音 Cookie/);
});

test('readCookies 的优先级与退化顺序', async () => {
    const preferred = await userscript.readCookies({
        gmCookieList: async () => [fakeCookie()],
        gmCookieListLegacy: () => {
            throw new Error('不应调用');
        },
        documentCookie: 'doc_only=1'
    });
    assert.equal(preferred.source, 'GM.cookie');

    const legacy = await userscript.readCookies({
        gmCookieList: () => Promise.reject(new Error('no')),
        gmCookieListLegacy: (details, callback) => callback([fakeCookie({ name: 'legacy' })], null),
        documentCookie: 'doc_only=1'
    });
    assert.equal(legacy.source, 'GM_cookie');
    assert.equal(legacy.cookies[0].name, 'legacy');

    const fallback = await userscript.readCookies({
        gmCookieList: () => Promise.reject(new Error('no')),
        gmCookieListLegacy: (details, callback) => callback([], new Error('no')),
        documentCookie: 'fake_session=abc123'
    });
    assert.equal(fallback.source, 'document.cookie');
    assert.equal(fallback.cookies[0].name, 'fake_session');
});

test('normalizeCookies 过滤域、过期、空值、注入与重复项并稳定排序', () => {
    const raw = [
        fakeCookie({ name: 'fake_session', value: 'abc123' }),
        fakeCookie({ name: 'ttwid', value: 'fake_ttwid', httpOnly: true }),
        fakeCookie({ name: 'dup', value: 'short', path: '/' }),
        fakeCookie({ name: 'dup', value: 'long', path: '/long/path' }),
        fakeCookie({ name: 'evil_crlf', value: 'a\r\nb' }),
        fakeCookie({ name: 'evil_semicolon', value: 'a;b' }),
        fakeCookie({ name: 'bad;name', value: 'x' }),
        fakeCookie({ name: 'empty_value', value: '' }),
        fakeCookie({ name: 'foreign', value: 'x', domain: '.example.com' }),
        fakeCookie({ name: 'expired', value: 'x', expirationDate: 1000 }),
        fakeCookie({ name: 'session_only', value: 'x' })
    ];

    const { cookies, stats } = userscript.normalizeCookies(raw, {
        now: 2000,
        source: 'GM.cookie',
        defaultDomain: 'www.douyin.com'
    });

    assert.deepEqual(cookies.map((cookie) => cookie.name), [
        'dup',
        'fake_session',
        'session_only',
        'ttwid'
    ]);
    assert.equal(cookies.find((cookie) => cookie.name === 'dup').value, 'long');
    assert.equal(stats.total, raw.length);
    assert.equal(stats.kept, 4);
    assert.equal(stats.httpOnly, 1);
    assert.ok(stats.invalidValue >= 2);
    assert.ok(stats.invalidName >= 1);
    assert.ok(stats.emptyValue >= 1);
    assert.ok(stats.domain >= 1);
    assert.ok(stats.expired >= 1);
    assert.ok(stats.duplicate >= 1);

    const header = userscript.buildCookieHeader(cookies);
    assert.equal(header, 'dup=long; fake_session=abc123; session_only=x; ttwid=fake_ttwid');
});

test('buildCookieHeader 对直接传入的注入条目做防御性过滤', () => {
    const header = userscript.buildCookieHeader([
        { name: 'ok', value: '1' },
        { name: 'bad_name;', value: '2' },
        { name: 'bad_value', value: 'x\ny' },
        { name: 'bad_value_2', value: 'x;y' },
        { name: 'leading_space', value: ' x' },
        { name: 'trailing_space', value: 'x ' },
        { name: 'line_separator', value: 'x\u2028y' },
        { name: '', value: '3' },
        { name: 'empty', value: '' },
        null
    ]);
    assert.equal(header, 'ok=1');
    assert.equal(/[\r\n]/.test(header), false);
    assert.equal(header.endsWith(' '), false);
});

test('域过滤只接受可发送到 douyin.com 的域', () => {
    assert.equal(userscript.normalizeCookieDomain('.douyin.com'), 'douyin.com');
    assert.equal(userscript.normalizeCookieDomain('www.douyin.com'), 'www.douyin.com');
    assert.equal(userscript.normalizeCookieDomain('DOUYIN.COM'), 'douyin.com');
    assert.equal(userscript.normalizeCookieDomain('live.douyin.com'), null);
    assert.equal(userscript.normalizeCookieDomain('evil-douyin.com'), null);
    assert.equal(userscript.normalizeCookieDomain('example.com'), null);
    assert.equal(userscript.normalizeCookieDomain('', 'www.douyin.com'), 'www.douyin.com');
});

test('downloadTextFile 使用 Blob、a[download] 并在点击后 revoke', () => {
    const created = [];
    const revoked = [];
    const clicked = [];
    const appended = [];
    const removed = [];

    const anchor = {
        href: '',
        download: '',
        rel: '',
        style: {},
        click: () => clicked.push(true),
        parentNode: null
    };
    const container = {
        appendChild: (node) => {
            appended.push(node);
            node.parentNode = container;
        },
        removeChild: (node) => {
            removed.push(node);
        }
    };
    const fakeDocument = {
        createElement: (tagName) => {
            assert.equal(tagName, 'a');
            return anchor;
        },
        body: container
    };

    const originalBlob = globalThis.Blob;
    const originalUrl = globalThis.URL;
    globalThis.Blob = class FakeBlob {
        constructor(parts, options) {
            this.parts = parts;
            this.options = options;
        }
    };
    globalThis.URL = {
        createObjectURL: (blob) => {
            created.push(blob);
            return 'blob:fake-url';
        },
        revokeObjectURL: (url) => {
            revoked.push(url);
        }
    };
    const originalSetTimeout = globalThis.setTimeout;
    let scheduled = null;
    globalThis.setTimeout = (fn) => {
        scheduled = fn;
        return 1;
    };

    try {
        userscript.downloadTextFile({
            filename: 'x.txt',
            content: 'a=1',
            mimeType: 'text/plain;charset=utf-8'
        }, fakeDocument);

        assert.equal(created.length, 1);
        assert.deepEqual(created[0].parts, ['a=1']);
        assert.equal(created[0].options.type, 'text/plain;charset=utf-8');
        assert.equal(anchor.href, 'blob:fake-url');
        assert.equal(anchor.download, 'x.txt');
        assert.equal(appended.length, 1);
        assert.equal(clicked.length, 1);
        assert.equal(removed.length, 1);
        assert.equal(typeof scheduled, 'function');

        scheduled();
        assert.deepEqual(revoked, ['blob:fake-url']);
    } finally {
        globalThis.Blob = originalBlob;
        globalThis.URL = originalUrl;
        globalThis.setTimeout = originalSetTimeout;
    }
});

test('registerMenu 只注册命令，点击前不读取 Cookie', async () => {
    let registered = null;
    let promptCalls = 0;
    const deps = {
        registerCommand: (label, handler) => {
            registered = { label, handler };
        },
        prompt: () => {
            promptCalls += 1;
            return null;
        },
        alert: () => {},
        confirm: () => false,
        download: () => {}
    };

    assert.equal(userscript.registerMenu(deps), true);
    assert.ok(registered);
    assert.match(registered.label, /BiliNote/);
    assert.equal(promptCalls, 0);

    await registered.handler();
    assert.equal(promptCalls, 1);
});

test('注册菜单阶段不读取 document.cookie，只有退化路径才读取', async () => {
    const previousWindow = globalThis.window;
    const previousDocument = globalThis.document;
    let cookieReads = 0;

    const fakeDocument = {
        createElement: () => ({ style: {} })
    };
    Object.defineProperty(fakeDocument, 'cookie', {
        configurable: true,
        get() {
            cookieReads += 1;
            return 'fake_session=abc123';
        }
    });
    globalThis.window = {
        prompt: () => null,
        confirm: () => false,
        alert: () => {}
    };
    globalThis.document = fakeDocument;

    try {
        const deps = userscript.getBrowserDeps();
        assert.equal(cookieReads, 0);
        assert.equal(deps.documentCookie, null);

        userscript.registerMenu({ registerCommand: () => {} });
        assert.equal(cookieReads, 0);

        const result = await userscript.readCookies({
            gmCookieList: () => Promise.reject(new Error('GM.cookie unavailable')),
            gmCookieListLegacy: null
        });
        assert.equal(result.source, 'document.cookie');
        assert.equal(cookieReads, 1);
    } finally {
        if (typeof previousWindow === 'undefined') {
            delete globalThis.window;
        } else {
            globalThis.window = previousWindow;
        }
        if (typeof previousDocument === 'undefined') {
            delete globalThis.document;
        } else {
            globalThis.document = previousDocument;
        }
    }
});

test('不向页面 window 暴露 Cookie 读取 API', () => {
    assert.doesNotMatch(SOURCE, /BiliNoteDouyinCookieExport/);
    assert.doesNotMatch(SOURCE, /\broot\./);
    assert.match(SOURCE, /typeof window === 'undefined'/);
});

test('浏览器加载只注册菜单，不暴露读取 API 且不读取 document.cookie', () => {
    let cookieReads = 0;
    let registered = null;
    const sandbox = {
        window: {
            prompt: () => null,
            confirm: () => false,
            alert: () => {}
        },
        document: {
            get cookie() {
                cookieReads += 1;
                return 'fake_session=abc123';
            }
        },
        GM_registerMenuCommand: (label, handler) => {
            registered = { label, handler };
        }
    };

    vm.runInNewContext(SOURCE, sandbox, { timeout: 1000 });

    assert.equal(cookieReads, 0);
    assert.equal(sandbox.BiliNoteDouyinCookieExport, undefined);
    assert.ok(registered);
    assert.match(registered.label, /BiliNote/);
});

test('静态元数据：单一 @match、无 @connect/@require/@include、无网络请求 API', () => {
    const matchLines = SOURCE.split(/\r?\n/).filter((line) => /^\s*\/\/\s*@match\b/.test(line));
    assert.equal(matchLines.length, 1);
    assert.match(matchLines[0], /^\s*\/\/\s*@match\s+https:\/\/www\.douyin\.com\/\*$/);

    assert.doesNotMatch(SOURCE, /@connect/);
    assert.doesNotMatch(SOURCE, /@require/);
    assert.doesNotMatch(SOURCE, /@include/);
    assert.doesNotMatch(SOURCE, /@downloadURL/);
    assert.doesNotMatch(SOURCE, /@updateURL/);

    assert.match(SOURCE, /@grant\s+GM_registerMenuCommand/);
    assert.match(SOURCE, /@grant\s+GM\.cookie/);
    assert.match(SOURCE, /@grant\s+GM_cookie/);

    assert.doesNotMatch(SOURCE, /\bfetch\s*\(/);
    assert.doesNotMatch(SOURCE, /\bXMLHttpRequest\b/);
    assert.doesNotMatch(SOURCE, /\bGM_xmlhttpRequest\b/);
    assert.doesNotMatch(SOURCE, /\$\.ajax\b/);
    assert.doesNotMatch(SOURCE, /navigator\.sendBeacon/);

    assert.match(SOURCE, /URL\.createObjectURL/);
    assert.match(SOURCE, /URL\.revokeObjectURL/);
    assert.match(SOURCE, /GM_registerMenuCommand/);
    assert.match(SOURCE, /window\.prompt|win\.prompt/);
});
