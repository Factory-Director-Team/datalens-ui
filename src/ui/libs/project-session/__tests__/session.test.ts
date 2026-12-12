import {projectLink} from '../index';

const context = '1'.repeat(32);

describe('project context in browser navigation', () => {
    it('pins local links and preserves user filters and fragments', () => {
        const link = new URL(projectLink('/dashboard?country=us&__bi=other#tab', context));
        expect(link.searchParams.getAll('__bi')).toEqual([context]);
        expect(link.searchParams.get('country')).toBe('us');
        expect(link.hash).toBe('#tab');
    });
    it.each([
        'https://external.example.org/path',
        '/_bi/projects',
        '/_bi/logout',
        'mailto:admin@example.org',
    ])('never rewrites %s', (value) => {
        expect(projectLink(value, context)).toBe(value);
    });
    it('keeps non-project navigation unchanged', () => {
        expect(projectLink('/dashboard')).toBe('/dashboard');
    });
});
