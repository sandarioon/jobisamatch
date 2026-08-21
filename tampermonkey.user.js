// ==UserScript==
// @name         LinkedIn Job Collector
// @namespace    https://github.com/sandarioon
// @version      1.6.0
// @description  Collects the currently opened LinkedIn job and POSTs it to a configurable URL
// @author       Andrei Vlasiuk
// @match        https://www.linkedin.com/jobs/search-results/*
// @match        https://www.linkedin.com/jobs/search/*
// @match        https://www.linkedin.com/jobs/collections/*
// @match        https://www.linkedin.com/jobs/view/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @connect      *
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    const LOG = '[LI-Collector]';
    const KEY_URL = 'targetUrl';

    const log = (...args) => console.log(LOG, ...args);
    const warn = (...args) => console.warn(LOG, ...args);

    /* ------------------------------------------------------------------ *
     * Config (Tampermonkey menu)
     * ------------------------------------------------------------------ */

    async function getUrl() {
        return (await GM_getValue(KEY_URL, '')) || '';
    }

    async function askUrl() {
        const current = await getUrl();
        const next = window.prompt('Endpoint URL for collected jobs (POST JSON):', current);
        if (next === null) return current;
        const trimmed = next.trim();
        await GM_setValue(KEY_URL, trimmed);
        log('target url set to', trimmed || '(empty)');
        return trimmed;
    }

    GM_registerMenuCommand('Set endpoint URL', askUrl);

    /* ------------------------------------------------------------------ *
     * DOM helpers
     * ------------------------------------------------------------------ */

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // Tries each selector in order, returns the first element found.
    function pick(selectors, root = document) {
        for (const selector of selectors) {
            const el = root.querySelector(selector);
            if (el) return el;
        }
        return null;
    }

    function text(el) {
        if (!el) return null;
        const value = (el.innerText || el.textContent || '')
            .replace(/ /g, ' ')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
        return value || null;
    }

    // Like pick(), but skips matches that render no text. The SDUI layout wraps
    // several links around an icon only, so the first match is often empty.
    function pickWithText(selectors, root = document) {
        for (const selector of selectors) {
            for (const el of root.querySelectorAll(selector)) {
                if (text(el)) return el;
            }
        }
        return null;
    }

    function pickText(selectors, root = document) {
        return text(pickWithText(selectors, root));
    }

    function absoluteUrl(href) {
        if (!href) return null;
        try {
            return new URL(href, location.origin).href.split('?')[0];
        } catch (e) {
            return href;
        }
    }

    // SDUI company links point at sub-pages like /company/acme/life/.
    function normalizeCompanyUrl(href) {
        const url = absoluteUrl(href);
        if (!url) return null;
        const match = url.match(/^(https?:\/\/[^/]+\/company\/[^/]+)/);
        return match ? match[1] : url;
    }

    // True for nodes inside one of the SDUI content sections (about the job,
    // about the company, premium insights). Everything left is the header.
    function inSduiSection(el) {
        return Boolean(el.closest && el.closest('[data-sdui-component]'));
    }

    /* ------------------------------------------------------------------ *
     * Extraction
     * ------------------------------------------------------------------ */

    // LinkedIn serves two layouts. The current one ("SDUI") hashes every CSS
    // class per build, so it is matched through data-sdui-*/id anchors instead.
    // The legacy semantic classes are kept as a fallback: LinkedIn A/B-tests the
    // rollout and some accounts still get the old markup.
    const SEL = {
        // Right-hand details pane. Its presence means a job is actually opened.
        pane: [
            '[data-sdui-screen$=".SemanticJobDetails"]',
            '.jobs-search__job-details--wrapper',
            '.jobs-search__job-details',
            '.job-view-layout',
            '.jobs-details__main-content',
            '.jobs-details',
        ],
        title: [
            '.job-details-jobs-unified-top-card__job-title',
            '.jobs-unified-top-card__job-title',
            '.t-24.job-details-jobs-unified-top-card__job-title',
            'h1.t-24',
            'h1',
            // SDUI renders the title as a link to the job and has no <h1>.
            'a[href*="/jobs/view/"]',
        ],
        companyLink: [
            '.job-details-jobs-unified-top-card__company-name a',
            '.jobs-unified-top-card__company-name a',
            '.job-details-jobs-unified-top-card__primary-description-container a[href*="/company/"]',
            'a[href*="/company/"]',
        ],
        companyName: [
            '.job-details-jobs-unified-top-card__company-name',
            '.jobs-unified-top-card__company-name',
        ],
        // "Location · Posted 2 weeks ago · 100 applicants"
        primaryDescription: [
            '.job-details-jobs-unified-top-card__primary-description-container',
            '.job-details-jobs-unified-top-card__primary-description',
            '.jobs-unified-top-card__primary-description',
            '.jobs-unified-top-card__subtitle-primary-grouping',
        ],
        // Pills: Remote / Full-time / Mid-Senior level / $120K-$150K
        pills: [
            '.job-details-preferences-and-skills__pill-text',
            '.job-details-fit-level-preferences button span[aria-hidden="true"]',
            '.job-details-jobs-unified-top-card__job-insight span[aria-hidden="true"]',
            '.jobs-unified-top-card__job-insight span',
        ],
        // The whole SDUI section is used rather than its inner text box: the
        // markup nests <ul> inside <p>, which any HTML parser splits apart, so
        // the inner box is not reliably the element holding the full text.
        description: [
            '[data-sdui-component$=".aboutTheJob"]',
            '[id^="JobDetails_AboutTheJob_"]',
            '#job-details',
            '.jobs-description__content .jobs-box__html-content',
            '.jobs-description-content__text',
            '.jobs-box__html-content',
            '.jobs-description__container',
        ],
        // Legacy only — SDUI ships the whole description in the DOM already.
        seeMore: [
            '.jobs-description__footer-button',
            'button.jobs-description__footer-button',
            '.feed-shared-inline-show-more-text__see-more-less-toggle',
            'button.show-more-less-html__button--more',
            'footer button.artdeco-button',
        ],
        hirerCard: [
            '[data-sdui-component$=".peopleWhoCanHelp"]',
            '[id^="JobDetailsPeopleWhoCanHelpSlot_"]',
            '.hirer-card__hirer-information',
            '.job-details-people-who-can-help__section',
            '.jobs-poster__name',
        ],
    };

    // SDUI pills carry no distinguishing attribute, so they are recognised by
    // their vocabulary instead. The same patterns classify legacy pills.
    const PILL_PATTERNS = {
        workplaceType: /\b(remote|hybrid|on-?site)\b/i,
        employmentType: /\b(full-?time|part-?time|contract|internship|temporary|volunteer)\b/i,
        seniority: /\b(internship|entry level|associate|mid-senior level|director|executive|not applicable)\b/i,
        salary: /[$€£₫₽]|\b\d+\s?K\b|\/yr|\/hr|\/mo|per year|per hour/i,
    };

    function getJobId() {
        const fromQuery = new URLSearchParams(location.search).get('currentJobId');
        if (fromQuery) return fromQuery;

        const fromPath = location.pathname.match(/\/jobs\/view\/(\d+)/);
        if (fromPath) return fromPath[1];

        // SDUI encodes the job id in its section ids: JobDetails_AboutTheJob_<id>.
        const section = document.querySelector('[id^="JobDetails_AboutTheJob_"]');
        const fromSection = section && section.id.match(/(\d+)$/);
        if (fromSection) return fromSection[1];

        const card = document.querySelector('.jobs-search-results-list__list-item--active, .job-card-container--active');
        if (card) {
            const id = card.getAttribute('data-job-id') || card.querySelector('[data-job-id]')?.getAttribute('data-job-id');
            if (id) return id;
        }
        return null;
    }

    function getJobUrl(jobId) {
        return jobId ? `https://www.linkedin.com/jobs/view/${jobId}/` : location.href;
    }

    // SDUI puts location / posted / applicants in an unmarked <p>, so it is
    // matched by shape: a short header paragraph joined with "·".
    function findPrimaryDescription(root) {
        const legacy = pickWithText(SEL.primaryDescription, root);
        if (legacy) return legacy;

        for (const el of root.querySelectorAll('p')) {
            if (inSduiSection(el)) continue;
            const value = text(el);
            if (!value || value.length > 200 || !/[·•]/.test(value)) continue;
            if (/\bago\b|just now|hour|day|week|month|applicant|people clicked/i.test(value)) return el;
        }
        return null;
    }

    // Splits "Da Nang, Vietnam · 2 weeks ago · Over 100 applicants" into parts.
    function parsePrimaryDescription(root) {
        const raw = text(findPrimaryDescription(root));
        if (!raw) return { location: null, postedAt: null, applicantsCount: null, raw: null };

        const parts = raw
            .split(/[·•]|\n/)
            .map((p) => p.trim())
            .filter(Boolean);

        let location = null;
        let postedAt = null;
        let applicantsCount = null;

        for (const part of parts) {
            const lower = part.toLowerCase();
            if (/applicant|people clicked|candidat/i.test(lower)) {
                const num = part.match(/[\d,\s]{1,12}/);
                applicantsCount = num ? parseInt(num[0].replace(/[,\s]/g, ''), 10) : null;
                if (Number.isNaN(applicantsCount)) applicantsCount = null;
                continue;
            }
            if (/\bago\b|^reposted|^posted|just now|hour|day|week|month|минут|час|дн|недел|месяц/i.test(lower)) {
                postedAt = part;
                continue;
            }
            if (!location && part.length < 120 && !/^\d+$/.test(part)) {
                location = part;
            }
        }

        return { location, postedAt, applicantsCount, raw };
    }

    function collectPillTexts(root) {
        const seen = new Set();
        const pills = [];
        const push = (value) => {
            if (!value || value.length > 80 || seen.has(value)) return;
            seen.add(value);
            pills.push(value);
        };

        // Legacy: a dedicated class marks every pill, so take them all.
        for (const selector of SEL.pills) {
            root.querySelectorAll(selector).forEach((el) => push(text(el)));
        }

        // SDUI: header leaves whose text matches a known pill vocabulary. The
        // vocabulary filter is what keeps out "Apply", "Saved", "More options".
        root.querySelectorAll('a, span, li').forEach((el) => {
            if (inSduiSection(el) || el.querySelector('a, span, li')) return;
            const value = text(el);
            if (!value || value.length > 80) return;
            if (Object.values(PILL_PATTERNS).some((pattern) => pattern.test(value))) push(value);
        });

        return pills;
    }

    // Pills hold workplace type, employment type, seniority and salary in no fixed order.
    function parsePills(root) {
        const pills = collectPillTexts(root);

        const result = {
            workplaceType: null,
            employmentType: null,
            seniority: null,
            salary: null,
            pills,
        };

        for (const pill of pills) {
            for (const [field, pattern] of Object.entries(PILL_PATTERNS)) {
                if (result[field]) continue;
                const match = pill.match(pattern);
                if (match) result[field] = field === 'salary' ? pill : match[0];
            }
        }

        return result;
    }

    // The SDUI section starts with an "About the job" heading — drop it so the
    // stored description holds the posting text only.
    function extractDescription(root) {
        const el = pickWithText(SEL.description, root);
        if (!el) return null;

        const value = text(el);
        if (!value) return null;

        const heading = text(el.querySelector('h2'));
        if (heading && value.startsWith(heading)) return value.slice(heading.length).trim() || null;
        return value;
    }

    function parseRecruiter(root) {
        const card = pick(SEL.hirerCard, root);
        if (!card) return null;

        const link = card.querySelector('a[href*="/in/"]');
        const name =
            text(card.querySelector('.jobs-poster__name, .hirer-card__hirer-information a span, strong')) ||
            (link ? text(link) : null);
        const headline = text(card.querySelector('.t-14.t-black--light, .hirer-card__hirer-job-title, .text-body-small'));

        if (!name && !link) return null;
        return {
            name: name ? name.split('\n')[0].trim() : null,
            profileUrl: link ? absoluteUrl(link.getAttribute('href')) : null,
            headline: headline || null,
        };
    }

    // Legacy only: SDUI has no "see more" control, the full text is in the DOM.
    async function expandDescription(root) {
        for (const selector of SEL.seeMore) {
            const button = root.querySelector(selector);
            if (!button) continue;
            const label = (button.innerText || '').toLowerCase();
            if (/less|свернуть/.test(label)) continue;
            try {
                button.click();
                log('clicked "see more"');
                await sleep(350);
                return true;
            } catch (e) {
                warn('failed to click "see more"', e);
            }
        }
        return false;
    }

    async function collectJob() {
        const pane = pick(SEL.pane) || document;
        const jobId = getJobId();

        if (!pickWithText(SEL.title, pane) && !pickWithText(SEL.description, pane)) {
            throw new Error('No opened job found. Open a job first.');
        }

        await expandDescription(pane);

        const companyLink = pickWithText(SEL.companyLink, pane);
        const primary = parsePrimaryDescription(pane);
        const pills = parsePills(pane);

        return {
            jobId,
            url: getJobUrl(jobId),
            title: pickText(SEL.title, pane),
            company: (companyLink ? text(companyLink) : null) || pickText(SEL.companyName, pane),
            companyUrl: companyLink ? normalizeCompanyUrl(companyLink.getAttribute('href')) : null,
            location: primary.location,
            workplaceType: pills.workplaceType,
            employmentType: pills.employmentType,
            seniority: pills.seniority,
            salary: pills.salary,
            postedAt: primary.postedAt,
            applicantsCount: primary.applicantsCount,
            description: extractDescription(pane),
            recruiter: parseRecruiter(pane),
            pills: pills.pills,
            primaryDescriptionRaw: primary.raw,
            pageUrl: location.href,
            collectedAt: new Date().toISOString(),
            source: 'linkedin',
        };
    }

    /* ------------------------------------------------------------------ *
     * Sending
     * ------------------------------------------------------------------ */

    function postJob(url, payload) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'POST',
                url,
                headers: { 'Content-Type': 'application/json' },
                data: JSON.stringify(payload),
                timeout: 20000,
                onload: (res) => {
                    if (res.status >= 200 && res.status < 300) {
                        resolve(res);
                    } else {
                        reject(new Error(`HTTP ${res.status}: ${(res.responseText || '').slice(0, 200)}`));
                    }
                },
                // GM_xmlhttpRequest reports blocks (Tampermonkey @connect, Chrome
                // local-network restrictions) here, so surface its details.
                onerror: (res) => {
                    const details = res
                        ? ` [status=${res.status ?? '-'} statusText=${res.statusText || '-'} error=${res.error || '-'} finalUrl=${res.finalUrl || '-'}]`
                        : '';
                    warn('request failed', res);
                    reject(new Error(`Network error: could not reach ${url}${details}`));
                },
                onabort: () => reject(new Error('Request aborted (blocked by the browser or the extension)')),
                ontimeout: () => reject(new Error('Request timed out after 20s')),
            });
        });
    }

    // Fires one request and never rejects — the outcome is the return value.
    function probe(url) {
        return new Promise((resolve) => {
            const started = Date.now();
            const done = (outcome) => resolve(`${outcome} (${Date.now() - started}ms)`);
            GM_xmlhttpRequest({
                method: 'GET',
                url,
                timeout: 10000,
                onload: (res) => done(`HTTP ${res.status}`),
                onerror: (res) =>
                    done(`ERROR status=${res && res.status} statusText=${(res && res.statusText) || '-'} error=${(res && res.error) || '-'}`),
                onabort: () => done('ABORTED'),
                ontimeout: () => done('TIMEOUT'),
            });
        });
    }

    // Compares the local endpoint against a public control URL: the pair tells
    // whether GM_xmlhttpRequest is broken in general or only towards loopback.
    async function testConnection() {
        const endpoint = await getUrl();
        const lines = [];

        if (endpoint) {
            const health = endpoint.replace(/\/jobs\/?$/, '/health');
            lines.push(`local  ${health}\n  ${await probe(health)}`);
        } else {
            lines.push('local  (endpoint URL is not set)');
        }
        lines.push(`public https://example.com/\n  ${await probe('https://example.com/')}`);

        const message = lines.join('\n');
        log(message);
        toast(message, 'info', 20000);
    }

    GM_registerMenuCommand('Test connection', testConnection);

    /* ------------------------------------------------------------------ *
     * UI
     * ------------------------------------------------------------------ */

    const BUTTON_ID = 'li-collector-button';
    const TOAST_ID = 'li-collector-toast';

    function injectStyles() {
        if (document.getElementById('li-collector-styles')) return;
        const style = document.createElement('style');
        style.id = 'li-collector-styles';
        style.textContent = `
            #${BUTTON_ID} {
                border: none;
                background: #0a66c2;
                color: #fff;
                font: 600 14px/1.2 -apple-system, system-ui, "Segoe UI", sans-serif;
                cursor: pointer;
                transition: background 0.15s ease, transform 0.15s ease;
            }
            /* The only placement: inside the job top card, right after Save.
               There is no floating fallback — while the card is still loading
               the button simply does not exist. */
            #${BUTTON_ID} {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                vertical-align: middle;
                min-height: 32px;
                margin-left: 8px; /* baseline; alignInline overrides inline */
                padding: 6px 16px;
                border-radius: 16px;
                white-space: nowrap;
            }
            #${BUTTON_ID}:hover { background: #004182; }
            #${BUTTON_ID}:active { transform: scale(0.97); }
            #${BUTTON_ID}[data-state="busy"] { background: #6b7280; cursor: progress; }
            #${BUTTON_ID}[data-state="ok"] { background: #157347; }
            #${BUTTON_ID}[data-state="error"] { background: #b42318; }
            #${TOAST_ID} {
                position: fixed;
                right: 24px;
                bottom: 24px;
                z-index: 99999;
                max-width: 380px;
                padding: 12px 14px;
                border-radius: 10px;
                background: #1f2937;
                color: #f9fafb;
                font: 400 13px/1.45 -apple-system, system-ui, "Segoe UI", sans-serif;
                box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
                white-space: pre-wrap;
                word-break: break-word;
            }
            #${TOAST_ID}[data-kind="error"] { background: #7f1d1d; }
            #${TOAST_ID}[data-kind="ok"] { background: #14532d; }
        `;
        document.head.appendChild(style);
    }

    let toastTimer = null;

    function toast(message, kind = 'info', ms = 6000) {
        let el = document.getElementById(TOAST_ID);
        if (!el) {
            el = document.createElement('div');
            el.id = TOAST_ID;
            document.body.appendChild(el);
        }
        el.dataset.kind = kind;
        el.textContent = message;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.remove(), ms);
    }

    function setButtonState(button, state, label) {
        button.dataset.state = state;
        button.textContent = label;
        button.disabled = state === 'busy';
    }

    const IDLE_LABEL = '📤 Analyze job with AI';

    async function onClick(button) {
        setButtonState(button, 'busy', '⏳ Sending…');
        try {
            let url = await getUrl();
            if (!url) {
                toast('Endpoint URL is not set — enter it in the prompt.', 'info');
                url = await askUrl();
                if (!url) throw new Error('Endpoint URL is not set');
            }

            const job = await collectJob();
            log('collected', job);

            await postJob(url, job);

            setButtonState(button, 'ok', '✓ Sent');
            toast(`Sent: ${job.title || 'job'}${job.company ? ' @ ' + job.company : ''}`, 'ok', 4000);
        } catch (error) {
            warn(error);
            setButtonState(button, 'error', '✗ Error');
            toast(String(error.message || error), 'error');
        } finally {
            setTimeout(() => setButtonState(button, 'idle', IDLE_LABEL), 3000);
        }
    }

    // Containers of the job top card, searched first so a stray "Save" button
    // elsewhere on the page (job alerts, saved searches) is not picked up.
    const TOP_CARD_SELECTORS = [
        '[data-sdui-component$=".topCard"]',
        '[id^="JobDetailsTopCard_"]',
        '.job-details-jobs-unified-top-card__container--two-pane',
        '.jobs-unified-top-card',
        '.jobs-details__main-content',
    ];

    const SAVE_BUTTON_SELECTORS = [
        '.jobs-save-button',
        'button.jobs-save-button',
        'button[aria-label^="Save "]',
        'button[aria-label^="Saved "]',
    ];

    // The Save button is the anchor the collector button is placed after.
    function findSaveButton() {
        const roots = TOP_CARD_SELECTORS
            .map((selector) => document.querySelector(selector))
            .filter(Boolean);
        roots.push(document);

        for (const root of roots) {
            for (const selector of SAVE_BUTTON_SELECTORS) {
                const el = root.querySelector(selector);
                if (el) return el.tagName === 'BUTTON' ? el : el.querySelector('button');
            }
            // SDUI drops the legacy classes, so fall back to the visible label.
            for (const candidate of root.querySelectorAll('button')) {
                const label = (candidate.innerText || candidate.getAttribute('aria-label') || '')
                    .trim()
                    .toLowerCase();
                if (label === 'save' || label === 'saved') return candidate;
            }
        }
        return null;
    }

    function createButton() {
        const button = document.createElement('button');
        button.id = BUTTON_ID;
        button.type = 'button';
        button.title = 'Collect the opened job and POST it to the configured URL';
        setButtonState(button, 'idle', IDLE_LABEL);
        button.addEventListener('click', () => onClick(button));
        return button;
    }

    const INLINE_GAP = 8;

    // Save may be wrapped in one or more single-child containers; the button has
    // to go after the outermost of them, not between Save and its own wrapper.
    function outermostWrapper(el) {
        let node = el;
        while (
            node.parentElement &&
            node.parentElement !== document.body &&
            node.parentElement.children.length === 1
        ) {
            node = node.parentElement;
        }
        return node;
    }

    // SDUI takes Save out of the normal flow, so a sibling inserted after it
    // lands in Save's visual slot and the two overlap. Rather than guessing the
    // layout, measure it: if the boxes intersect, push the button past Save's
    // right edge. Margin is recomputed from the unshifted position every time,
    // so repeated calls converge instead of drifting.
    function alignInline(button, saveButton) {
        // Computed, not inline: before the first correction the margin comes
        // from the stylesheet and reading .style would report 0.
        const current = parseFloat(getComputedStyle(button).marginLeft) || 0;
        const ours = button.getBoundingClientRect();
        const save = saveButton.getBoundingClientRect();
        if (!ours.width || !save.width) return;

        // Different rows — the layout wrapped, leave it alone.
        const sameRow = ours.top < save.bottom && save.top < ours.bottom;
        if (!sameRow) return;

        const unshiftedLeft = ours.left - current;
        const wanted = Math.max(INLINE_GAP, save.right + INLINE_GAP - unshiftedLeft);
        if (Math.abs(wanted - current) > 0.5) button.style.marginLeft = `${wanted}px`;
    }

    function mountButton() {
        injectStyles();

        const existing = document.getElementById(BUTTON_ID);
        const saveButton = findSaveButton();

        // Busy state is mid-request; moving or dropping the node would lose it,
        // so leave the button alone until the request settles.
        if (existing && existing.dataset.state === 'busy') return;

        // No Save button yet (card still loading, or not a job page) — the
        // button has no place to live, so it must not be on screen at all.
        if (!saveButton || !saveButton.parentElement) {
            if (existing) {
                existing.remove();
                log('button unmounted — no Save button on the page');
            }
            return;
        }

        const anchor = outermostWrapper(saveButton);

        // Already in place — only keep it clear of Save.
        if (existing && existing.previousElementSibling === anchor) {
            alignInline(existing, saveButton);
            return;
        }
        if (existing) existing.remove();

        const button = createButton();
        anchor.insertAdjacentElement('afterend', button);
        alignInline(button, saveButton);
        log('button mounted after Save');
    }

    // LinkedIn is an SPA and rewrites large parts of the DOM, so re-mount if the
    // button gets wiped out by a re-render.
    function keepAlive() {
        mountButton();
        // Debounced: with subtree:true this fires very often on LinkedIn.
        // mountButton() is re-run on every batch of changes (not only when the
        // button is missing) so the button follows the card as it loads,
        // re-renders, or is swapped for another job.
        let pending = null;
        const observer = new MutationObserver(() => {
            if (pending) return;
            pending = setTimeout(() => {
                pending = null;
                mountButton();
            }, 150);
        });
        observer.observe(document.body, { childList: true, subtree: true });
        setInterval(mountButton, 1000);
    }

    if (document.body) {
        keepAlive();
    } else {
        window.addEventListener('DOMContentLoaded', keepAlive, { once: true });
    }
})();
