import { designSearchConcepts, designSearchStopWords, designSearchFacets } from './designSearchLexicon.ts';
export interface DesignSearchDocument {
    key: string;
    title: string;
    tone: string;
    types: string[];
    fields: {
        text: string;
        weight: number;
    }[];
}
type Indexed = {
    doc: DesignSearchDocument;
    terms: Map<string, number>;
    length: number;
    text: string;
    concepts: Set<string>;
};
export interface DesignSearchIndex {
    rows: Indexed[];
    df: Map<string, number>;
    averageLength: number;
}
const normalize = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[’']/g, "'");
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
/** No dependency/model; bounded query, CJK bigram fallback for runtimes without Segmenter. */
export function designSearchTerms(text: string, fallback = false): string[] {
    const s = normalize(text), parts: string[] = [];
    if (segmenter && !fallback) {
        for (const x of segmenter.segment(s))
            if (x.isWordLike)
                parts.push(x.segment);
    }
    else
        for (const x of s.match(/[a-z0-9]+|[\u3400-\u9fff]+/g) ?? []) {
            if (/[\u3400-\u9fff]/.test(x) && x.length > 1)
                for (let i = 0; i < x.length - 1; i++)
                    parts.push(x.slice(i, i + 2));
            else
                parts.push(x);
        }
    return parts.map(x => x.replace(/^(\w{4,})s$/, '$1')).filter(x => x.length > 1 && !designSearchStopWords.has(x));
}
function contains(text: string, phrase: string): boolean {
    if (!/[a-z0-9]/i.test(phrase))
        return text.includes(phrase);
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^a-z0-9])' + escaped + '(?=$|[^a-z0-9])', 'i').test(text);
}
function concepts(text: string): Set<string> {
    return new Set(Object.entries(designSearchConcepts).filter(([, aliases]) => aliases.some(a => contains(text, a))).map(([id]) => id));
}
export function createDesignSearchIndex(documents: DesignSearchDocument[]): DesignSearchIndex {
    const df = new Map<string, number>();
    const rows = documents.map(doc => {
        const terms = new Map<string, number>();
        for (const field of doc.fields)
            for (const term of designSearchTerms(field.text))
                terms.set(term, (terms.get(term) ?? 0) + field.weight);
        const text = normalize(doc.fields.map(f => f.text).join(' ')), ids = concepts(text);
        // Concepts normalize bilingual task wording, but never resolve IDs or inject reference content.
        for (const field of doc.fields)
            for (const id of concepts(normalize(field.text)))
                terms.set('@' + id, (terms.get('@' + id) ?? 0) + field.weight);
        for (const term of terms.keys())
            df.set(term, (df.get(term) ?? 0) + 1);
        return { doc, terms, text, concepts: ids, length: terms.size };
    });
    return { rows, df, averageLength: rows.reduce((n, r) => n + r.length, 0) / (rows.length || 1) };
}
/** Controlled clause-level negation, not full natural-language parsing. */
function parseQuery(query: string) {
    const raw = normalize(query), negatives: string[] = [];
    const positive = raw.replace(/(?:不要|不是|避免|不参考|别|不照搬|(?<![a-z0-9])(?:not|no|without|avoid)\b)\s*([^，,。.;；!?！？]*?)(?=但是|但|而是|but\b|instead\b|[，,。.;；!?！？]|$)/g, (_all, part: string) => { negatives.push(part.trim()); return ' '; });
    const facets = Object.fromEntries(Object.entries(designSearchFacets).map(([id, aliases]) => [id, aliases.some(a => contains(positive, a))])) as Record<keyof typeof designSearchFacets, boolean>;
    const ids = concepts(positive), terms = [...new Set(designSearchTerms(positive))].slice(0, 64);
    return { raw, positive: positive.trim(), negatives, ids, terms, facets };
}
export function searchDesignIndex(index: DesignSearchIndex, query: string, tone: string, type: string): string[] {
    // Reject oversized input rather than lose a trailing constraint through truncation.
    if (query.length > 1024)
        return [];
    // A canonical title is an identity, not a sentence (e.g. NFKC Nº → No).
    // Explicit controls still apply; only non-identity requests enter intent parsing.
    const raw = normalize(query.trim());
    const identity = index.rows.filter(r => (tone === 'all' || r.doc.tone === tone) &&
        (type === 'all' || r.doc.types.includes(type)) &&
        (normalize(r.doc.key) === raw || normalize(r.doc.title) === raw));
    if (identity.length) return identity.map(r => r.doc.key);
    const q = parseQuery(query), f = q.facets;
    const requestedTone = f.dark ? 'dark' : f.light ? 'light' : null, requestedType = f.mobile ? 'mobile' : f.desktop ? 'desktop' : null;
    if ((f.dark && f.light) || (f.mobile && f.desktop) || (requestedTone && tone !== 'all' && tone !== requestedTone) || (requestedType && type !== 'all' && type !== requestedType))
        return [];
    const excluded = new Set(q.negatives.flatMap(n => [...concepts(n)]));
    // Remove named platforms only for type parsing: “no Apple phone” ≠ “no mobile”.
    // They remain intact in excluded concepts above, so the platform is still forbidden.
    const typeNegatives = q.negatives.map(n => [...designSearchConcepts.ios, ...designSearchConcepts.android]
        .reduce((text, alias) => text.replaceAll(alias, ' '), n));
    const negativeFacets = new Set(Object.entries(designSearchFacets).filter(([, aliases]) =>
        typeNegatives.some(n => aliases.some(a => contains(n, a)))).map(([id]) => id));
    const candidates = index.rows.filter(r => (tone === 'all' || r.doc.tone === tone) && (type === 'all' || r.doc.types.includes(type)) &&
        (!requestedTone || r.doc.tone === requestedTone) && (!requestedType || r.doc.types.includes(requestedType)) &&
        !negativeFacets.has(r.doc.tone) && !r.doc.types.some(t => negativeFacets.has(t)) &&
        ![...excluded].some(id => r.concepts.has(id)) &&
        !q.negatives.some(n => n && (contains(normalize(r.doc.title + ' ' + r.doc.key), n) || contains(n, normalize(r.doc.key)))));
    if (!q.terms.length && !q.ids.size && !requestedTone && !requestedType)
        return [];
    // Exact identity / short literal phrase remain predictable, but never bypass constraints.
    if (q.positive && !q.negatives.length) {
        const exact = candidates.filter(r => r.doc.key === q.positive || normalize(r.doc.title) === q.positive);
        if (exact.length)
            return exact.map(r => r.doc.key);
        if (q.positive.length <= 48 && q.terms.length <= 4) {
            const phrase = candidates.filter(r => contains(r.text, q.positive));
            if (phrase.length)
                return phrase.map(r => r.doc.key);
        }
    }
    const terms = [...new Set([...q.terms, ...[...q.ids].map(id => '@' + id), ...(requestedType ? [requestedType] : [])])];
    const scored = candidates.map((r, position) => {
        let score = 0;
        for (const term of terms) {
            const tf = r.terms.get(term) ?? 0;
            if (!tf)
                continue;
            const idf = Math.log(1 + (index.rows.length - (index.df.get(term) ?? 0) + 0.5) / ((index.df.get(term) ?? 0) + 0.5));
            score += term.startsWith('@') ? idf * Math.log1p(tf) * 2 : idf * (tf * 2.2) / (tf + 1.2 * (0.75 + 0.25 * r.length / (index.averageLength || 1)));
        }
        return { key: r.doc.key, score, position };
    }).filter(r => r.score > 0);
    const best = Math.max(0, ...scored.map(r => r.score));
    return scored.filter(r => r.score >= best * 0.4).sort((a, b) => b.score - a.score || a.position - b.position).map(r => r.key);
}
