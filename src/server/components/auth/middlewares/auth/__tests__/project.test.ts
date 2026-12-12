import {generateKeyPairSync} from 'node:crypto';

import type {Request, Response} from '@gravity-ui/expresskit';
import jwt from 'jsonwebtoken';

import {projectAuth} from '../project';

const {publicKey, privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
const context = 'a'.repeat(32);
const dash = 'd'.repeat(13);
const chart = 'c'.repeat(13);
const other = 'e'.repeat(13);
const workbookId = 'w'.repeat(13);
const direct = {id: 'hr', mode: 'direct'};
const embed = {id: 'hr', mode: 'embed', workbookId, entryIds: [dash, chart]};
const claims = {
    type: 'user',
    userId: 'u'.repeat(13),
    sessionId: 'session',
    roles: ['datalens.viewer'],
    project: embed,
};
const sign = (extra: object = {}) =>
    jwt.sign({...claims, ...extra}, privateKey, {algorithm: 'PS256', expiresIn: 60});

function invoke(
    path: string,
    method = 'GET',
    body: object = {},
    token = sign(),
    selector = context,
) {
    const next = jest.fn();
    const status = jest.fn().mockReturnThis();
    const res = {setHeader: jest.fn(), locals: {}, status, send: jest.fn()} as unknown as Response;
    const set = jest.fn();
    const [, , scope, service, action] = path.startsWith('/gateway/') ? path.split('/') : [];
    const req = {
        method,
        path,
        body,
        params: {scope, service, action},
        query: {branch: 'published'},
        ctx: {config: {authTokenPublicKey: publicKey}},
        originalContext: {set},
        cookies: {auth: 'old'},
        headers: {
            'x-dl-project-token': token,
            'x-dl-project-context': selector,
            'x-dl-tenantid': 'other',
            'x-us-master-token': 'other',
            'x-dl-sudo': 'yes',
            'x-dl-embed-token': 'legacy',
            authorization: 'spoof',
            cookie: 'auth=old',
            'content-type': 'application/json',
        },
    } as unknown as Request;
    projectAuth(req, res, next);
    return {req, res, set, status, next};
}

describe('project gateway authentication', () => {
    it('sets only the personal subject, dropping inbound credentials and legacy overrides', () => {
        const token = sign({project: direct, roles: ['datalens.editor']});
        const {req, res, set, next} = invoke('/collections', 'GET', {}, token);
        expect(next).toHaveBeenCalledTimes(1);
        expect(req.cookies).toEqual({});
        expect(req.headers).toEqual({'content-type': 'application/json'});
        expect(set).toHaveBeenCalledWith(
            'user',
            expect.objectContaining({
                userId: claims.userId,
                roles: ['datalens.editor'],
                accessToken: token,
            }),
        );
        expect(res.locals.projectSession).toEqual({mode: 'direct', context, id: 'hr'});
        expect(JSON.stringify(res.locals)).not.toContain(token);
    });

    it('fails closed even with a legacy cookie and bearer', () => {
        const expired = jwt.sign(claims, privateKey, {algorithm: 'PS256', expiresIn: -30});
        const invalid = [
            '',
            'malformed',
            expired,
            sign({project: undefined}),
            sign({project: {...direct, id: 'common'}}),
            sign({roles: ['datalens.editor']}),
            sign({project: {...embed, entryIds: []}}),
            sign({project: {...embed, workbookId: null}}),
            jwt.sign(claims, privateKey, {algorithm: 'RS256'}),
        ];
        for (const token of invalid) {
            const {status, next} = invoke('/' + dash, 'GET', {}, token);
            expect(status).toHaveBeenCalledWith(401);
            expect(next).not.toHaveBeenCalled();
        }
        expect(invoke('/' + dash, 'GET', {}, sign(), 'missing').status).toHaveBeenCalledWith(401);
    });

    it('restricts embed to the published target and its allowed dependencies', () => {
        expect(invoke('/' + dash).next).toHaveBeenCalled();
        expect(invoke('/api/dash/v1/dashboards/' + dash).next).toHaveBeenCalled();
        expect(invoke('/api/run', 'POST', {id: chart, workbookId}).next).toHaveBeenCalled();
        for (const path of [
            '/' + chart,
            '/' + other,
            '/collections',
            '/workbooks',
            '/editor/' + chart,
            '/api/dash/v1/dashboards/' + chart,
        ]) {
            expect(invoke(path).status).toHaveBeenCalledWith(403);
        }
        for (const body of [
            {id: other},
            {id: chart, workbookId: other},
            {key: 'test'},
            {id: chart, config: {}},
            {id: chart, params: {unreleased: ['1']}},
        ]) {
            expect(invoke('/api/run', 'POST', body).status).toHaveBeenCalledWith(403);
        }
        for (const path of [
            '/api/public/run',
            '/api/export',
            '/gateway/root/us/getEntries',
            '/gateway/root/bi/listConnections',
            '/gateway/root/mix/getEntry',
        ]) {
            expect(invoke(path, 'POST').status).toHaveBeenCalledWith(403);
        }
    });

    it('strips supplied control config before the server resolves the published selector', () => {
        const {req, res, next} = invoke('/api/run', 'POST', {
            controlData: {id: 'select', tabId: 'tab'},
            config: {arbitrary: 'discard'},
            widgetConfig: {enableExport: true},
        });
        expect(next).toHaveBeenCalled();
        expect(res.locals.projectEntryId).toBe(dash);
        expect(req.body.config).toBeUndefined();
        expect(req.body.widgetConfig.enableExport).toBe(false);
    });

    it('blocks anonymous publication, private services and native auth in direct mode', () => {
        const token = sign({project: direct});
        for (const path of [
            '/gateway/auth/auth/signin',
            '/gateway/root/auth/getUsers',
            '/gateway/root/usPrivate/getEntry',
            '/gateway/root/us/_updateEntry',
            '/gateway/root/us/createEmbed',
            '/gateway/root/us/switchEntryPublicationStatus',
        ]) {
            expect(invoke(path, 'POST', {}, token).status).toHaveBeenCalledWith(403);
        }
        expect(invoke('/gateway/root/us/getEntries', 'POST', {}, token).next).toHaveBeenCalled();
    });
});
