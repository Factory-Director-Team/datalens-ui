// The context is an opaque tab selector, not a credential. The gateway independently
// checks the host-only session cookie and mints a fresh JWT for each request.
const HEADER = 'x-bi-context';

function internalUrl(value: string | URL) {
    const url = new URL(value, document.baseURI);
    if (url.origin !== window.location.origin || /^\/_bi(?:\/|$)/.test(url.pathname)) {
        return undefined;
    }
    return url;
}

export function projectLink(value: string | URL, context = window.DL?.projectSession?.context) {
    const url = context && internalUrl(value);
    if (!url) {
        return value;
    }
    url.searchParams.set('__bi', context);
    return url.href;
}

export function installProjectSession(context: string) {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
        const request = input instanceof Request ? input : undefined;
        if (!internalUrl(request ? request.url : String(input))) {
            return fetch(input, init);
        }
        const headers = new Headers(init?.headers ?? request?.headers);
        headers.set(HEADER, context);
        return fetch(input, {...init, headers});
    };

    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (
        this: XMLHttpRequest,
        method: string,
        url: string | URL,
        ...args: unknown[]
    ) {
        Reflect.apply(open, this, [method, url, ...args]);
        if (internalUrl(url)) {
            this.setRequestHeader(HEADER, context);
        }
    };

    for (const method of ['pushState', 'replaceState'] as const) {
        const update = history[method].bind(history);
        history[method] = (state, title, url) =>
            update(
                state,
                title,
                url === null || url === undefined ? url : projectLink(url, context),
            );
    }

    const decorateLink = (event: Event) => {
        const anchor = event.target instanceof Element && event.target.closest('a[href]');
        if (anchor instanceof HTMLAnchorElement && !anchor.hasAttribute('download')) {
            anchor.href = String(projectLink(anchor.href, context));
        }
    };
    for (const event of ['click', 'auxclick', 'contextmenu']) {
        document.addEventListener(event, decorateLink, true);
    }
    const openWindow = window.open.bind(window);
    window.open = (url, target, features) =>
        openWindow(url ? projectLink(url, context) : url, target, features);
}
