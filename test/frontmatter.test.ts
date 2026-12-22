import type {LiquidSettings} from '../src/types';

import dedent from 'ts-dedent';
import {describe, it, expect, vi} from 'vitest';

import {composeFrontMatter, extractFrontMatter} from '../src/frontmatter';
import {createContext, liquidDocument as liquid} from '../src';
import {logger} from '../src/utils';

function liquidDocument(
    input: string,
    vars: Record<string, unknown>,
    settings?: Partial<LiquidSettings>,
) {
    const context = createContext(logger(), settings);
    context.path = 'frontmatter.test.ts.md';
    return liquid.call(context, input, vars);
}

describe('front matter extract/emplace utility function pair', () => {
    it.each([
        ['title: [broken', 2],
        ['\ndescription: "unfinished', 3],
        ['custom: value\nother-key: [broken', 3],
        ['metadata:\n  - name: test\n    content: [broken', 4],
    ] as const)(
        'reports a likely metadata error for %s without consuming the block',
        (body, line) => {
            const input = `\uFEFF---\r\n${body}\r\n---\r\nBody`;
            const onInvalidFrontMatter = vi.fn();
            expect(extractFrontMatter(input, {onInvalidFrontMatter})).toEqual([{}, input, '']);
            expect(onInvalidFrontMatter).toHaveBeenCalledOnce();
            expect(onInvalidFrontMatter).toHaveBeenCalledWith(line);
        },
    );

    it('reports likely metadata errors through the document logger', () => {
        const info = vi.fn();
        const context = {...createContext({...logger(), info}), path: 'file.md'};
        const input = '---\ntitle: [broken\n---\nBody';
        expect(liquid.call(context, input, {})).toBe(input);
        expect(info).toHaveBeenCalledOnce();
        expect(info).toHaveBeenCalledWith(
            '[POSSIBLE_INVALID_FRONT_MATTER] file.md:2 — This block looks like YAML front matter but contains a syntax error.',
        );
    });

    it.each([
        '**Results**',
        '[link](url)',
        '> Text',
        '`code`',
        'title: Valid',
        'Text: [link](url)',
        '```yaml\ntitle: [example\n```',
        '**Heading**\ntitle: [example',
    ])('does not diagnose ordinary Markdown or valid YAML: %s', (body) => {
        const onInvalidFrontMatter = vi.fn();
        extractFrontMatter(`---\n${body}\n---`, {onInvalidFrontMatter});
        expect(onInvalidFrontMatter).not.toHaveBeenCalled();
    });

    it.each([
        '---\n**Результаты внедрения**\n---',
        '\uFEFF---\r\n**Results: deployment**\r\n---\r\n\r\nBody',
        '---\n\n**Results**\n\n---\n',
        '---\n*Results*\n---\n',
        '---\n[Results](https://example.org)\n---\n',
        '---\n> Results\n> More text\n---\n',
        '---\n`code`\n---\n',
        '---\n__Results__\n---\n',
        '---\n- First\n- Second\n---\n',
        '---\n# Results\n---\n',
        '---\nfalse\n---\n',
        '---\n0\n---\n',
        '---\n2026-12-22\n---\n',
        '---\ntitle: [broken\n---\nBody',
    ])('preserves Markdown when the leading block is not a YAML mapping %#', (input) => {
        expect(extractFrontMatter(input)).toEqual([{}, input, '']);
        expect(liquidDocument(input, {})).toBe(input.replace(/\r\n/g, '\n'));
    });

    it.each(['---\n---\n', '\uFEFF---\r\n---\r\n'])(
        'ends empty front matter at the first closing delimiter %#',
        (raw) => {
            const body = '\n---\n**Results**\n---\n';

            expect(extractFrontMatter(raw + body)).toEqual([{}, body, raw]);
            expect(liquidDocument(raw + body, {})).toBe(body);
        },
    );

    it('preserves trailing newlines in block scalars with the keep indicator', () => {
        const input = '---\ntitle: |+\n  Results\n\n---\nBody';

        expect(extractFrontMatter(input)[0]).toEqual({title: 'Results\n'});
    });

    it('respects the duplicate key policy', () => {
        const duplicate = '---\ntitle: first\ntitle: second\n---\nBody';

        expect(() => extractFrontMatter(duplicate)).toThrow('duplicated mapping key');
        expect(extractFrontMatter(duplicate, {json: true})[0]).toEqual({title: 'second'});
    });

    it.each([
        dedent`
        ---
        prop: value
        ---
        # Content.
        `,
        dedent`
        ---
        prop: value
        ---

        # Content.
        `,
        dedent`
        ---
        prop: value
        ---





        # Content.
        `,
        dedent`
        ---
        prop: value
        ---
        # Content.
        `,
        dedent`
        # Content.
        `,
        dedent`




        # Content.
        `,
    ])(
        `preserves the same amount of linebreaks between front matter block and content %#`,
        (input) => {
            const [frontMatter, strippedContent] = extractFrontMatter(input);
            const emplaced = composeFrontMatter(frontMatter, strippedContent);

            expect(emplaced).toEqual(input);
        },
    );

    it('extracts vcsPath after a leading BOM and includes the BOM in raw front matter', () => {
        const raw = '\uFEFF---\nvcsPath: docs/rules.md\n---\n';
        const body = '# Rules\n';

        expect(extractFrontMatter(raw + body)).toEqual([{vcsPath: 'docs/rules.md'}, body, raw]);
    });

    it('preserves a leading BOM when there is no front matter', () => {
        const content = '\uFEFF# Rules\n';

        expect(extractFrontMatter(content)).toEqual([{}, content, '']);
    });

    it('is able to handle YAML with unquoted substitution syntax', () => {
        const content = dedent`
        ---
        prop: {{ wouldbreak }}
        note: This snippet typically shouldn't be able to get parsed, since {} is object syntax in YAML.
        ---

        Test.
        `;

        const [frontMatter] = extractFrontMatter(content);

        expect(frontMatter).toMatchObject({prop: '{{ wouldbreak }}'});
    });

    it('preserves a Markdown heading that YAML treats as a comment', () => {
        const content = dedent`
        ---
        # comment 1
        ---
        `;

        expect(extractFrontMatter(content)).toEqual([{}, content, '']);
    });

    it('propagates errors from custom YAML listeners', () => {
        const listener = () => {
            throw new Error('listener failed');
        };
        expect(() => extractFrontMatter('---\ntitle: Results\n---', {listener})).toThrow(
            'listener failed',
        );
    });
});

