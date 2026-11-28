// ==UserScript==
// @name         BiliNote 抖音 Cookie 导出（手动）
// @namespace    https://github.com/maxzhouhj/BiliNote
// @version      1.0.0
// @description  手动导出抖音页面可读取的 Cookie 为 BiliNote 单行 txt；HttpOnly 取决于 Tampermonkey；仅本地下载，不上传。
// @author       BiliNote
// @license      MIT
// @match        https://www.douyin.com/*
// @grant        GM_registerMenuCommand
// @grant        GM.cookie
// @grant        GM_cookie
// @noframes
// @run-at       document-idle
// ==/UserScript==

(function (factory) {
    'use strict';

    var api = factory();

    // 只在 Node 测试环境导出 CommonJS 接口；绝不把读取 API 挂到页面 window 上。
    if (typeof window === 'undefined' &&
        typeof module === 'object' && module !== null && module.exports) {
        module.exports = api;
    }

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        api.bootstrap();
    }
}(function () {
    'use strict';

    var DETAILS_URL = 'https://www.douyin.com/';
    var DEFAULT_DOMAIN = 'www.douyin.com';
    var MENU_LABEL = 'BiliNote：导出当前页面抖音 Cookie（.txt）';
    var COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
    var UNSAFE_PART_PATTERN = /[\u0000-\u001F\u007F;\u2028\u2029]/;

    function pad2(value) {
        return value < 10 ? '0' + value : String(value);
    }

    function formatLocalTimestamp(date) {
        return String(date.getFullYear()) +
            pad2(date.getMonth() + 1) +
            pad2(date.getDate()) + '_' +
            pad2(date.getHours()) +
            pad2(date.getMinutes()) +
            pad2(date.getSeconds());
    }

    function buildFilename(accountName, date) {
        var safeDate = date instanceof Date ? date : new Date();
        return formatLocalTimestamp(safeDate) + '_' + accountName + '_cookie.txt';
    }

    function sanitizeAccountName(rawName) {
        if (typeof rawName !== 'string') {
            return { ok: false, reason: 'empty', name: '' };
        }
        if (/[\r\n;\u2028\u2029]/.test(rawName)) {
            return { ok: false, reason: 'illegal-characters', name: '' };
        }

        var name = rawName.replace(/[<>:"/\\|?*\u0000-\u001F\u007F\u2028\u2029]/g, '_');
        name = name.replace(/^[\s\u3000]+/, '');
        name = name.replace(/[.\s\u3000]+$/, '');

        if (name === '' || !/\S/.test(name)) {
            return { ok: false, reason: 'empty', name: '' };
        }
        return { ok: true, reason: 'ok', name: name };
    }

    function isSafeCookieValue(value) {
        return typeof value === 'string' &&
            value !== '' &&
            value === value.trim() &&
            !UNSAFE_PART_PATTERN.test(value);
    }

    function buildCookieHeader(cookies) {
        if (!Array.isArray(cookies)) {
            return '';
        }
        var parts = [];
        for (var index = 0; index < cookies.length; index += 1) {
            var cookie = cookies[index];
            if (!cookie || typeof cookie !== 'object') {
                continue;
            }
            if (typeof cookie.name !== 'string' || !COOKIE_NAME_PATTERN.test(cookie.name)) {
                continue;
            }
            if (!isSafeCookieValue(cookie.value)) {
                continue;
            }
            parts.push(cookie.name + '=' + cookie.value);
        }
        return parts.join('; ');
    }

    function normalizeCookieDomain(domain, fallbackDomain) {
        var candidate = domain;
        if (typeof candidate !== 'string' || candidate.trim() === '') {
            candidate = fallbackDomain;
        }
        if (typeof candidate !== 'string') {
            return null;
        }
        var normalized = candidate.trim().toLowerCase();
        while (normalized.charAt(0) === '.') {
            normalized = normalized.slice(1);
        }
        if (normalized === 'douyin.com' || normalized === 'www.douyin.com') {
            return normalized;
        }
        return null;
    }

    function cookieExpirationSeconds(cookie) {
        var expiration = cookie.expirationDate;
        if (expiration instanceof Date) {
            return Math.floor(expiration.getTime() / 1000);
        }
        if (typeof expiration === 'number' && isFinite(expiration)) {
            return expiration;
        }
        expiration = cookie.expires;
        if (expiration instanceof Date) {
            return Math.floor(expiration.getTime() / 1000);
        }
        if (typeof expiration === 'number' && isFinite(expiration)) {
            return expiration;
        }
        return null;
    }

    function isCookieExpired(cookie, nowSeconds) {
        if (cookie.expired === true) {
            return true;
        }
        var expiration = cookieExpirationSeconds(cookie);
        if (expiration === null) {
            return false;
        }
        return expiration <= nowSeconds;
    }

    function normalizeCookies(rawCookies, options) {
        var settings = options || {};
        var nowSeconds = typeof settings.now === 'number' && isFinite(settings.now)
            ? settings.now
            : Math.floor(Date.now() / 1000);
        var stats = {
            total: 0,
            kept: 0,
            invalidName: 0,
            invalidValue: 0,
            emptyValue: 0,
            expired: 0,
            domain: 0,
            duplicate: 0,
            httpOnly: 0
        };
        var input = Array.isArray(rawCookies) ? rawCookies : [];
        stats.total = input.length;

        var candidates = [];
        for (var index = 0; index < input.length; index += 1) {
            var cookie = input[index];
            if (!cookie || typeof cookie !== 'object') {
                continue;
            }
            if (typeof cookie.name !== 'string' || !COOKIE_NAME_PATTERN.test(cookie.name)) {
                stats.invalidName += 1;
                continue;
            }
            if (typeof cookie.value !== 'string') {
                stats.invalidValue += 1;
                continue;
            }
            if (cookie.value === '') {
                stats.emptyValue += 1;
                continue;
            }
            if (!isSafeCookieValue(cookie.value)) {
                stats.invalidValue += 1;
                continue;
            }
            var domain = normalizeCookieDomain(cookie.domain, settings.defaultDomain);
            if (domain === null) {
                stats.domain += 1;
                continue;
            }
            if (isCookieExpired(cookie, nowSeconds)) {
                stats.expired += 1;
                continue;
            }
            candidates.push({
                name: cookie.name,
                value: cookie.value,
                domain: domain,
                path: typeof cookie.path === 'string' && cookie.path !== '' ? cookie.path : '/',
                httpOnly: cookie.httpOnly === true,
                secure: cookie.secure === true,
                source: settings.source || cookie.source || 'unknown'
            });
        }

        var byName = new Map();
        for (var candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
            var candidate = candidates[candidateIndex];
            var existing = byName.get(candidate.name);
            if (!existing) {
                byName.set(candidate.name, candidate);
                continue;
            }
            stats.duplicate += 1;
            if (candidate.path.length > existing.path.length) {
                byName.set(candidate.name, candidate);
            }
        }

        var normalized = Array.from(byName.values()).sort(function (left, right) {
            if (left.name < right.name) {
                return -1;
            }
            if (left.name > right.name) {
                return 1;
            }
            return 0;
        });
        stats.kept = normalized.length;
        stats.httpOnly = normalized.filter(function (item) {
            return item.httpOnly === true;
        }).length;

        return { cookies: normalized, stats: stats };
    }

    function cookieRequestDetails() {
        return { url: DETAILS_URL, partitionKey: {} };
    }

    function coerceCookieList(value) {
        return Array.isArray(value) ? value : [];
    }

    function readWithGmCookie(listFn) {
        return Promise.resolve()
            .then(function () {
                return listFn(cookieRequestDetails());
            })
            .then(coerceCookieList);
    }

    function readWithLegacyGmCookie(listFn) {
        return new Promise(function (resolve, reject) {
            var settled = false;
            var timer = setTimeout(function () {
                finish(null, new Error('GM_cookie.list 超时'));
            }, 8000);

            function finish(cookies, error) {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                if (error) {
                    reject(new Error('GM_cookie.list 读取失败'));
                } else {
                    resolve(coerceCookieList(cookies));
                }
            }
            var maybePromise;
            try {
                maybePromise = listFn(cookieRequestDetails(), finish);
            } catch (error) {
                finish(null, error);
                return;
            }
            if (maybePromise && typeof maybePromise.then === 'function') {
                maybePromise.then(function (cookies) {
                    finish(cookies, null);
                }, function (error) {
                    finish(null, error);
                });
            }
        });
    }

    function readDocumentCookieValue() {
        if (typeof document === 'undefined' || !document) {
            return '';
        }
        var rawValue = document.cookie;
        return typeof rawValue === 'string' ? rawValue : '';
    }

    function parseDocumentCookie(rawValue) {
        if (typeof rawValue !== 'string' || rawValue.trim() === '') {
            return [];
        }
        return rawValue.split(';').map(function (segment) {
            var cleaned = segment.replace(/^[\s\u3000]+/, '').replace(/[\s\u3000]+$/, '');
            if (cleaned === '') {
                return null;
            }
            var separatorIndex = cleaned.indexOf('=');
            if (separatorIndex <= 0) {
                return null;
            }
            return {
                name: cleaned.slice(0, separatorIndex).trim(),
                value: cleaned.slice(separatorIndex + 1).trim(),
                domain: DEFAULT_DOMAIN,
                path: '/',
                httpOnly: false,
                source: 'document.cookie'
            };
        }).filter(function (item) {
            return item !== null;
        });
    }

    async function readCookies(overrides) {
        var deps = mergeDeps(overrides);
        var attempts = [];

        if (typeof deps.gmCookieList === 'function') {
            try {
                var preferred = await readWithGmCookie(deps.gmCookieList);
                attempts.push({ api: 'GM.cookie', ok: true, count: preferred.length });
                return { source: 'GM.cookie', cookies: preferred, attempts: attempts };
            } catch (error) {
                attempts.push({ api: 'GM.cookie', ok: false });
            }
        } else {
            attempts.push({ api: 'GM.cookie', ok: false, unavailable: true });
        }

        if (typeof deps.gmCookieListLegacy === 'function') {
            try {
                var legacy = await readWithLegacyGmCookie(deps.gmCookieListLegacy);
                attempts.push({ api: 'GM_cookie', ok: true, count: legacy.length });
                return { source: 'GM_cookie', cookies: legacy, attempts: attempts };
            } catch (error) {
                attempts.push({ api: 'GM_cookie', ok: false });
            }
        } else {
            attempts.push({ api: 'GM_cookie', ok: false, unavailable: true });
        }

        var rawDocumentCookie = typeof deps.documentCookie === 'string'
            ? deps.documentCookie
            : readDocumentCookieValue();
        var fallbackCookies = parseDocumentCookie(rawDocumentCookie);
        attempts.push({ api: 'document.cookie', ok: true, count: fallbackCookies.length });
        return { source: 'document.cookie', cookies: fallbackCookies, attempts: attempts };
    }

    function buildGmConfirmMessage(count, httpOnlyCount, filename) {
        var httpOnlyLine = httpOnlyCount > 0
            ? '本次已读取到 HttpOnly 条目 ' + httpOnlyCount + ' 条（仅显示数量，作为当前环境可见的正向证据）。'
            : '本次未返回 HttpOnly 条目；不能据此反推账号没有 HttpOnly Cookie。';
        return [
            '准备导出 ' + count + ' 条抖音 Cookie（来源：GM.cookie / GM_cookie）。',
            '文件名：' + filename,
            httpOnlyLine,
            '',
            '注意：HttpOnly 是否可见取决于 Tampermonkey 版本与设置；官方文档仍将 HttpOnly 支持标记为 BETA。',
            '导出结果不保证包含完整登录态，可能缺少登录所需字段，也可能无法通过登录鉴权。',
            '文件只在本机下载，不会上传。',
            '',
            '是否继续下载？'
        ].join('\n');
    }

    function buildDocumentConfirmMessage(count, filename) {
        return [
            'GM.cookie / GM_cookie 不可用或读取失败，只能退化为 document.cookie。',
            '仅非 HttpOnly 的 Cookie 可见，不是完整登录态，绝不等于完整登录态，可能无法通过登录鉴权。',
            '准备导出 ' + count + ' 条，文件名：' + filename,
            '文件只在本机下载，不会上传。',
            '',
            '是否仍要下载？'
        ].join('\n');
    }

    function downloadTextFile(payload, documentRef) {
        var doc = documentRef || (typeof document !== 'undefined' ? document : null);
        if (!doc) {
            throw new Error('缺少 document 环境');
        }
        if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
            throw new Error('当前环境不支持 Blob 下载');
        }
        var blob = new Blob([payload.content], {
            type: payload.mimeType || 'text/plain;charset=utf-8'
        });
        var objectUrl = URL.createObjectURL(blob);
        var anchor = doc.createElement('a');
        anchor.href = objectUrl;
        anchor.download = payload.filename;
        anchor.rel = 'noopener';
        anchor.style.display = 'none';
        var container = doc.body || doc.documentElement;
        container.appendChild(anchor);
        anchor.click();
        if (anchor.parentNode) {
            anchor.parentNode.removeChild(anchor);
        }
        setTimeout(function () {
            URL.revokeObjectURL(objectUrl);
        }, 1000);
    }

    function getBrowserDeps() {
        var win = typeof window !== 'undefined' ? window : null;
        var doc = typeof document !== 'undefined' ? document : null;
        var deps = {
            prompt: null,
            confirm: null,
            alert: null,
            now: null,
            download: null,
            gmCookieList: null,
            gmCookieListLegacy: null,
            documentCookie: null,
            registerCommand: null
        };

        if (win) {
            if (typeof win.prompt === 'function') {
                deps.prompt = function (message, defaultValue) {
                    return win.prompt(message, defaultValue);
                };
            }
            if (typeof win.confirm === 'function') {
                deps.confirm = function (message) {
                    return win.confirm(message);
                };
            }
            if (typeof win.alert === 'function') {
                deps.alert = function (message) {
                    win.alert(message);
                };
            }
            deps.now = function () {
                return new Date();
            };
            if (doc) {
                deps.download = function (payload) {
                    downloadTextFile(payload, doc);
                };
            }
        }

        if (typeof GM !== 'undefined' && GM && GM.cookie && typeof GM.cookie.list === 'function') {
            deps.gmCookieList = function (details) {
                return GM.cookie.list(details);
            };
        }
        if (typeof GM_cookie !== 'undefined' && GM_cookie && typeof GM_cookie.list === 'function') {
            deps.gmCookieListLegacy = function (details, callback) {
                return GM_cookie.list(details, callback);
            };
        }
        if (typeof GM_registerMenuCommand === 'function') {
            deps.registerCommand = function (label, handler) {
                return GM_registerMenuCommand(label, handler);
            };
        }
        return deps;
    }

    function mergeDeps(overrides) {
        var deps = getBrowserDeps();
        if (!overrides) {
            return deps;
        }
        Object.keys(overrides).forEach(function (key) {
            if (typeof overrides[key] !== 'undefined') {
                deps[key] = overrides[key];
            }
        });
        return deps;
    }

    async function runExportFlow(overrides) {
        var deps = mergeDeps(overrides);
        var alertFn = typeof deps.alert === 'function' ? deps.alert : function () {};
        var promptFn = typeof deps.prompt === 'function' ? deps.prompt : function () { return null; };
        var confirmFn = typeof deps.confirm === 'function' ? deps.confirm : function () { return false; };
        var nowFn = typeof deps.now === 'function' ? deps.now : function () { return new Date(); };
        var downloadFn = typeof deps.download === 'function' ? deps.download : null;

        var rawName;
        try {
            rawName = promptFn('BiliNote 抖音 Cookie 导出\n请输入账号名（仅用于本次文件名，不会上传）。留空或取消将中止：', '');
        } catch (error) {
            rawName = null;
        }
        if (rawName === null || typeof rawName === 'undefined') {
            alertFn('已取消：未输入账号名，未读取 Cookie，未下载文件。');
            return { status: 'cancelled', stage: 'account-name' };
        }

        var account = sanitizeAccountName(rawName);
        if (!account.ok) {
            if (account.reason === 'illegal-characters') {
                alertFn('账号名包含换行或分号，为防止注入已中止；未读取 Cookie，未下载文件。');
            } else {
                alertFn('账号名为空或清洗后为空，已中止；未读取 Cookie，未下载文件。');
            }
            return { status: 'cancelled', stage: 'account-name', reason: account.reason };
        }

        var nowDate = nowFn();
        if (!(nowDate instanceof Date) || !isFinite(nowDate.getTime())) {
            nowDate = new Date();
        }
        var nowSeconds = Math.floor(nowDate.getTime() / 1000);
        var filename = buildFilename(account.name, nowDate);

        var readResult;
        try {
            readResult = typeof deps.readCookies === 'function'
                ? await deps.readCookies()
                : await readCookies(deps);
        } catch (error) {
            alertFn('读取 Cookie 时发生异常，已停止，未下载文件。');
            return { status: 'error', stage: 'read' };
        }
        if (!readResult || !Array.isArray(readResult.cookies)) {
            alertFn('读取 Cookie 结果异常，已停止，未下载文件。');
            return { status: 'error', stage: 'read' };
        }

        var normalized = normalizeCookies(readResult.cookies, {
            now: nowSeconds,
            source: readResult.source,
            defaultDomain: DEFAULT_DOMAIN
        });

        if (normalized.cookies.length === 0) {
            var droppedCount = normalized.stats.total - normalized.stats.kept;
            alertFn('未找到可导出的抖音 Cookie（读取 ' + normalized.stats.total + ' 条，过滤 ' + droppedCount + ' 条），已停止，未下载文件。');
            return { status: 'empty', source: readResult.source, stats: normalized.stats };
        }

        var message = readResult.source === 'document.cookie'
            ? buildDocumentConfirmMessage(normalized.cookies.length, filename)
            : buildGmConfirmMessage(normalized.cookies.length, normalized.stats.httpOnly, filename);

        var accepted = false;
        try {
            accepted = confirmFn(message) === true;
        } catch (error) {
            accepted = false;
        }
        if (!accepted) {
            alertFn('已取消下载；未写入任何文件。');
            return {
                status: 'cancelled',
                stage: 'download-confirm',
                source: readResult.source,
                count: normalized.cookies.length
            };
        }

        var header = buildCookieHeader(normalized.cookies);
        if (header === '') {
            alertFn('没有可安全写入的 Cookie，已停止，未下载文件。');
            return { status: 'empty', source: readResult.source, stats: normalized.stats };
        }

        if (!downloadFn) {
            alertFn('当前环境不支持本地下载，已停止。');
            return { status: 'error', stage: 'download' };
        }

        try {
            downloadFn({ filename: filename, content: header, mimeType: 'text/plain;charset=utf-8' });
        } catch (error) {
            alertFn('下载失败，未写入文件。');
            return { status: 'error', stage: 'download' };
        }

        alertFn('已导出 ' + normalized.cookies.length + ' 条 Cookie 到本地文件：' + filename + '\n请妥善保管，不要上传或提交到仓库。');

        return {
            status: 'downloaded',
            source: readResult.source,
            filename: filename,
            count: normalized.cookies.length,
            httpOnlyCount: normalized.stats.httpOnly
        };
    }

    function registerMenu(overrides) {
        var deps = mergeDeps(overrides);
        var register = typeof deps.registerCommand === 'function' ? deps.registerCommand : null;
        if (!register) {
            return false;
        }
        var handler = function () {
            return runExportFlow(overrides).catch(function () {
                try {
                    if (typeof deps.alert === 'function') {
                        deps.alert('导出流程发生未预期错误，已停止。');
                    }
                } catch (error) {
                    // 提示本身失败时静默返回，避免泄露任何 Cookie 内容。
                }
            });
        };
        register(MENU_LABEL, handler);
        return true;
    }

    function bootstrap() {
        if (typeof window === 'undefined' || typeof document === 'undefined') {
            return false;
        }
        return registerMenu();
    }

    return {
        MENU_LABEL: MENU_LABEL,
        DETAILS_URL: DETAILS_URL,
        sanitizeAccountName: sanitizeAccountName,
        buildFilename: buildFilename,
        formatLocalTimestamp: formatLocalTimestamp,
        buildCookieHeader: buildCookieHeader,
        normalizeCookies: normalizeCookies,
        normalizeCookieDomain: normalizeCookieDomain,
        parseDocumentCookie: parseDocumentCookie,
        readCookies: readCookies,
        runExportFlow: runExportFlow,
        registerMenu: registerMenu,
        bootstrap: bootstrap,
        downloadTextFile: downloadTextFile,
        getBrowserDeps: getBrowserDeps
    };
}));
