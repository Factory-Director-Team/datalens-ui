import type {NextFunction, Request, Response} from '@gravity-ui/expresskit';
import jwt from 'jsonwebtoken';
import {z} from 'zod';

import {UserRole} from '../../../../../shared/components/auth/constants/role';
import {DASH_API_BASE_URL} from '../../../../../shared/constants/old-schema';

import {ALGORITHMS} from './constants';

const id = z.string().regex(/^[0-9a-z]{13}$/);
const projectId = z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,62}$/)
    .refine((value) => value !== 'common');
const claims = z.object({
    iat: z.number().int(),
    exp: z.number().int(),
    type: z.literal('user'),
    userId: id,
    sessionId: z.string().min(1),
    displayName: z.string().optional(),
    roles: z.tuple([z.enum([UserRole.Viewer, UserRole.Editor, UserRole.Admin])]),
    project: z.discriminatedUnion('mode', [
        z.object({mode: z.literal('direct'), id: projectId}),
        z.object({
            mode: z.literal('embed'),
            id: projectId,
            workbookId: id,
            entryIds: z.array(id).nonempty(),
        }),
    ]),
});

type Project = z.infer<typeof claims>['project'];
type Embed = Extract<Project, {mode: 'embed'}>;

// Native cookies, anonymous embeds, service credentials and client-supplied tenant headers
// are never alternate identities in project mode. Web requests enter only via the gateway.
const allowedHeaders = new Set([
    'accept',
    'accept-language',
    'accept-encoding',
    'content-length',
    'content-type',
    'host',
    'user-agent',
    'origin',
    'x-csrf-token',
    'x-request-id',
    'x-timezone-offset',
    'x-forwarded-for',
    'x-forwarded-proto',
    'x-real-ip',
]);

function readIdentity(req: Request) {
    const token = req.headers['x-dl-project-token'];
    const context = req.headers['x-dl-project-context'];
    for (const header of Object.keys(req.headers)) {
        if (!allowedHeaders.has(header)) {
            delete req.headers[header];
        }
    }
    req.cookies = {};
    req.signedCookies = {};

    if (
        typeof token !== 'string' ||
        token.length > 8192 ||
        typeof context !== 'string' ||
        !/^[a-f0-9]{32}$/.test(context)
    ) {
        return undefined;
    }
    const verified = claims.parse(
        jwt.verify(token, req.ctx.config.authTokenPublicKey || '', {
            algorithms: ALGORITHMS,
        }),
    );
    if (verified.project.mode === 'embed' && verified.roles[0] !== UserRole.Viewer) {
        return undefined;
    }
    return {token, context, ...verified};
}

function isPublishedRun(req: Request, project: Embed) {
    const body = req.body;
    if (
        !body ||
        (body.workbookId && body.workbookId !== project.workbookId) ||
        body.key ||
        body.path ||
        body.revId ||
        body.unreleased ||
        body.params?.unreleased ||
        body.publicDashId
    ) {
        return false;
    }

    // Only the parameters and object selectors cross this boundary. In particular,
    // a dashboard control's config must be reloaded from the published dashboard.
    if (body.controlData && !body.id) {
        const {id: controlId, tabId, widgetId} = body.controlData;
        if (
            typeof controlId !== 'string' ||
            typeof tabId !== 'string' ||
            (widgetId !== undefined && typeof widgetId !== 'string')
        ) {
            return false;
        }
    } else if (body.config || body.controlData || !project.entryIds.includes(body.id)) {
        return false;
    }
    req.body = {
        id: body.id,
        params: body.params,
        actionParams: body.actionParams,
        workbookId: project.workbookId,
        controlData: body.controlData,
        widgetConfig: {enableExport: false},
    };
    return true;
}

function allowedEmbedRequest(req: Request, project: Embed) {
    const target = project.entryIds[0];
    if (req.method === 'GET') {
        if (req.path === '/' + target) {
            return true;
        }
        if (req.path === DASH_API_BASE_URL + '/' + target) {
            return !req.query.revId && req.query.branch === 'published';
        }
        return false;
    }
    if (req.method !== 'POST') {
        return false;
    }
    if (req.path === '/api/run') {
        return isPublishedRun(req, project);
    }
    return (
        req.path === '/gateway/root/mix/renderMarkdown' ||
        req.path === '/gateway/root/mix/batchRenderMarkdown'
    );
}

function allowedDirectRequest(req: Request) {
    if (req.params.scope !== undefined) {
        const {scope, service, action} = req.params;
        return (
            scope === 'root' &&
            ['us', 'bi', 'mix'].includes(service) &&
            Boolean(action) &&
            !action.startsWith('_') &&
            !/embed|publication|setDefaultColorPalette/i.test(action)
        );
    }
    // Do not let the generic /:entryId and /:entryId/:widgetId SPA routes re-expose
    // endpoints that are disabled in this installation.
    return !/^\/(?:auth|sso|profile|settings|public|embed|private)(?:\/|$)/i.test(req.path);
}

export function projectAuth(req: Request, res: Response, next: NextFunction) {
    res.setHeader('Cache-Control', 'private, no-store');
    let identity;
    try {
        identity = readIdentity(req);
    } catch {
        // Never log the JWT, request headers, or validation errors containing claim values.
        identity = undefined;
    }
    if (!identity) {
        res.status(401).send('Project session required');
        return;
    }
    const {userId, sessionId, displayName, roles, project, context, token} = identity;
    if (
        !(project.mode === 'embed' ? allowedEmbedRequest(req, project) : allowedDirectRequest(req))
    ) {
        res.status(403).send('Project access denied');
        return;
    }

    if (project.mode === 'embed') {
        res.locals.projectEntryId = project.entryIds[0];
    }
    res.locals.projectSession = {context, mode: project.mode, id: project.id};
    res.locals.currentTenantId = project.id;
    req.originalContext.set('userId', userId);
    req.originalContext.set('user', {
        userId,
        sessionId,
        roles,
        accessToken: token,
        profile: {
            login: userId,
            displayName: displayName || userId,
            formattedLogin: userId,
            idpType: 'oidc',
        },
    });
    next();
}
