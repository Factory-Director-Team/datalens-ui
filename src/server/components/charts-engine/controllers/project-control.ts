import type {Request} from '@gravity-ui/expresskit';

import {ControlType, DashTabItemType, EntryScope, getAllTabItems} from '../../../../shared';
import Utils from '../../../utils';
import {Dash} from '../../sdk';

// Dashboard controls are sent as inline configs in the normal editor. In a private
// iframe only the item identifiers are trusted as selectors into the published entry.
export async function publishedControl(req: Request, entryId: string) {
    const {id, widgetId, tabId} = req.body.controlData;
    try {
        const dash = await Dash.read(
            entryId,
            {branch: 'published', includePermissionsInfo: 'false', includeLinks: 'false'},
            Utils.pickHeaders(req),
            req.ctx,
        );
        if (dash.scope !== EntryScope.Dash) {
            return null;
        }
        const tab = dash.data.tabs.find((item) => item.id === tabId);
        const item =
            tab && getAllTabItems(tab).find((candidate) => candidate.id === (widgetId || id));
        let shared;
        if (item?.type === DashTabItemType.Control && !widgetId) {
            shared = item.data;
        } else if (item?.type === DashTabItemType.GroupControl) {
            shared = item.data.group.find((control) => control.id === id);
        }
        return shared ? {meta: {stype: ControlType.Dash}, data: {shared}} : null;
    } catch {
        return null;
    }
}
