import {installProjectSession} from './index';

// Imported before SDK, router, store or chart kit initialization.
if (window.DL?.projectSession) {
    installProjectSession(window.DL.projectSession.context);
}
