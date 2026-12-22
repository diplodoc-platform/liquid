import {YAMLException, dump, load} from 'js-yaml';

import {cloneDeepWith} from './utils/cloneDeepWith';

export type FrontMatter = {
    [key: string]: unknown;
};

const SEP = '---';
const EMPTY_FRONT_MATTER = /^\uFEFF?-{3,} *\r?\n-{3,}(?: *\r?\n|$)/;
const FRONT_MATTER = /^\uFEFF?-{3,} *\r?\n([\s\S]*?)\r?\n-{3,}(?: *\r?\n|$)/;

/**
 * Temporary workaround to enable parsing YAML metadata from potentially
 * Liquid-aware source files
 * @param content Input string which could contain Liquid-style substitution syntax (which clashes with YAML
 * object syntax)
 * @returns String with `{}` escaped, ready to be parsed with `js-yaml`
 */
const escapeLiquid = (content: string): string =>
    content.replace(/{{/g, '(({{').replace(/}}/g, '}}))');

/**
 * Inverse of a workaround defined above.
 * @see `escapeLiquidSubstitutionSyntax`
 * @param escapedContent Input string with `{}` escaped with backslashes
 * @returns Unescaped string
 */
const unescapeLiquid = (escapedContent: string): string =>
    escapedContent.replace(/\(\({{/g, '{{').replace(/}}\)\)/g, '}}');

/**
 * Extracts YAML front matter at the start of a document.
 * @param content Document text with an optional leading BOM.
 * @param options Options passed to the YAML parser.
 * @returns Parsed metadata, body and exact front matter prefix including the BOM.
 * Without front matter the body is unchanged.
 */
export const extractFrontMatter = (
    content: string,
    options = {},
): [FrontMatter, string, string] => {
    // Adjacent delimiters close an empty header before any thematic break in the body.
    const match = EMPTY_FRONT_MATTER.exec(content) ?? FRONT_MATTER.exec(content);

    if (!match) {
        return [{}, content, ''];
    }

    const [rawMeta, meta = ''] = match;
    if (!meta.trim()) {
        return [{}, content.slice(rawMeta.length), rawMeta];
    }

    let data: unknown;
    try {
        data = load(escapeLiquid(meta), options);
    } catch (error) {
        // The CLI reports duplicate keys and retries with the JSON compatibility option.
        if (error instanceof YAMLException && error.reason !== 'duplicated mapping key') {
            return [{}, content, ''];
        }
        throw error;
    }

    // Text, lists and dates are valid YAML, but only mappings are document metadata.
    if (!data || typeof data !== 'object' || Object.getPrototypeOf(data) !== Object.prototype) {
        return [{}, content, ''];
    }

    return [
        cloneDeepWith(data as FrontMatter, (v) =>
            typeof v === 'string' ? unescapeLiquid(v) : undefined,
        ),
        content.slice(rawMeta.length),
        rawMeta,
    ];
};

export const composeFrontMatter = (frontMatter: FrontMatter, strippedContent = '') => {
    const dumped = dump(frontMatter, {lineWidth: -1}).trim();

    // This empty object check is a bit naive
    // The other option would be to check if all own fields are `undefined`,
    // since we exploit passing in `undefined` to remove a field quite a bit
    if (dumped === '{}') {
        return strippedContent;
    }

    return `${SEP}\n${dumped}\n${SEP}\n${strippedContent}`;
};