describe('Liquid substitutions in front matter (formerly metadata)', () => {
    it('work as intended when substituded with an empty string', () => {
        const content = dedent`
            ---
            verbatim: {{ var }}
            quotedSingle: '{{ var }}'
            quotedDouble: "{{ var }}"
            ---

            # Some content.
        `;

        const liquidProcessed = liquidDocument(content, {var: ''});

        const [frontMatter] = extractFrontMatter(liquidProcessed);

        expect(frontMatter).toEqual({
            verbatim: '',
            quotedSingle: '',
            quotedDouble: '',
        });
    });

    it.each([
        {
            description: 'single quotes',
            content: dedent`
            ---
            quotes: '{{ withQuotes }}'
            ---
            Content
            `,
            vars: {withQuotes: "This isn't your typical substitution. It has single quotes."},
        },
        {
            description: 'double quotes',
            content: dedent`
            ---
            quotes: "{{ withQuotes }}"
            ---
            Content
            `,
            vars: {
                withQuotes: `"When you arise in the morning, think of what a precious privilege it is to be alive - to breathe, to think, to enjoy, to love." — Marcus Aurelius (allegedly)`,
            },
        },
        {
            description: 'curly braces',
            content: dedent`
            ---
            braces: {{ braces }}
            ---
            Content
            `,
            vars: {braces: '{}'},
        },
        {
            description: 'square brackets',
            content: dedent`
            ---
            brackets: {{ brackets }}
            ---
            Content
            `,
            vars: {brackets: '[]'},
        },
        {
            description: 'YAML multiline syntax',
            content: dedent`
            ---
            multiline: {{ multiline }}
            ---
            Content
            `,
            vars: {multiline: '>- This should break, right?\n\tRight?'},
        },
    ])(
        'should not fail even when variables contain reserved characters ($description)',
        ({content, vars}) => {
            const liquidProcessed = liquidDocument(content, vars);

            expect(liquidProcessed).toMatchSnapshot();
        },
    );
});
