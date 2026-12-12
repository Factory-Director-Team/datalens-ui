import type {Request, Response} from '@gravity-ui/expresskit';

import {EntryScope} from '../../shared';
import US from '../components/sdk/us';
import {registry} from '../registry';
import Utils from '../utils';

export const dlMainController = async (req: Request, res: Response) => {
    if (res.locals.projectSession?.mode === 'embed') {
        try {
            const entry = await US.readEntry(
                req.params.entryId,
                {branch: 'published', includePermissionsInfo: 'false', includeLinks: 'false'},
                Utils.pickHeaders(req),
                req.ctx,
            );
            if (entry.scope !== EntryScope.Dash && entry.scope !== EntryScope.Widget) {
                res.sendStatus(404);
                return;
            }
            // Only reuse the chromeless page. Reads and runs still use the authenticated API.
            res.locals.publicScope = entry.scope === EntryScope.Dash ? 'dash' : 'widget';
        } catch {
            res.sendStatus(404);
            return;
        }
    }
    const layoutConfig = await registry.useGetLayoutConfig({req, res, settingsId: 'dl-main'});

    res.send(res.renderDatalensLayout(layoutConfig));
    return;
};
