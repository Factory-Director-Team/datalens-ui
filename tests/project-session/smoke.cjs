// Run from the repository root after pnpm build. Set CHROME_BIN if Chromium is
// not installed by Playwright. Test keys live only in this process.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {generateKeyPairSync, randomBytes} = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const jwt = require('jsonwebtoken');
const {chromium} = require('playwright-core');

const {publicKey, privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
const dashId = 'abcdefghijklm';
const chartId = 'zzzzzzzzzzzzz';
const workbookId = 'bbbbbbbbbbbbb';
const userId = 'qqqqqqqqqqqqq';
const dashboard = {
    scope: 'dash',
    type: 'dash',
    entryId: dashId,
    workbookId,
    key: 'test/dashboard',
    revId: 'eeeeeeeeeeeee',
    permissions: {read: true, edit: false},
    links: {},
    data: {
        schemeVersion: 8,
        salt: 'test',
        counter: 4,
        settings: {dependentSelectors: true},
        tabs: [
            {
                id: 'tab',
                title: 'Tab',
                items: [
                    {
                        id: 'title',
                        namespace: 'default',
                        type: 'title',
                        data: {text: 'Private BI report', size: 'm', showInTOC: false},
                    },
                ],
                layout: [{i: 'title', x: 0, y: 0, w: 18, h: 4}],
                aliases: {},
                connections: [],
            },
        ],
    },
};

// Reuse the repository's synthetic indicator workbook without running any SQL.
const row = fs
    .readFileSync('tests/data/us-e2e-data.sql', 'utf8')
    .split('\n')
    .find(
        (line) =>
            line.startsWith('INSERT INTO public.revisions ') &&
            line.includes('2101667423580062722'),
    );
const {shared} = JSON.parse(row.split("VALUES ('")[1].split("', '")[0].replaceAll("''", "'"));
const data = JSON.parse(shared);
const [datasetId] = data.datasetsIds;
const chart = {
    scope: 'widget',
    type: 'metric_wizard_node',
    entryId: chartId,
    workbookId,
    key: 'test/widget',
    revId: 'eeeeeeeeeeeee',
    permissions: {read: true, edit: false},
    links: {dataset: datasetId},
    meta: {stype: 'metric_wizard_node'},
    data: {shared},
};
const fields = data.datasetsPartialFields[0].map((field, index) => ({
    ...field,
    data_type: index ? 'string' : 'integer',
    type: index ? 'DIMENSION' : 'MEASURE',
    aggregation: index ? 'none' : 'sum',
}));
const metricResult = {
    result_data: [{rows: [{data: ['42'], legend: [0]}]}],
    fields: [
        {
            ...fields[0],
            id: fields[0].guid,
            legend_item_id: 0,
            ref: {type: 'id', id: fields[0].guid},
            block_id: 0,
            role_spec: {role: 'measure'},
        },
    ],
    notifications: [],
    data_export_forbidden: true,
};
const dashContext = 'a'.repeat(32);
const chartContext = 'b'.repeat(32);
const editorContext = 'c'.repeat(32);
const viewerContext = 'd'.repeat(32);
const contexts = new Map([
    [dashContext, {id: 'hr', mode: 'embed', workbookId, entryIds: [dashId]}],
    [chartContext, {id: 'hr', mode: 'embed', workbookId, entryIds: [chartId, datasetId]}],
    [editorContext, {id: 'other', mode: 'direct'}],
    [viewerContext, {id: 'hr', mode: 'direct'}],
]);
const sign = (context) =>
    jwt.sign(
        {
            type: 'user',
            userId,
            sessionId: 'test-session',
            displayName: 'Test User',
            project: contexts.get(context),
            roles: [context === editorContext ? 'datalens.editor' : 'datalens.viewer'],
        },
        privateKey,
        {algorithm: 'PS256', expiresIn: 60},
    );

const seen = new Set();
function mockServices(req, res) {
    const endpoint = new URL(req.url, 'http://localhost').pathname;
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    assert.equal(jwt.verify(token, publicKey, {algorithms: ['PS256']}).userId, userId);
    assert.ok(
        !req.headers.cookie && !req.headers['x-us-master-token'] && !req.headers['x-dl-sudo'],
    );
    seen.add(endpoint);
    const responses = {
        ['/v1/entries/' + dashId]: dashboard,
        ['/v1/entries/' + chartId]: chart,
        ['/api/data/v1/datasets/' + datasetId + '/fields']: {fields, revision_id: 'eeeeeeeeeeeee'},
        ['/api/data/v2/datasets/' + datasetId + '/result']: metricResult,
        '/api/v1/info/connectors/icons': {icons: []},
        '/v1/root-collection-permissions': {
            createCollectionInRoot: true,
            createWorkbookInRoot: true,
        },
        '/v1/structure-items': {items: [], nextPageToken: null},
    };
    res.writeHead(responses[endpoint] ? 200 : 404, {'Content-Type': 'application/json'});
    res.end(JSON.stringify(responses[endpoint] || {}));
}
const origin = (server) => 'http://127.0.0.1:' + server.address().port;
async function listen(handler) {
    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return server;
}

// Synthetic reverse proxy for testing only. The real gateway verifies browser sessions.
function proxy(socket) {
    return (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const p = url.pathname;
        if (p.startsWith('/build/') || p.endsWith('.ico')) {
            const file = path.resolve('dist/public', '.' + p);
            if (
                !file.startsWith(path.resolve('dist/public') + '/') ||
                !fs.existsSync(file) ||
                !fs.statSync(file).isFile()
            ) {
                res.writeHead(404);
                res.end();
                return;
            }
            const mime =
                {
                    '.css': 'text/css',
                    '.js': 'application/javascript',
                    '.json': 'application/json',
                    '.svg': 'image/svg+xml',
                    '.woff2': 'font/woff2',
                }[path.extname(file)] || 'application/octet-stream';
            res.writeHead(200, {'Content-Type': mime});
            fs.createReadStream(file).pipe(res);
            return;
        }
        if (p === '/test') {
            res.writeHead(200, {'Content-Type': 'text/html'});
            res.end(
                '<iframe width="1080" height="640" src="/' +
                    dashId +
                    '?_embedded=1&__bi=' +
                    dashContext +
                    '"></iframe>',
            );
            return;
        }
        const context = req.headers['x-bi-context'] || url.searchParams.get('__bi');
        url.searchParams.delete('__bi');
        const headers = {...req.headers};
        delete headers['x-dl-project-token'];
        delete headers['x-dl-project-context'];
        if (contexts.has(context)) {
            headers['x-dl-project-token'] = sign(context);
            headers['x-dl-project-context'] = context;
        }
        const upstream = http.request(
            {socketPath: socket, method: req.method, path: url.pathname + url.search, headers},
            (r) => {
                res.writeHead(r.statusCode, r.headers);
                r.pipe(res);
            },
        );
        upstream.on('error', () => {
            res.writeHead(502);
            res.end();
        });
        req.pipe(upstream);
    };
}
async function startUI(socket, local, enabled) {
    const worker = spawn(process.execPath, ['dist/server'], {
        stdio: 'ignore',
        env: {
            PATH: process.env.PATH,
            NODE_ENV: 'production',
            APP_ENV: 'production',
            APP_SOCKET: socket,
            APP_MODE: 'full',
            APP_INSTALLATION: 'opensource',
            AUTH_ENABLED: 'true',
            ...(enabled ? {MULTITENANCY_ENABLED: 'true'} : {}),
            AUTH_TOKEN_PUBLIC_KEY: publicKey.export({format: 'pem', type: 'spki'}),
            US_ENDPOINT: local,
            BI_API_ENDPOINT: local,
            BI_DATA_ENDPOINT: local,
            AUTH_ENDPOINT: local,
            COOKIE_SECRET: randomBytes(32).toString('hex'),
            APP_BUILDER_CDN: 'false',
            UI_CORE_CDN: 'false',
        },
    });
    for (let i = 0; i < 120 && !fs.existsSync(socket) && worker.exitCode === null; i++)
        await delay(250);
    if (!fs.existsSync(socket)) {
        worker.kill('SIGKILL');
        throw new Error('UI server failed to start. Run pnpm build first.');
    }
    return worker;
}

async function smoke() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
    const socket = path.join(dir, 'ui');
    let backend, web, worker, browser, legacy, legacyWeb;
    try {
        backend = await listen(mockServices);
        const local = origin(backend);
        worker = await startUI(socket, local, true);
        web = await listen(proxy(socket));
        const url = origin(web);
        browser = await chromium.launch({executablePath: process.env.CHROME_BIN, headless: true});
        const page = await browser.newPage();
        await page.route('**/*', (route) =>
            route
                .request()
                .url()
                .startsWith(url + '/')
                ? route.continue()
                : route.abort(),
        );
        await page.goto(url + '/test');
        const frame = page.frameLocator('iframe');
        await frame.getByText('Private BI report').waitFor();
        assert.equal(await frame.getByText('Collections and workbooks').count(), 0);
        await page.goto(url + '/' + chartId + '?_embedded=1&__bi=' + chartContext);
        await page.getByText('42', {exact: true}).waitFor();
        assert.ok(seen.has('/api/data/v2/datasets/' + datasetId + '/result'));
        const denied = await page.evaluate(async () => (await fetch('/collections')).status);
        assert.equal(denied, 403);
        const anonymous = await fetch(url + '/collections', {
            headers: {cookie: 'auth=old', authorization: 'Bearer legacy'},
        });
        assert.equal(anonymous.status, 401);
        for (const ctx of [editorContext, viewerContext]) {
            await page.goto(url + '/?__bi=' + ctx);
            await page.getByText('Collections and workbooks').first().waitFor();
            await page.waitForFunction(() => window.location.pathname === '/collections');
            assert.equal(new URL(page.url()).searchParams.get('__bi'), ctx);
            assert.equal(await page.getByText('Service settings', {exact: true}).count(), 0);
            const create = page.getByText('Create', {exact: true});
            if (ctx === editorContext) await create.first().waitFor();
            else assert.equal(await create.count(), 0);
        }
        // The default deployment must continue to accept ordinary native cookies.
        const otherSocket = path.join(dir, 'native');
        legacy = await startUI(otherSocket, local, false);
        legacyWeb = await listen(proxy(otherSocket));
        const legacyUrl = origin(legacyWeb) + '/gateway/root/us/getRootCollectionPermissions';
        const accessToken = jwt.sign(
            {userId, sessionId: 'legacy', roles: ['datalens.viewer']},
            privateKey,
            {algorithm: 'PS256', expiresIn: 60},
        );
        const cookie = 'auth=' + encodeURIComponent(JSON.stringify({accessToken}));
        const native = await fetch(legacyUrl, {
            method: 'POST',
            headers: {cookie, 'content-type': 'application/json'},
            body: '{}',
        });
        assert.equal(native.status, 200);
        const noCookie = await fetch(legacyUrl + '?__bi=' + viewerContext, {
            method: 'POST',
            headers: {'content-type': 'application/json'},
            body: '{}',
        });
        assert.equal(noCookie.status, 401);
        console.log(
            'Passed: native cookies, personal JWT, private iframe, metric, denied catalog, direct editor and viewer.',
        );
    } finally {
        if (browser) await browser.close();
        for (const server of [web, legacyWeb, backend]) {
            server?.closeAllConnections();
            server?.close();
        }
        for (const child of [worker, legacy]) {
            if (child && child.exitCode === null) child.kill('SIGKILL');
        }
        fs.rmSync(dir, {recursive: true, force: true});
    }
}
smoke().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
